"""One live meeting: the host's audio in, bubbles and captions out, and the summary at the end.

It wires together the pieces built earlier:
  browser audio ─► PushSource ─► RecordSession (1A: Muse Voice Transcribe, speakers, recording)
                       └──────► TranslationRelay (1B: spoken translation per listener language)
  finished lines ─► LiveCaptioner (Muse Spark) ─► written translations
  on end ─► finalize (Spark) ─► IntelPipeline (Person 2) ─► summary ─► Supabase
Everything the UI sees is emitted as an event in the UI's own vocabulary (web/src/types.ts).
"""
from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import math
import secrets
import time
from array import array
from dataclasses import dataclass, field
from datetime import datetime, timezone

from ctplatform.mailer import MailerError, deliver_report
from record.audio import PushSource
from record.finalize import FinalizeError
from record.mvt import MetaRealtimeClient
from record.session import RecordSession, SessionConfig
from record.speakers import Participant
from spark.service import FinalizeService

from .a2_bridge import A2Relay
from .captions import LiveCaptioner
from .deps import Deps
from .intel import IntelError, IntelPipeline
from .naming import detect_language, intro_name, same_person
from .settings import LANG_NAMES, SUPPORTED
from .summary import build_summary
from .translation import Listener, TranslationRelay

log = logging.getLogger("engine.meeting")


@dataclass(eq=False)
class Subscriber:
    role: str                                   # host | client
    queue: asyncio.Queue = field(default_factory=lambda: asyncio.Queue(maxsize=2000))
    dropped: bool = False


def _iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _level(pcm: bytes) -> float:
    a = array("h")
    a.frombytes(pcm[: len(pcm) // 2 * 2])
    if not a:
        return 0.0
    rms = math.sqrt(sum(x * x for x in a) / len(a))
    return round(min(1.0, (rms / 5000) ** 0.6), 2)


class LiveMeeting:
    def __init__(self, meeting_id: str, code: str, owner: dict, deps: Deps) -> None:
        self.id, self.code, self.owner, self.deps = meeting_id, code, owner, deps
        s = deps.settings
        self.primary, self.limit_ms = s.primary_language, s.limit_ms
        self.join_url = f"{s.app_url.rstrip('/')}/?join={code}"
        self.title = f"Meeting with {owner['name']}"
        self.phase = "lobby"
        self.started_at_ms: int | None = None
        self.created = time.time()
        self.ended_at: float | None = None
        self.consent_at: str | None = None
        self.host_pid = "speaker_001"
        self.people: dict[str, dict] = {self.host_pid: self._ui_person(self.host_pid, owner["name"], "Host", self.primary, is_host=True)}
        self.emails: dict[str, str] = {self.host_pid: owner["email"]}
        self.listeners: dict[str, Listener] = {}
        self.audio_listeners: dict[str, Listener] = {}
        self.subscribers: set[Subscriber] = set()
        self.lines: list[dict] = []
        self.captions_log: list[dict] = []
        self.summary: dict | None = None
        self.final_session: dict | None = None
        self.intelligence: dict | None = None
        self.db_ids: dict | None = None
        self.notice: str | None = None
        self.record: RecordSession | None = None
        self.source = PushSource()
        self.relay: TranslationRelay | None = None
        self.captioner = LiveCaptioner(deps.spark_fast) if deps.spark_fast else None
        self.ignored: set[str] = set()
        self._votes: dict[str, dict[str, int]] = {}
        self._speaker_no = 1
        self._host_voice = False
        self._tasks: list[asyncio.Task] = []
        self._pump_q: asyncio.Queue | None = None
        self._end_lock = asyncio.Lock()
        self.cfg_people: list[Participant] = [Participant(self.host_pid, owner["name"], self.primary, self.primary)]

    # ================================================================== small helpers
    @staticmethod
    def _ui_person(pid: str, name: str | None, label: str, lang: str, *, is_host: bool = False) -> dict:
        return {"id": pid, "name": name, "label": label, "language": lang, "isHost": is_host, "isMe": False,
                "listening": is_host, "needsSignIn": False, "talkMs": 0}

    def emit(self, event: dict) -> None:
        for sub in list(self.subscribers):
            try:
                sub.queue.put_nowait(event)
            except asyncio.QueueFull:
                sub.dropped = True                       # a stuck client is disconnected rather than allowed to grow without bound
                self.subscribers.discard(sub)

    def _upsert(self, pid: str) -> None:
        self.emit({"type": "participant.upsert", "participant": self.people[pid]})

    def _notice(self, text: str | None) -> None:
        self.notice = text
        self.emit({"type": "notice", "text": text})

    def snapshot(self) -> dict:
        return {"type": "snapshot", "state": {
            "meetingId": self.id, "code": self.code, "joinUrl": self.join_url, "phase": self.phase, "startedAt": self.started_at_ms,
            "limitMs": self.limit_ms, "primaryLanguage": self.primary, "participants": list(self.people.values()),
            "lines": self.lines[-500:], "partial": None, "level": 0, "speakingId": None, "summary": self.summary, "notice": self.notice}}

    def subscribe(self, role: str) -> Subscriber:
        sub = Subscriber(role)
        self.subscribers.add(sub)
        sub.queue.put_nowait(self.snapshot())
        return sub

    # ================================================================== listeners
    def join(self, email: str, language: str) -> Listener:
        if len(self.listeners) >= self.deps.settings.max_listeners:
            raise ValueError("This meeting is full.")
        l = Listener(secrets.token_urlsafe(24), email.strip().lower(), language)
        self.listeners[l.token] = l
        self._relink()
        return l

    async def attach_audio(self, l: Listener) -> None:
        self.audio_listeners[l.token] = l
        if self.relay:
            self.relay.add_listener(l)
        else:
            l.offer({"type": "audio.status", "state": "waiting" if self.phase == "lobby" else "unavailable", "language": l.language})

    async def detach_audio(self, l: Listener) -> None:
        self.audio_listeners.pop(l.token, None)
        if self.relay:
            await self.relay.remove_listener(l)

    def _relink(self) -> None:
        """Match people who joined with the code to the bubbles of people who spoke. Only when it is safe: the same language and
        either the email matches the spoken name, or there is exactly one candidate. A wrong match would send someone's report to the wrong inbox."""
        unlinked = [l for l in self.listeners.values() if l.participant_id is None]
        for l in unlinked:
            cands = [p for p in self.people.values() if not p["isHost"] and not p["listening"] and p["language"] == l.language]
            named = [p for p in cands if p["name"] and same_person(l.email, p["name"])]
            same_lang_listeners = [x for x in unlinked if x.participant_id is None and x.language == l.language]
            # A name match is enough. Without one, a lone candidate only counts when the language is not the meeting's main one
            # (one Spanish speaker, one Spanish listener). Two English-speaking people cannot be told apart, so they stay unlinked.
            lone = not named and l.language != self.primary and len(cands) == 1 and len(same_lang_listeners) == 1
            pick = named[0] if len(named) == 1 else (cands[0] if lone else None)
            if pick:
                l.participant_id = pick["id"]
                pick["listening"], pick["needsSignIn"] = True, False
                self.emails[pick["id"]] = l.email
                self._upsert(pick["id"])

    # ================================================================== starting
    async def start(self, consent: bool) -> None:
        if self.phase != "lobby":
            return
        if not consent:
            raise ValueError("Confirm that everyone agrees to be recorded and translated before starting.")
        s = self.deps.settings
        if not s.asr_key:
            raise RuntimeError("Transcription is not configured (MODEL_API_KEY).")
        self.consent_at = _iso()
        cfg = SessionConfig(session_id=f"ct_{self.id[:8]}", participants=self.cfg_people, out_dir=s.data_dir / self.id, api_key=s.asr_key,
                            primary_language=self.primary, keywords=[self.owner["name"]], language_bias=[], url=s.asr_url)
        self.record = RecordSession(cfg, self.source, client=MetaRealtimeClient(
            s.asr_key, url=s.asr_url, keywords=cfg.keywords, language_bias=cfg.language_bias))
        self.record.on_unknown_speaker = self._new_speaker
        if s.openai_key:
            self.relay = (A2Relay(s.openai_key, primary_language=self.primary, notify=self._translation_status)
                          if s.translation_backend == "a2" else
                          TranslationRelay(s.openai_key, url=s.openai_url, connect=self.deps.openai_connect,
                                           primary_language=self.primary, notify=self._translation_status))
            for l in self.audio_listeners.values():
                self.relay.add_listener(l)
        else:
            self._notice("Spoken translation isn't configured. Captions only.")
        tap = self.record.bus.subscribe()                # subscribe before any audio can flow
        self._pump_q = self.record.events.subscribe()
        self.phase, self.started_at_ms = "live", int(time.time() * 1000)
        self._tasks = [asyncio.create_task(self.record.run()), asyncio.create_task(self._tap(tap)),
                       asyncio.create_task(self._pump(self._pump_q)), asyncio.create_task(self._limit())]
        self._tasks[0].add_done_callback(self._record_done)
        self.emit({"type": "meeting.phase", "phase": "live", "startedAt": self.started_at_ms})

    def _translation_status(self, e: dict) -> None:
        if e["state"] == "connecting":
            if not self.notice or self.notice.startswith("Spoken translation"):
                self._notice("Spoken translation is connecting. Captions continue.")
        elif e["state"] in ("degraded", "down"):
            self._notice("Spoken translation is interrupted. Captions continue.")
        elif self.notice and self.notice.startswith("Spoken translation"):
            self._notice(None)

    def _record_done(self, task: asyncio.Task) -> None:
        if not task.cancelled() and task.exception():
            log.error("recording stopped unexpectedly: %r", task.exception())
            self._notice("Recording stopped unexpectedly.")

    def push_audio(self, pcm: bytes) -> None:
        if self.phase == "live":
            self.source.push(pcm)

    async def _tap(self, q: asyncio.Queue) -> None:
        n = 0
        while (chunk := await q.get()) is not None:
            if self.relay:
                self.relay.feed(chunk.pcm)
            n += 1
            if n % 5 == 0:                                # about 10 level updates per second of audio
                self.emit({"type": "audio.level", "level": _level(chunk.pcm)})

    async def _limit(self) -> None:
        await asyncio.sleep(self.limit_ms / 1000)
        await self.end()

    # ================================================================== events from the recorder
    async def _pump(self, q: asyncio.Queue) -> None:
        while True:
            e = await q.get()
            try:
                self._on_record_event(e)
            except Exception:
                log.exception("could not handle record event %s", e.get("type"))

    def _new_speaker(self, key: str, text: str, is_final: bool) -> None:
        if key in self.ignored or self.record is None:
            return
        self._speaker_no += 1
        pid, n = f"speaker_{self._speaker_no:03d}", self._speaker_no - 1
        lang = detect_language(text, SUPPORTED, self.primary) if is_final else self.primary
        self.record.speakers.add_participant(Participant(pid, f"Speaker {self._speaker_no}", lang, lang))
        self.record.speakers.assign(key, pid)
        self.people[pid] = self._ui_person(pid, None, f"Speaker {self._speaker_no}", lang)
        self._relink()
        p = self.people[pid]
        p["needsSignIn"] = p["language"] != self.primary and not p["listening"]
        self._upsert(pid)

    def _on_record_event(self, e: dict) -> None:
        kind = e.get("type")
        if kind == "transcript.partial":
            pid = e.get("participant_id")
            self.emit({"type": "transcript.partial", "participantId": pid if pid in self.people else "unknown", "text": e["text"]})
        elif kind == "transcript.final":
            self._on_final(e)
        elif kind == "stt.status":
            if e.get("state") in ("degraded", "down"):
                self._notice("Transcription is interrupted. The recording continues." if e["state"] == "degraded"
                             else "Transcription stopped. The recording continues, but nothing is being written down.")
            elif e.get("state") == "ok":
                if self.notice and "Transcription" in self.notice:
                    self._notice(None)

    def _forget(self, pid: str) -> None:
        """A bubble is gone: anything that pointed at it (an email, a linked attendee) is released."""
        self.people.pop(pid, None)
        self.emails.pop(pid, None)
        for l in self.listeners.values():
            if l.participant_id == pid:
                l.participant_id = None
        self._relink()

    def _on_final(self, e: dict) -> None:
        text, pid = e["text"], e.get("participant_id")
        speakers = self.record.speakers                                       # type: ignore[union-attr]
        key = e.get("speaker_key")
        p = self.people.get(pid) if pid else None
        # Link the host only after an explicit matching self-introduction.
        if p and not p["isHost"] and not self._host_voice and self.deps.settings.first_speaker_is_host:
            name = intro_name(text)
            if name and name.lower() == self.owner["name"].split()[0].lower():
                speakers.assign(key, self.host_pid)                            # the label now belongs to the host...
                speakers.remove_participant(pid)                               # ...so the temporary bubble goes away
                self._forget(pid)
                self.emit({"type": "participant.remove", "id": pid})
                self._host_voice, pid, p = True, self.host_pid, self.people[self.host_pid]
        elif p and p["isHost"]:
            self._host_voice = True
        lang = detect_language(text, SUPPORTED, self.primary)
        if p:
            votes = self._votes.setdefault(p["id"], {})
            votes[lang] = votes.get(lang, 0) + 1
            best = max(votes, key=lambda k: (votes[k], k == p["language"]))
            changed = False
            if best != p["language"] and not p["isHost"]:
                p["language"], changed = best, True
                for cp in self.cfg_people:
                    if cp.participant_id == p["id"]:
                        cp.spoken_language = cp.preferred_language = best
            if p["name"] is None and not p["isHost"]:
                name = intro_name(text)
                if name:
                    p["name"], changed = name, True
                    speakers.rename(p["id"], name)
            if changed:
                p["needsSignIn"] = p["language"] != self.primary and not p["listening"]
                self._upsert(p["id"])
                self._relink()
            p["talkMs"] += max(0, e["end_ms"] - e["start_ms"])
        line = {"id": e["utterance_id"], "participantId": p["id"] if p else "unknown", "text": text, "language": lang,
                "translations": {}, "tMs": e["start_ms"]}
        self.lines.append(line)
        self.emit({"type": "transcript.final", "line": line})
        targets = {l.language for l in self.listeners.values()} | {self.primary}
        for t in targets - {lang}:
            self._tasks.append(asyncio.create_task(self._caption(line, lang, t)))

    async def _caption(self, line: dict, source: str, target: str) -> None:
        if not self.captioner:
            return
        earlier = [l["text"] for l in self.lines if l["id"] != line["id"]][-3:]
        text = await self.captioner.translate(line["text"], source, target, earlier)
        if not text:
            return
        line["translations"][target] = text
        self.captions_log.append({"line_id": line["id"], "target_language": target, "text": text,
                                  "received_seconds": round((time.time() * 1000 - (self.started_at_ms or 0)) / 1000, 2)})
        self.emit({"type": "transcript.translation", "lineId": line["id"], "language": target, "text": text})

    # ================================================================== host commands
    def rename_person(self, pid: str, name: str) -> None:
        name = name.strip()
        if not name or len(name) > 80:
            raise ValueError("Enter a name between 1 and 80 characters.")
        if pid not in self.people:
            raise ValueError("That speaker is no longer in the meeting.")
        self.people[pid]["name"] = name
        if self.record:
            self.record.speakers.rename(pid, name)
        self._upsert(pid)
        self._relink()

    def remove_person(self, pid: str) -> None:
        p = self.people.get(pid)
        if not p or p["isHost"]:
            return
        if self.record:
            keys = [k for k, v in self.record.speakers.label_map.items() if v == pid]
            self.ignored.update(keys)
            self.record.speakers.remove_participant(pid)
        self._forget(pid)
        self.emit({"type": "participant.remove", "id": pid})

    # ================================================================== ending
    async def end(self) -> None:
        async with self._end_lock:
            if self.phase == "ended":
                return
            was_live = self.phase == "live"
            self.phase, self.ended_at = "ended", time.time()
            self.emit({"type": "meeting.phase", "phase": "ended"})
            self.source.close()
            if was_live and self._tasks:
                try:
                    await asyncio.wait_for(self._tasks[0], 45)                 # the recorder drains the transcription stream
                except (asyncio.TimeoutError, asyncio.CancelledError):
                    self._tasks[0].cancel()
                except Exception:
                    log.exception("recording ended with an error")
                for _ in range(40):                                            # let the last events reach the UI before stopping the pump
                    if self._pump_q is None or self._pump_q.empty():
                        break
                    await asyncio.sleep(0.05)
                await asyncio.sleep(0.05)
            for t in self._tasks[1:]:
                if t is not asyncio.current_task() and not t.done():
                    t.cancel()
            if self.relay:
                await self.relay.close()
            # Persist original context before any finalization/model call can fail.
            try:
                from .report_options import source_data
                out = self.deps.settings.data_dir / self.id
                out.mkdir(parents=True, exist_ok=True)
                (out / "source_context.json").write_text(json.dumps(source_data(self), ensure_ascii=False), encoding="utf-8")
            except Exception:
                log.exception("could not persist source context")
                self._notice("Source backup could not be saved. Download meeting data before leaving.")
            try:
                await self._summarize()
            except Exception:
                log.exception("summary failed")
                self.summary = self._fallback_summary("The summary could not be written. The recording and transcript are saved.")
            self.emit({"type": "summary.ready", "summary": self.summary})

    def _fallback_summary(self, why: str) -> dict:
        return {"title": self.title, "startedAt": self.started_at_ms or 0, "durationMs": int(((self.ended_at or time.time()) * 1000) - (self.started_at_ms or 0)) if self.started_at_ms else 0,
                "participants": [{"id": p["id"], "name": p["name"] or p["label"], "language": p["language"], "talkMs": p["talkMs"], "contributions": 0, "points": []}
                                 for p in self.people.values()],
                "decisions": [], "actions": [], "openQuestions": [why], "flagged": []}

    async def _summarize(self) -> None:
        d = self.deps
        if self.record is None or not self.record.assembler.utterances:
            self.summary = self._fallback_summary("Nothing was said, so there is nothing to summarize.")
            return
        # people who joined with the code but never matched a speaker still get a report
        for l in self.listeners.values():
            if l.participant_id is None and not any(self.emails.get(p.participant_id) == l.email for p in self.cfg_people):
                pid = f"speaker_{self._speaker_no + 1:03d}"
                self._speaker_no += 1
                self.cfg_people.append(Participant(pid, l.email.split("@")[0].title(), l.language, l.language))
                self.emails[pid] = l.email
                l.participant_id = pid
        for cp in self.cfg_people:                                            # a linked listener's language is the language they read reports in
            for l in self.listeners.values():
                if l.participant_id == cp.participant_id:
                    cp.preferred_language = l.language
        translator = FinalizeService(d.spark_main) if d.spark_main else None
        path = await self.record.finalize(translator, timeout=90, live_captions=self.captions_log or None)
        self.final_session = json.loads(path.read_text(encoding="utf-8"))
        recipients = [{"participant_id": p.participant_id, "language": p.preferred_language, "template_ids": None}
                      for p in self.cfg_people if self.emails.get(p.participant_id)]
        notice = None
        if d.spark_main:
            try:
                self.intelligence = await IntelPipeline(d.spark_main).run(self.final_session, None, recipients)
            except IntelError as exc:
                log.warning("intelligence failed: %s", exc)
                notice = "The project summary could not be written. The transcript and recording are saved."
        else:
            notice = "Summaries need Muse Spark (MODEL_API_KEY). The transcript and recording are saved."
        self.summary = build_summary(self.final_session, self.intelligence, self.title, notice)
        await self._persist()

    async def _persist(self) -> None:
        d = self.deps
        if not (d.store and self.final_session):
            return
        try:
            known = {p["participant_id"] for p in self.final_session["participants"]}
            self.db_ids = await d.store.save_pipeline_output(
                self.owner["id"], self.final_session, self.intelligence, title=self.title,
                member_emails={pid: em for pid, em in self.emails.items() if pid in known},
                consent_at=self.consent_at, retain_days=d.settings.retain_days)
            wav = d.settings.data_dir / self.id / "recording.wav"
            if wav.exists():
                await d.store.upload_recording(self.owner["id"], self.db_ids["session_id"], wav)
        except Exception:
            log.exception("could not save to Supabase")
            self._notice("The meeting could not be saved to your account. The summary is still shown here.")

    # ================================================================== email
    async def email_reports(self, *, to_participant: str | None) -> dict:
        d = self.deps
        if not (d.store and d.mailer):
            raise RuntimeError("Email needs Supabase and Resend to be configured.")
        if not (self.db_ids and self.intelligence):
            raise RuntimeError("The reports are not ready yet.")
        sent, skipped = [], []
        for r in self.intelligence["reports"]:
            pid = r["for_participant_id"]
            if to_participant and pid != to_participant:
                continue
            uuid = self.db_ids["report_ids"].get(r["report_id"])
            if not uuid or not self.emails.get(pid):
                skipped.append(pid)
                continue
            try:
                out = await deliver_report(d.store, d.mailer, uuid, requested_by=self.owner["id"], app_url=d.settings.app_url)
                sent.append({"participant_id": pid, **out})
            except MailerError as exc:
                skipped.append(f"{pid}: {exc}")
        return {"sent": sent, "skipped": skipped}

    def participant_for(self, listener: Listener) -> str | None:
        return listener.participant_id
