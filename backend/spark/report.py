"""Markdown review sheet: hand it to a bilingual teammate to check the demo translations."""
from __future__ import annotations

from .audit import DEFAULT_CAPTION_LAG_S, align_live_captions


def _cell(s: str) -> str:
    return (s or "").replace("|", "\\|").replace("\n", " ")


def render_review(request: dict, response: dict) -> str:
    live = align_live_captions(request["utterances"], request.get("live_captions_heard") or [],
                               lag_s=float(request.get("caption_lag_seconds", DEFAULT_CAPTION_LAG_S)))
    tr = {(t["utterance_id"], t["target_language"]): t for t in response["translations"]}
    targets = request.get("target_languages") or []
    lines = [f"# Translation review: {request.get('session_id', '')}", "",
             f"Model: `{response.get('model')}`. Flags are the model's own plus automatic number/name checks. "
             "\"Heard live\" is approximately aligned.", ""]
    for t in targets:
        lines += [f"## Target language: {t}", "",
                  "| Utt | Speaker | Source | Translation | Flags | Heard live |", "|---|---|---|---|---|---|"]
        for u in request["utterances"]:
            item = tr.get((u["utterance_id"], t))
            flags = "; ".join(f"**{f['type']}**: {f['note']}" for f in (item or {}).get("flags", []))
            lines.append(f"| {u['utterance_id']} | {_cell(u.get('speaker_name') or '?')} | {_cell(u['text'])} | "
                         f"{_cell(item['text']) if item else '_(none)_'} | {_cell(flags)} | "
                         f"{_cell(live.get(u['utterance_id'], {}).get(t, ''))} |")
        lines.append("")
    if response.get("warnings"):
        lines += ["## Warnings", *[f"- {w}" for w in response["warnings"]], ""]
    if response.get("notes"):
        lines += ["## Parameters Meta rejected", *[f"- {n}" for n in response["notes"]], ""]
    lines += [f"Token usage: {response.get('usage')}"]
    return "\n".join(lines)
