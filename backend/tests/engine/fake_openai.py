"""A stand-in for wss://api.openai.com/v1/realtime/translations following the cookbook's event names."""
from __future__ import annotations

import asyncio
import base64
import json

from websockets.asyncio.server import serve


class FakeOpenAI:
    def __init__(self, *, fail_first: int = 0):
        self.sessions: list[dict] = []          # one record per connection
        self.fail_first = fail_first
        self._srv = None
        self.url = ""

    async def start(self):
        self._srv = await serve(self._handler, "127.0.0.1", 0)
        port = self._srv.sockets[0].getsockname()[1]
        self.url = f"ws://127.0.0.1:{port}/v1/realtime/translations?model=gpt-realtime-translate"
        return self.url

    async def stop(self):
        self._srv.close()
        await self._srv.wait_closed()

    async def _handler(self, ws):
        rec = {"headers": dict(ws.request.headers), "path": ws.request.path, "language": None, "audio_bytes": 0, "closed": False}
        self.sessions.append(rec)
        if self.fail_first > 0:
            self.fail_first -= 1
            await ws.close(1011, "boom")
            return
        try:
            async for raw in ws:
                ev = json.loads(raw)
                if ev["type"] == "session.update":
                    rec["language"] = ev["session"]["audio"]["output"]["language"]
                elif ev["type"] == "session.input_audio_buffer.append":
                    pcm = base64.b64decode(ev["audio"])
                    rec["audio_bytes"] += len(pcm)
                    # "translate" by returning the same audio, marked so tests can tell it came back
                    await ws.send(json.dumps({"type": "session.output_audio.delta", "delta": base64.b64encode(pcm[:200]).decode()}))
        except Exception:
            pass
        finally:
            rec["closed"] = True
