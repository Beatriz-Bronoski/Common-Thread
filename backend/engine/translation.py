"""Live spoken translation: OpenAI Realtime Translation, one session per listener language.

From OpenAI's cookbook for gpt-realtime-translate (server-side WebSocket variant):
  * wss://api.openai.com/v1/realtime/translations?model=gpt-realtime-translate, key in the Authorization header
  * session.update sets session.audio.output.language (the target language). No custom prompts or voices.
  * continuous 24 kHz PCM16 in via session.input_audio_buffer.append (base64), INCLUDING silence
  * translated audio out as base64 24 kHz PCM16 in session.output_audio.delta; text in session.output_transcript.delta
  * one session per target language; the source language is detected
A session is opened when the first listener of a language arrives and closed when the last one leaves, so we only pay
for languages someone is actually listening to.
"""
from __future__ import annotations

import asyncio
import base64
import contextlib
import json
from dataclasses import dataclass, field
from typing import Callable

import websockets

OPENAI_TRANSLATE_URL = "wss://api.openai.com/v1/realtime/translations?model=gpt-realtime-translate"
MAX_QUEUE_FRAMES = 60          # about 5 s of audio; older audio is dropped rather than played late


@dataclass(eq=False)
class Listener:
    token: str
    email: str
    language: str
    audio: asyncio.Queue = field(default_factory=lambda: asyncio.Queue(maxsize=200))   # bytes (PCM) or dict (status)
    participant_id: str | None = None

    def offer(self, item) -> None:
        if self.audio.full():
            with contextlib.suppress(asyncio.QueueEmpty):
                self.audio.get_nowait()                   # never let a slow listener fall behind and hear old speech
        self.audio.put_nowait(item)


class LanguageSession:
    def __init__(self, language: str, api_key: str, url: str, connect: Callable | None, notify: Callable[[dict], None],
                 max_retries: int = 4, backoff: float = 0.5) -> None:
        self.language, self.api_key, self.url = language, api_key, url
        self._connect = connect or websockets.connect
        self.listeners: dict[str, Listener] = {}
        self._in: asyncio.Queue[bytes] = asyncio.Queue(maxsize=MAX_QUEUE_FRAMES)
        self._notify, self.max_retries, self.backoff = notify, max_retries, backoff
        self._task: asyncio.Task | None = None
        self.state = "connecting"
        self.audio_out_bytes = 0

    def start(self) -> None:
        if self._task is None:
            self._task = asyncio.create_task(self._run())

    async def stop(self) -> None:
        if self._task:
            self._task.cancel()
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await self._task
            self._task = None

    def feed(self, pcm: bytes) -> None:
        if self._in.full():
            with contextlib.suppress(asyncio.QueueEmpty):
                self._in.get_nowait()
        self._in.put_nowait(pcm)

    def _status(self, state: str, detail: str = "") -> None:
        self.state = state
        msg = {"type": "audio.status", "state": state, "language": self.language, **({"detail": detail} if detail else {})}
        for l in self.listeners.values():
            l.offer(msg)
        self._notify({"type": "translation.status", "language": self.language, "state": state, "detail": detail})

    async def _run(self) -> None:
        failures = 0
        while True:
            try:
                async with self._connect(self.url, additional_headers={"Authorization": f"Bearer {self.api_key}"},
                                         open_timeout=20) as ws:
                    await ws.send(json.dumps({"type": "session.update", "session": {"audio": {"output": {"language": self.language}}}}))
                    self._status("ok")
                    failures = 0
                    sender = asyncio.create_task(self._send_loop(ws))
                    try:
                        async for raw in ws:
                            self._handle(raw)
                    finally:
                        sender.cancel()
                        with contextlib.suppress(asyncio.CancelledError, Exception):
                            await sender
                    detail = "closed by server"
            except asyncio.CancelledError:
                raise
            except Exception as exc:                   # connection refused, auth failure, dropped socket
                detail = repr(exc)[:200]
            failures += 1
            if failures > self.max_retries:
                self._status("down", detail)
                return
            self._status("degraded", detail)
            await asyncio.sleep(min(self.backoff * 2 ** (failures - 1), 8))

    async def _send_loop(self, ws) -> None:
        while True:
            pcm = await self._in.get()
            await ws.send(json.dumps({"type": "session.input_audio_buffer.append", "audio": base64.b64encode(pcm).decode("ascii")}))

    def _handle(self, raw) -> None:
        if isinstance(raw, bytes):
            return
        try:
            ev = json.loads(raw)
        except ValueError:
            return
        kind = ev.get("type", "")
        if kind == "session.output_audio.delta":
            try:
                pcm = base64.b64decode(ev["delta"])
            except (KeyError, ValueError):
                return
            self.audio_out_bytes += len(pcm)
            for l in self.listeners.values():
                l.offer(pcm)
        elif kind == "error":
            self._status("degraded", str(ev.get("error", ev))[:200])


class TranslationRelay:
    """Fans the room audio into one translation session per listener language, and the translated audio out to listeners."""

    def __init__(self, api_key: str, *, url: str = OPENAI_TRANSLATE_URL, connect: Callable | None = None,
                 notify: Callable[[dict], None] = lambda e: None, primary_language: str = "en") -> None:
        self.api_key, self.url, self._connect, self._notify = api_key, url, connect, notify
        self.primary_language = primary_language
        self.sessions: dict[str, LanguageSession] = {}

    def add_listener(self, l: Listener) -> None:
        if l.language == self.primary_language:
            l.offer({"type": "audio.status", "state": "original", "language": l.language})   # nothing to translate: they hear the room
            return
        s = self.sessions.get(l.language)
        if s is None:
            s = self.sessions[l.language] = LanguageSession(l.language, self.api_key, self.url, self._connect, self._notify)
            s.start()
        s.listeners[l.token] = l
        l.offer({"type": "audio.status", "state": s.state, "language": l.language})

    async def remove_listener(self, l: Listener) -> None:
        s = self.sessions.get(l.language)
        if not s:
            return
        s.listeners.pop(l.token, None)
        if not s.listeners:
            self.sessions.pop(l.language, None)
            await s.stop()

    def feed(self, pcm: bytes) -> None:
        for s in self.sessions.values():
            s.feed(pcm)

    async def close(self) -> None:
        sessions, self.sessions = list(self.sessions.values()), {}
        for s in sessions:
            await s.stop()

    @property
    def languages(self) -> list[str]:
        return sorted(self.sessions)
