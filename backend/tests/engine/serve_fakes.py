"""Runs the whole engine against fake outside services and waits. Used by the web app's cross-stack test:
    python -m tests.engine.serve_fakes   (prints ENGINE_URL=... once ready)"""
import asyncio
import sys
import tempfile
from pathlib import Path

from tests.engine.harness import Stack


async def main():
    st = await Stack().start(Path(tempfile.mkdtemp()))
    print(f"ENGINE_URL={st.base}", flush=True)
    try:
        await asyncio.sleep(float(sys.argv[1]) if len(sys.argv) > 1 else 120)
    finally:
        await st.stop()

asyncio.run(main())
