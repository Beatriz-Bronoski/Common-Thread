"""A local stand-in for wss://api.meta.ai/v1/asr/realtime that follows the documented
protocol (handshake frame, ack without `type`, binary PCM, endStream, close codes).
It does NOT prove the real service behaves this way; it proves our client follows the docs."""
from __future__ import annotations

import asyncio
import json

from websockets.asyncio.server import serve

BYTES_PER_MS = 48


def turn(turn_id, start, end, text, label=None, label_at=None, partials=()):
    """Scripted events for one turn (times = session audio ms)."""
    ev = [{"type": "speechStart", "turnId": turn_id, "audioProcessedMs": start}]
    for i, t in enumerate(partials):
        ev.append({"type": "transcript", "transcript": t, "final": False, "audioProcessedMs": start + 300 * (i + 1)})
    if label:
        ev.append({"type": "speaker", "label": label, "audioProcessedMs": label_at or (end - 100)})
    ev += [{"type": "speechEnd", "turnId": turn_id, "audioProcessedMs": end},
           {"type": "speechComplete", "turnId": turn_id, "transcript": text, "audioProcessedMs": end}]
    return ev


class MockMVT:
    def __init__(self, scripts, *, api_key="test-key", close_after_ms=None, close_code=1011,
                 close_reason="Max session duration reached", close_sessions=(0,)):
        self.scripts = scripts                 # scripts[i] = events for session i (last one repeats)
        self.api_key = api_key
        self.close_after_ms, self.close_code, self.close_reason = close_after_ms, close_code, close_reason
        self.close_sessions = set(close_sessions)
        self.handshakes: list[dict] = []
        self.audio_ms: list[int] = []
        self.sessions = 0
        self.port = 0
        self._srv = None

    async def start(self):
        self._srv = await serve(self._handler, "127.0.0.1", 0)
        self.port = self._srv.sockets[0].getsockname()[1]
        return f"ws://127.0.0.1:{self.port}/v1/asr/realtime"

    async def stop(self):
        self._srv.close()
        await self._srv.wait_closed()

    async def _handler(self, ws):
        idx = self.sessions
        self.sessions += 1
        self.audio_ms.append(0)
        hs = json.loads(await asyncio.wait_for(ws.recv(), 10))
        self.handshakes.append(hs)
        if hs.get("authorization", {}).get("accessToken") != f"Bearer {self.api_key}":
            await ws.send(json.dumps({"type": "error", "message": "invalid api key", "sessionId": ""}))
            await ws.close(1008, "invalid request")
            return
        await ws.send(json.dumps({"sessionId": f"mock-{idx}"}))
        script = list(self.scripts[min(idx, len(self.scripts) - 1)])
        try:
            async for msg in ws:
                if isinstance(msg, bytes):
                    self.audio_ms[idx] += len(msg) // BYTES_PER_MS
                    while script and script[0]["audioProcessedMs"] <= self.audio_ms[idx]:
                        await ws.send(json.dumps(script.pop(0)))
                    if idx in self.close_sessions and self.close_after_ms and self.audio_ms[idx] >= self.close_after_ms:
                        await ws.close(self.close_code, self.close_reason)
                        return
                elif json.loads(msg).get("type") == "endStream":
                    for ev in script:
                        await ws.send(json.dumps(ev))
                    await ws.close(1000)
                    return
        except Exception:
            return
