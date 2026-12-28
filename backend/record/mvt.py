"""Client for Meta Muse Voice Transcribe realtime API.

Protocol (from https://dev.meta.ai/docs/api-reference/voice/realtime and
https://dev.meta.ai/docs/speech-to-text):

  * wss://api.meta.ai/v1/asr/realtime  (Authorization HEADER IS IGNORED)
  * first frame, within 10 s: JSON handshake carrying the key in authorization.accessToken
  * server replies with {"sessionId": ...} (the only frame without a "type")
  * then binary frames of raw mono PCM16 (we use 24 kHz), paced at REAL TIME.
    Never more than 5 s ahead; keep sending silence; otherwise close code 1008.
  * client ends with {"type": "endStream"}; keep reading until the server closes 1000
  * sessions are capped at 60 min and there is no resume token, so we rotate early
"""
from __future__ import annotations

import asyncio
import json
import uuid
from dataclasses import dataclass
from typing import Callable, Sequence

import websockets
from websockets.exceptions import ConnectionClosed, InvalidHandshake

from .audio import FRAME_MS, AudioChunk

ASR_URL = "wss://api.meta.ai/v1/asr/realtime"
MODEL = "muse-voice-transcribe-1.0"
DEFAULT_MAX_SESSION_MS = 55 * 60 * 1000   # documented cap is 60 min; rotate before it


class FatalSttError(RuntimeError):
    """Retrying will not help (bad key, bad config, rejected pacing, retries exhausted)."""


@dataclass
class SttEvent:
    """Carry a transcription event with its connection index and time offset."""
    type: str            # transcript | speechStart | speechEnd | speechComplete | speaker | error | _session_closed
    data: dict
    session_index: int   # which realtime session produced it (speaker labels are per session)
    offset_ms: int       # session-timeline ms of this session's first audio frame


@dataclass
class _State:
    """Track timing and errors for one connection to Meta."""
    index: int
    offset_ms: int | None = None
    last_sent_ms: int | None = None
    last_error: str = ""


def close_info(exc: BaseException) -> tuple[int | None, str]:
    """Read the close code and reason from a connection error."""
    rcvd = getattr(exc, "rcvd", None)
    if rcvd is not None:
        return rcvd.code, rcvd.reason or ""
    return getattr(exc, "code", None), getattr(exc, "reason", "") or ""


class MetaRealtimeClient:
    """Manage the live audio connection to Meta's transcription service."""
    def __init__(self, api_key: str, *, url: str = ASR_URL, model: str = MODEL,
                 mode: str = "DIARIZATION", keywords: Sequence[str] = (),
                 language_bias: Sequence[str] = (), max_session_ms: int = DEFAULT_MAX_SESSION_MS,
                 max_retries: int = 5, backoff_base: float = 1.0, drain_timeout: float = 30.0,
                 ack_timeout: float = 10.0, connect: Callable | None = None) -> None:
        """Set connection options, retry limits, and the API key."""
        if not api_key:
            raise FatalSttError("No API key. Set MODEL_API_KEY (or META_API_KEY).")
        self.api_key, self.url, self.model, self.mode = api_key, url, model, mode
        self.keywords, self.language_bias = list(keywords), list(language_bias)
        self.max_session_ms, self.max_retries = max_session_ms, max_retries
        self.backoff_base, self.drain_timeout, self.ack_timeout = backoff_base, drain_timeout, ack_timeout
        self._connect = connect or websockets.connect
        self._carry: AudioChunk | None = None

    # ------------------------------------------------------------------ handshake
    def handshake_frame(self) -> dict:
        """Build the first message sent to Meta to start transcription."""
        frame: dict = {
            "authorization": {"accessToken": f"Bearer {self.api_key}"},
            "audioEncoding": "PCM_24KHZ",
            "model": self.model,
            "mode": self.mode,
            "partialMode": "CUMULATIVE",
            "emitAudioProgress": False,
        }
        if self.keywords:
            frame["keywords"] = self.keywords          # names, project terms; fixed for the session
        if self.language_bias:
            frame["languageBias"] = self.language_bias  # English language NAMES, e.g. "Portuguese"
        return frame

    # ------------------------------------------------------------------ main loop
    async def stream(self, audio_q: asyncio.Queue, on_event: Callable[[SttEvent], None],
                     on_status: Callable[[dict], None] | None = None,
                     on_gap: Callable[[int, int, str], None] | None = None) -> None:
        """Stream audio, retry lost connections, and rotate long sessions."""
        status = on_status or (lambda s: None)
        index, failures = 0, 0
        while True:
            state = _State(index)
            reason = ""
            try:
                status({"state": "connecting", "session_index": index})
                result = await self._run_one(state, audio_q, on_event, status)
                if result == "eof":
                    status({"state": "closed", "session_index": index})
                    return
                index, failures = index + 1, 0          # planned rotation
                continue
            except FatalSttError as exc:
                status({"state": "down", "reason": str(exc)})
                raise
            except ConnectionClosed as exc:
                code, why = close_info(exc)
                if code == 1008:
                    msg = f"Server rejected the stream (1008): {why or state.last_error or 'invalid request or pacing'}"
                    status({"state": "down", "reason": msg})
                    raise FatalSttError(msg) from exc
                if code == 1011 and "Max session duration" in why:
                    index, failures = index + 1, 0
                    continue
                reason = f"closed {code} {why or state.last_error}".strip()
                wait = self.backoff_base * (4 if code == 1013 else 1)
            except (OSError, asyncio.TimeoutError, InvalidHandshake) as exc:
                reason, wait = repr(exc), self.backoff_base
            failures += 1
            if failures > self.max_retries:
                msg = f"Speech-to-text unavailable after {self.max_retries} retries ({reason})"
                status({"state": "down", "reason": msg})
                raise FatalSttError(msg)
            status({"state": "degraded", "reason": reason, "retry": failures})
            await asyncio.sleep(min(wait * 2 ** (failures - 1), 30))
            ended = self._drop_backlog(audio_q, state, on_gap, reason)
            if ended:
                status({"state": "closed", "session_index": index})
                return
            index += 1                                    # new server session, new speaker labels

    # ------------------------------------------------------------------ one session
    async def _run_one(self, state: _State, audio_q: asyncio.Queue,
                       on_event: Callable[[SttEvent], None], status: Callable[[dict], None]) -> str:
        """Run one connection with separate tasks for sending and receiving."""
        uri = f"{self.url}?sessionId=ct-{uuid.uuid4()}"
        try:
            async with self._connect(uri, open_timeout=30) as ws:
                await ws.send(json.dumps(self.handshake_frame()))
                ack = json.loads(await asyncio.wait_for(ws.recv(), self.ack_timeout))
                # The ack is the only server frame WITHOUT a "type". An error event also carries a
                # sessionId (empty if none was assigned), so "has sessionId" is not enough.
                if "type" in ack or "sessionId" not in ack:
                    raise FatalSttError(f"Handshake rejected: {ack.get('message') or ack}")
                status({"state": "ok", "session_index": state.index, "server_session_id": ack["sessionId"]})
                sender = asyncio.create_task(self._send_loop(ws, audio_q, state))
                receiver = asyncio.create_task(self._recv_loop(ws, state, on_event))
                try:
                    done, _ = await asyncio.wait({sender, receiver}, return_when=asyncio.FIRST_COMPLETED)
                    if receiver in done and sender not in done:
                        sender.cancel()
                        await receiver                       # re-raises ConnectionClosed if that was the cause
                        raise ConnectionError("server closed the stream before input ended")
                    result = sender.result()
                    await asyncio.wait_for(receiver, self.drain_timeout)
                    return result
                finally:
                    for t in (sender, receiver):
                        if not t.done():
                            t.cancel()
                    await asyncio.gather(sender, receiver, return_exceptions=True)
        finally:
            on_event(SttEvent("_session_closed", {}, state.index, state.offset_ms or 0))

    async def _send_loop(self, ws, audio_q: asyncio.Queue, state: _State) -> str:
        """Send audio frames until the stream ends or needs a new session."""
        while True:
            if self._carry is not None:
                chunk, self._carry = self._carry, None
            else:
                chunk = await audio_q.get()
            if chunk is None:
                await ws.send(json.dumps({"type": "endStream"}))
                return "eof"
            if state.offset_ms is None:
                state.offset_ms = chunk.t_ms
            if chunk.t_ms - state.offset_ms >= self.max_session_ms:
                self._carry = chunk                          # belongs to the next session
                await ws.send(json.dumps({"type": "endStream"}))
                return "rotate"
            await ws.send(chunk.pcm)
            state.last_sent_ms = chunk.t_ms + FRAME_MS

    async def _recv_loop(self, ws, state: _State, on_event: Callable[[SttEvent], None]) -> None:
        """Read Meta's messages and pass events to the caller."""
        async for message in ws:
            if isinstance(message, bytes):
                continue
            try:
                data = json.loads(message)
            except ValueError:
                continue
            kind = data.get("type", "")
            if kind == "error":
                state.last_error = data.get("message", "")
            on_event(SttEvent(kind, data, state.index, state.offset_ms or 0))

    @staticmethod
    def _drop_backlog(audio_q: asyncio.Queue, state: _State,
                      on_gap: Callable[[int, int, str], None] | None, reason: str) -> bool:
        """After an outage, audio queued during the wait is older than real time.
        Sending it fast would trip the pacing limit, so drop it and report the gap
        (the raw audio is still in recording.wav). Returns True if the source already ended."""
        first = last = None
        ended = False
        while not audio_q.empty():
            chunk = audio_q.get_nowait()
            if chunk is None:
                ended = True
                break
            first = chunk.t_ms if first is None else first
            last = chunk.t_ms + FRAME_MS
        start = state.last_sent_ms if state.last_sent_ms is not None else first
        if on_gap and start is not None and last is not None and last > start:
            on_gap(start, last, reason)
        return ended
