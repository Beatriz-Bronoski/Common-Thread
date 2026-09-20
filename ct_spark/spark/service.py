"""The finalize service (Contract 4): translate + audit every finalized utterance with Muse Spark.

    request  = {"session_id", "target_languages", "utterances": [...],
                optional: "glossary", "live_captions_heard", "caption_lag_seconds"}
    response = {"translations": [{"utterance_id","target_language","text","flags":[...]}],
                plus "warnings", "usage", "model" (extra keys are ignored by callers)}

Long meetings are split into windows (with earlier utterances as read-only context) so a call never has
to hold the whole meeting. Anything the model omits is asked for again; anything still missing is
reported in warnings and left out, so the caller writes the record without it rather than with a guess.
"""
from __future__ import annotations

import asyncio

from .audit import DEFAULT_CAPTION_LAG_S, align_live_captions, deterministic_flags, merge_flags
from .client import SparkAuthError, SparkClient, SparkError
from .prompts import DEVELOPER_PROMPT, FLAG_TYPES, REPAIR_SUFFIX, output_schema


def _base(code: str) -> str:
    return (code or "").split("-")[0].lower()


class FinalizeService:
    def __init__(self, client: SparkClient, *, window: int = 20, context: int = 4,
                 concurrency: int = 3, max_repairs: int = 2) -> None:
        self.client, self.window, self.context = client, window, context
        self.max_repairs, self._sem = max_repairs, asyncio.Semaphore(concurrency)

    async def __call__(self, request: dict) -> dict:
        return await self.translate(request)

    async def translate(self, request: dict) -> dict:
        utts = request["utterances"]
        targets = list(request.get("target_languages") or [])
        glossary = list(request.get("glossary") or [])
        live = align_live_captions(utts, request.get("live_captions_heard") or [],
                                   lag_s=float(request.get("caption_lag_seconds", DEFAULT_CAPTION_LAG_S)))
        warnings: list[str] = []
        jobs = []
        for start in range(0, len(utts), self.window):
            jobs.append(self._window(utts[max(0, start - self.context):start], utts[start:start + self.window],
                                     targets, glossary, live, warnings, start // self.window + 1))
        results = await asyncio.gather(*jobs)
        accepted = {k: v for r in results for k, v in r.items()}
        order = [(u["utterance_id"], t) for u in utts for t in targets]
        by_id = {u["utterance_id"]: u for u in utts}
        translations = []
        for key in order:
            if key in accepted:
                text, flags = accepted[key]
                u = by_id[key[0]]
                det = deterministic_flags(u["text"], text, glossary, u.get("original_language", ""), key[1])
                translations.append({"utterance_id": key[0], "target_language": key[1], "text": text,
                                     "flags": merge_flags(flags, det)})
        return {"translations": translations, "warnings": warnings, "model": self.client.model,
                "usage": dict(self.client.usage), "notes": list(self.client.notes)}

    # ------------------------------------------------------------------ one window
    async def _window(self, context: list[dict], chunk: list[dict], targets: list[str], glossary: list[str],
                      live: dict, warnings: list[str], number: int) -> dict:
        needed = {(u["utterance_id"], t) for u in chunk for t in targets
                  if _base(u.get("original_language", "")) != _base(t)}
        got: dict[tuple[str, str], tuple[str, list[dict]]] = {}
        for attempt in range(1 + self.max_repairs):
            todo = [u for u in chunk if any(k in needed - got.keys() for k in ((u["utterance_id"], t) for t in targets))]
            if not todo:
                break
            payload = {
                "targets": targets, "glossary": glossary,
                "context_before": [self._brief(u) for u in context],
                "translate": [self._brief(u, live.get(u["utterance_id"])) for u in todo],
            }
            prompt = DEVELOPER_PROMPT + (REPAIR_SUFFIX if attempt else "")
            try:
                async with self._sem:
                    parsed = await self.client.chat_json(prompt, payload, output_schema(), "meeting_translations")
            except SparkAuthError:
                raise
            except SparkError as exc:
                warnings.append(f"window {number}, attempt {attempt + 1}: {exc}")
                continue
            for item in parsed.get("translations", []):
                key = (str(item.get("utterance_id")), str(item.get("target_language")))
                text = str(item.get("text", "")).strip()
                if key in needed and key not in got and text:
                    flags = [{"type": f["type"] if f.get("type") in FLAG_TYPES else "other",
                              "note": str(f.get("note", ""))[:240]}
                             for f in item.get("flags", []) if isinstance(f, dict)]
                    got[key] = (text, flags)
        for key in sorted(needed - got.keys()):
            warnings.append(f"no translation obtained for {key[0]} -> {key[1]}")
        return got

    @staticmethod
    def _brief(u: dict, heard: dict | None = None) -> dict:
        out = {"utterance_id": u["utterance_id"], "speaker": u.get("speaker_name"),
               "language": u.get("original_language"), "text": u["text"]}
        if heard:
            out["heard_live"] = heard
        return out
