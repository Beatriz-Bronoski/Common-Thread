"""python -m engine.doctor : checks each outside service with your real keys, so a problem shows up now and not in the demo."""
from __future__ import annotations

import asyncio
import json
import sys

import httpx
import websockets

from record.mvt import MetaRealtimeClient
from record.audio import AudioChunk
from spark.client import SparkClient, SparkError

from .settings import Settings


async def _check(name: str, coro) -> bool:
    try:
        detail = await asyncio.wait_for(coro, 30)
        print(f"  ok    {name}" + (f"  ({detail})" if detail else ""))
        return True
    except Exception as exc:
        print(f"  FAIL  {name}: {str(exc)[:160]}")
        return False


async def main(s: Settings) -> int:
    print("CommonThread doctor\n")
    results = []
    if s.asr_key:
        async def asr():
            c = MetaRealtimeClient(s.asr_key, url=s.asr_url, keywords=["test"], language_bias=["English"])
            queue = asyncio.Queue()
            states = []
            task = asyncio.create_task(c.stream(queue, lambda e: None, on_status=states.append))
            try:
                for i in range(10):
                    await queue.put(AudioChunk(i * 80, bytes(3840)))
                    await asyncio.sleep(0.08)
                await queue.put(None)
                await task
                if not any(e.get("state") == "ok" for e in states):
                    raise RuntimeError("Transcription handshake was not confirmed")
            finally:
                if not task.done():
                    task.cancel()
                    await asyncio.gather(task, return_exceptions=True)
        results.append(await _check("Muse Voice Transcribe: connects with your key", asr()))

        async def spark():
            out = await SparkClient(s.asr_key, model=s.spark_model, base_url=s.spark_url).chat_json(
                'Reply with {"ok": true}.', {"ping": 1}, {"type": "object", "additionalProperties": False, "required": ["ok"], "properties": {"ok": {"type": "boolean"}}}, "ping")
            return "structured output works" if out.get("ok") else "unexpected reply"
        results.append(await _check("Muse Spark: answers with structured JSON", spark()))
    else:
        print("  skip  Muse Voice Transcribe and Muse Spark (MODEL_API_KEY is empty)")
        results.append(False)
    if s.openai_key:
        async def oa():
            async with websockets.connect(s.openai_url, additional_headers={"Authorization": f"Bearer {s.openai_key}"}, open_timeout=15) as ws:
                await ws.send(json.dumps({"type": "session.update", "session": {"audio": {"output": {"language": "es"}}}}))
        results.append(await _check("OpenAI gpt-realtime-translate: opens a session", oa()))
    else:
        print("  skip  OpenAI (OPENAI_API_KEY is empty): people will get captions but no spoken translation")
    if s.supabase_url and s.supabase_secret:
        async def sb():
            async with httpx.AsyncClient(timeout=15) as c:
                r = await c.get(f"{s.supabase_url}/rest/v1/sessions?select=id&limit=1", headers={"apikey": s.supabase_secret, "authorization": f"Bearer {s.supabase_secret}"})
                if r.status_code == 404 or "relation" in r.text:
                    raise RuntimeError("the tables are missing: run supabase/migrations/0001_init.sql in the SQL editor")
                r.raise_for_status()
        results.append(await _check("Supabase: database reachable and migrated", sb()))
    else:
        print("  skip  Supabase (accounts and saved meetings need SUPABASE_URL and SUPABASE_SECRET_KEY)")
    if s.resend_key:
        async def rs():
            async with httpx.AsyncClient(timeout=15) as c:
                r = await c.get("https://api.resend.com/domains", headers={"authorization": f"Bearer {s.resend_key}"})
                r.raise_for_status()
                verified = [d["name"] for d in r.json().get("data", []) if d.get("status") == "verified"]
                return f"verified domains: {', '.join(verified) or 'none, so Resend only delivers to your own address'}"
        results.append(await _check("Resend: key accepted", rs()))
    else:
        print("  skip  Resend (emailing reports needs RESEND_API_KEY)")
    print()
    print("Everything needed for a live meeting works." if all(results) and results else "Fix the FAIL/skip lines above before a live meeting.")
    return 0 if all(results) and results else 1


if __name__ == "__main__":
    sys.exit(asyncio.run(main(Settings.from_env())))
