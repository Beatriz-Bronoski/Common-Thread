"""Local control server for the host UI (Person 3) and Person 1B.

  ws://HOST:PORT/events  JSON events out; JSON commands in
  ws://HOST:PORT/audio   room audio out (Contract 1): each binary message is an
                         8-byte big-endian t_ms followed by 24 kHz mono PCM16 bytes

Commands (send JSON, receive {"type":"cmd.ok"|"cmd.error", "id": ...}):
  {"cmd":"enroll.start","participant_ids":["speaker_001","speaker_002"]}
  {"cmd":"enroll.stop"}
  {"cmd":"speaker.assign","speaker_key":"s0:A","participant_id":"speaker_001"}
  {"cmd":"speaker.correct","utterance_id":"utt_003","participant_id":"speaker_002","corrected_by":"speaker_002"}
  {"cmd":"session.stop"}
  {"cmd":"session.finalize"}
"""
from __future__ import annotations

import asyncio
import json
import struct

from websockets.asyncio.server import serve
from websockets.exceptions import ConnectionClosed


class ControlServer:
    """Provide local WebSocket access to meeting audio, events, and controls."""
    def __init__(self, session, translator=None, host: str = "127.0.0.1", port: int = 8765) -> None:
        """Store the session and local server settings."""
        self.session, self.translator, self.host, self.port = session, translator, host, port
        self._server = None

    async def start(self) -> None:
        """Start listening for WebSocket connections."""
        self._server = await serve(self._handler, self.host, self.port)
        self.port = self._server.sockets[0].getsockname()[1]

    async def close(self) -> None:
        """Stop the local server and wait for it to close."""
        if self._server:
            self._server.close()
            await self._server.wait_closed()

    async def _handler(self, ws) -> None:
        """Route a connection to the audio or events stream."""
        path = ws.request.path.split("?")[0]
        try:
            await (self._audio(ws) if path == "/audio" else self._events(ws))
        except ConnectionClosed:
            pass

    async def _audio(self, ws) -> None:
        """Send audio frames and their timestamps to a connected client."""
        q = self.session.bus.subscribe()
        try:
            while (chunk := await q.get()) is not None:
                await ws.send(struct.pack(">Q", chunk.t_ms) + chunk.pcm)
        finally:
            self.session.bus.unsubscribe(q)

    async def _events(self, ws) -> None:
        """Send meeting updates and receive control commands."""
        s = self.session
        q = s.events.subscribe()
        await ws.send(json.dumps({
            "type": "hello", "session_id": s.cfg.session_id,
            "participants": [p.__dict__ for p in s.cfg.participants],
            "speakers": s.speakers.snapshot(), "history": s.final_events}, ensure_ascii=False))

        async def pump() -> None:
            """Forward new meeting events to the connected client."""
            while True:
                await ws.send(json.dumps(await q.get(), ensure_ascii=False))

        pump_task = asyncio.create_task(pump())
        try:
            async for raw in ws:
                msg: object = {}
                try:
                    msg = json.loads(raw)
                    result = await self._command(msg)
                    await ws.send(json.dumps({"type": "cmd.ok", "id": msg.get("id"), **result}))
                except Exception as exc:
                    await ws.send(json.dumps({"type": "cmd.error",
                                              "id": msg.get("id") if isinstance(msg, dict) else None,
                                              "message": f"{type(exc).__name__}: {exc}"}))
        finally:
            pump_task.cancel()
            s.events.unsubscribe(q)

    async def _command(self, msg: dict) -> dict:
        """Handle commands for enrollment, speaker fixes, stopping, or finalizing."""
        s, cmd = self.session, msg.get("cmd")
        if cmd == "enroll.start":
            s.speakers.start_enrollment(msg["participant_ids"])
        elif cmd == "enroll.stop":
            s.speakers.stop_enrollment()
        elif cmd == "speaker.assign":
            s.speakers.assign(msg["speaker_key"], msg["participant_id"])
        elif cmd == "speaker.correct":
            s.speakers.correct(msg["utterance_id"], msg["participant_id"], msg["corrected_by"])
        elif cmd == "session.stop":
            s.stop()
        elif cmd == "session.finalize":
            return {"path": str(await s.finalize(self.translator))}
        else:
            raise ValueError(f"unknown command: {cmd!r}")
        return {}
