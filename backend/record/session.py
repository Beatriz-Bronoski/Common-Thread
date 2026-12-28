"""Orchestrates Person 1A's branch: capture -> record + transcribe -> speakers -> final JSON."""
from __future__ import annotations

import asyncio
import inspect
import json
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Awaitable, Callable

from .audio import AudioBus, WavWriter
from .events import EventBus
from .finalize import (FinalizeError, assign_languages, build_final_session, finalize_request,
                       translations_from_response, validate_final)
from .mvt import FatalSttError, MetaRealtimeClient
from .speakers import Participant, SpeakerBook
from .turns import TurnAssembler


def _utc() -> str:
    """Return the current UTC time as a formatted string."""
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


@dataclass
class SessionConfig:
    """Store the settings and participant list for a recording session."""
    session_id: str
    participants: list[Participant]
    out_dir: Path
    api_key: str = ""
    primary_language: str = "en"
    keywords: list[str] = field(default_factory=list)          # names, project terms
    language_bias: list[str] = field(default_factory=list)      # e.g. ["English", "Portuguese"]
    url: str | None = None
    max_session_ms: int | None = None


Translator = Callable[[dict], dict] | Callable[[dict], Awaitable[dict]]


def _is_async(fn) -> bool:
    """True for `async def` functions AND for objects whose __call__ is async."""
    return inspect.iscoroutinefunction(fn) or inspect.iscoroutinefunction(getattr(fn, "__call__", None))


class RecordSession:
    """Coordinate audio capture, recording, transcription, and final output."""
    def __init__(self, cfg: SessionConfig, source, *, client: MetaRealtimeClient | None = None) -> None:
        """Set up the session's audio, event, speaker, and transcription components."""
        self.cfg, self.source = cfg, source
        cfg.out_dir.mkdir(parents=True, exist_ok=True)
        self.events = EventBus(cfg.out_dir / "events.jsonl")
        self.bus = AudioBus()                       # Person 1B subscribes here (Contract 1)
        self.speakers = SpeakerBook(cfg.participants, notify=self.events.publish)
        self.assembler = TurnAssembler(self._on_transcript_event)
        kwargs = {}
        if cfg.url:
            kwargs["url"] = cfg.url
        if cfg.max_session_ms:
            kwargs["max_session_ms"] = cfg.max_session_ms
        self.client = client or MetaRealtimeClient(cfg.api_key, keywords=cfg.keywords,
                                                   language_bias=cfg.language_bias, **kwargs)
        self.stop_event = asyncio.Event()
        self.gaps: list[dict] = []
        self.final_events: list[dict] = []
        self.started_at = self.ended_at = ""
        self.recorded_ms = 0
        self._stt_failed_at_ms: int | None = None
        self.final_path: Path | None = None
        self.on_unknown_speaker: Callable[[str, str, bool], None] | None = None   # (speaker_key, text, is_final) until the label is assigned

    # ------------------------------------------------------------------ run
    async def run(self) -> None:
        """Run capture, recording, and transcription together until the session ends."""
        writer = WavWriter(self.cfg.out_dir / "recording.wav")
        self._writer = writer
        stt_q, rec_q = self.bus.subscribe(), self.bus.subscribe()
        self.started_at = _utc()
        self.events.publish({"type": "session.state", "state": "recording",
                             "session_id": self.cfg.session_id, "started_at": self.started_at})
        tasks = [asyncio.create_task(self.source.run(self.bus, self.stop_event)),
                 asyncio.create_task(self._record(rec_q, writer)),
                 asyncio.create_task(self._stt(stt_q))]
        try:
            await asyncio.gather(*tasks)
        finally:
            for t in tasks:
                if not t.done():
                    t.cancel()
            writer.close()
            self.recorded_ms = writer.duration_ms
            self.assembler.finish()
            self.ended_at = _utc()
            self.events.publish({"type": "session.state", "state": "stopped", "recorded_ms": self.recorded_ms})

    def stop(self) -> None:
        """Signal the audio source to stop."""
        self.stop_event.set()

    async def _record(self, q: asyncio.Queue, writer: WavWriter) -> None:
        """Write audio chunks from the queue into the WAV file."""
        while (chunk := await q.get()) is not None:
            writer.write(chunk.pcm)

    async def _stt(self, q: asyncio.Queue) -> None:
        """A failure here must never stop the recording: the audio is still saved."""
        try:
            await self.client.stream(q, self.assembler.on_stt_event, self._on_status, self._on_gap)
        except FatalSttError:
            self.bus.unsubscribe(q)
            self._stt_failed_at_ms = self._writer.duration_ms

    # ------------------------------------------------------------------ callbacks
    def _on_status(self, status: dict) -> None:
        """Publish a transcription connection status update."""
        self.events.publish({"type": "stt.status", **status})

    def _on_gap(self, start_ms: int, end_ms: int, reason: str) -> None:
        """Record and publish a gap in transcription."""
        self.gaps.append({"start_seconds": round(start_ms / 1000, 2),
                          "end_seconds": round(end_ms / 1000, 2), "reason": f"speech-to-text interrupted: {reason}"})
        self.events.publish({"type": "stt.gap", "start_ms": start_ms, "end_ms": end_ms, "reason": reason})

    def _on_transcript_event(self, d: dict) -> None:
        """Attach known speaker names to transcript updates and publish them."""
        key = d.get("speaker_key")
        if key and key not in self.speakers.label_map and self.on_unknown_speaker:
            self.on_unknown_speaker(key, d.get("text", ""), d["type"] == "transcript.final")
        if d["type"] == "transcript.final":
            self.speakers.observe_final(key, d["text"])
            pid, status = self.speakers.resolve(d["utterance_id"], key, d.get("multi_speaker", False))
            d = {**d, "participant_id": pid, "speaker_name": self.speakers.name_of(pid),
                 "attribution_status": status}
            self.final_events.append(d)
        else:
            pid = self.speakers.label_map.get(key) if key else None
            d = {**d, "participant_id": pid, "speaker_name": self.speakers.name_of(pid)}
        self.events.publish(d)

    # ------------------------------------------------------------------ finalize
    async def finalize(self, translator: Translator | None = None, timeout: float = 30.0,
                       live_captions: list[dict] | None = None) -> Path:
        """Prepare, validate, and save the final session JSON, with optional translations."""
        utts = sorted(self.assembler.utterances, key=lambda u: u.start_ms)
        if not utts:
            raise FinalizeError(f"No transcript was captured. The audio is saved at "
                                f"{self.cfg.out_dir / 'recording.wav'}.")
        languages = assign_languages(utts, self.speakers, self.cfg.participants, self.cfg.primary_language)
        translations: dict = {}
        if translator:
            names = lambda u: self.speakers.name_of(self.speakers.resolve(u.utterance_id, u.speaker_key, u.multi_speaker)[0])  # noqa: E731
            payload = finalize_request(
                self.cfg.session_id, self.cfg.primary_language, self.cfg.participants,
                [{"utterance_id": u.utterance_id, "speaker_name": names(u),
                  "original_language": languages[u.utterance_id], "text": u.text,
                  "start_seconds": round(u.start_ms / 1000, 2), "end_seconds": round(u.end_ms / 1000, 2)}
                 for u in utts],
                glossary=list(dict.fromkeys([*self.cfg.keywords, *[p.name for p in self.cfg.participants]])),
                live_captions=live_captions)
            try:
                if _is_async(translator):
                    resp = await asyncio.wait_for(translator(payload), timeout)
                else:
                    resp = await asyncio.wait_for(asyncio.get_running_loop().run_in_executor(None, translator, payload), timeout)
                translations = translations_from_response(resp)
            except Exception as exc:          # the finalize service is optional: the record must still finalize
                self.events.publish({"type": "finalize.warning",
                                     "message": f"translation service unavailable, writing without translations: {exc!r}"})
        gaps = list(self.gaps)
        if self._stt_failed_at_ms is not None and self.recorded_ms > self._stt_failed_at_ms:
            gaps.append({"start_seconds": round(self._stt_failed_at_ms / 1000, 2),
                         "end_seconds": round(self.recorded_ms / 1000, 2),
                         "reason": "speech-to-text unavailable; audio recorded"})
        doc = build_final_session(
            session_id=self.cfg.session_id, started_at=self.started_at, ended_at=self.ended_at or _utc(),
            primary_language=self.cfg.primary_language, participants=self.cfg.participants,
            utterances=utts, speakers=self.speakers, recording_available=True,
            recording_reference=f"recording://{self.cfg.session_id}", capture_gaps=gaps,
            translations=translations, live_captions=live_captions, languages=languages)
        validate_final(doc)
        self.final_path = self.cfg.out_dir / "final_session.json"
        self.final_path.write_text(json.dumps(doc, indent=2, ensure_ascii=False), encoding="utf-8")
        self.events.publish({"type": "session.finalized", "path": str(self.final_path), "utterances": len(utts)})
        return self.final_path
