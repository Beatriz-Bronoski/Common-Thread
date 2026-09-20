"""Run the mock Muse Voice Transcribe locally so the CLI can be tried without a key:

  python -m tests.run_mock --port 8899 &
  MODEL_API_KEY=test-key python -m record.cli replay --wav demo.wav --participants people.json \
      --url ws://127.0.0.1:8899/v1/asr/realtime --enroll
"""
import argparse
import asyncio

from tests.record.mock_mvt_server import MockMVT, turn

DEMO = (turn(1, 1000, 2600, "Hi, I'm Ana.", "A", partials=["hi i'm"])
        + turn(2, 3400, 5000, "Hi, I'm Yash.", "B")
        + turn(3, 5800, 7600, "We should ship the dashboard first.", "A", partials=["we should"]))


async def main(port: int) -> None:
    from websockets.asyncio.server import serve
    mock = MockMVT([DEMO])
    async with serve(mock._handler, "127.0.0.1", port):
        print(f"mock Muse Voice Transcribe on ws://127.0.0.1:{port}/v1/asr/realtime  (key: test-key)")
        await asyncio.Future()

if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8899)
    asyncio.run(main(ap.parse_args().port))
