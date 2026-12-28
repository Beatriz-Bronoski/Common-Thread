"""Command line for Person 1A.

  python -m record.cli smoke  [--wav clip.wav]           # day-one check: key + handshake + events
  python -m record.cli replay --wav demo.wav --participants people.json --session-id ct_demo
  python -m record.cli live   --participants people.json --session-id ct_demo [--serve 8765]

The key is read from MODEL_API_KEY (or META_API_KEY), or from a .env file. Never commit it.
"""
from __future__ import annotations

import argparse
import asyncio
import json
import os
import sys
from pathlib import Path

from .audio import FRAME_BYTES, FRAME_MS, AudioBus, AudioChunk, MicSource, WavSource
from .mvt import ASR_URL, FatalSttError, MetaRealtimeClient
from .server import ControlServer
from .session import RecordSession, SessionConfig
from .speakers import Participant


def load_key() -> str:
    """Read the API key from the environment or a local .env file."""
    env = Path(".env")
    if env.exists():
        for line in env.read_text().splitlines():
            if "=" in line and not line.lstrip().startswith("#"):
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip().strip("'\""))
    return os.environ.get("MODEL_API_KEY") or os.environ.get("META_API_KEY") or ""


def load_participants(path: str) -> list[Participant]:
    """Read the participant list from a JSON file."""
    return [Participant(**p) for p in json.loads(Path(path).read_text(encoding="utf-8"))]


async def cmd_smoke(args) -> int:
    """Streams either a WAV or 3 s of silence and prints every server event."""
    key = load_key()
    if not key:
        print("No key found. Put MODEL_API_KEY=... in .env or export it.")
        return 2
    client = MetaRealtimeClient(key, mode=args.mode, keywords=args.keyword or [],
                                language_bias=args.language or [], url=args.url or ASR_URL)
    bus = AudioBus()
    q = bus.subscribe()

    async def silence() -> None:
        """Send three seconds of silence to test the connection."""
        for i in range(3000 // FRAME_MS):
            bus.publish(AudioChunk(i * FRAME_MS, b"\x00" * FRAME_BYTES))
            await asyncio.sleep(FRAME_MS / 1000)
        bus.close()

    feeder = asyncio.create_task(WavSource(args.wav).run(bus) if args.wav else silence())
    n = {"events": 0}

    def on_event(ev) -> None:
        """Print each response event and count it."""
        if ev.type == "_session_closed":
            return
        n["events"] += 1
        print(f"  {ev.type:15s} {json.dumps({k: v for k, v in ev.data.items() if k != 'type'}, ensure_ascii=False)}")

    try:
        await client.stream(q, on_event, lambda s: print("status:", s))
    except FatalSttError as exc:
        print(f"FAILED: {exc}")
        return 1
    finally:
        await feeder
    print(f"OK: handshake accepted and stream closed cleanly ({n['events']} events).")
    return 0


async def run_session(args, source) -> int:
    """Run a recording session and save the final output."""
    key = load_key()
    if not key:
        print("No key found. Put MODEL_API_KEY=... in .env or export it.")
        return 2
    participants = load_participants(args.participants)
    cfg = SessionConfig(
        session_id=args.session_id, participants=participants, out_dir=Path(args.out) / args.session_id,
        api_key=key, primary_language=args.primary_language,
        keywords=[*(args.keyword or []), *[p.name for p in participants]],
        language_bias=args.language or [], url=args.url)
    session = RecordSession(cfg, source)
    server = None
    if args.serve:
        server = ControlServer(session, port=args.serve)
        await server.start()
        print(f"Control server: ws://127.0.0.1:{server.port}/events  and  /audio")
    if args.enroll:
        session.speakers.start_enrollment([p.participant_id for p in participants])

    async def printer() -> None:
        """Print live transcript and status updates in the terminal."""
        q = session.events.subscribe()
        while True:
            e = await q.get()
            if e["type"] == "transcript.final":
                who = e.get("speaker_name") or e.get("speaker_key") or "?"
                print(f"[{e['start_ms'] / 1000:7.1f}s] {who}: {e['text']}")
            elif e["type"] in ("stt.status", "stt.gap", "enrollment.state", "finalize.warning"):
                print(f"  ({e['type']}: { {k: v for k, v in e.items() if k not in ('seq', 'ts', 'type')} })")

    printer_task = asyncio.create_task(printer())
    try:
        import signal
        asyncio.get_running_loop().add_signal_handler(signal.SIGINT, session.stop)   # Ctrl-C = stop recording
    except (NotImplementedError, RuntimeError):
        pass                                                                          # Windows: use session.stop over the control server
    await session.run()
    printer_task.cancel()
    try:
        path = await session.finalize()
        print(f"\nFinal session JSON: {path}")
        print(f"Audio: {cfg.out_dir / 'recording.wav'}   Events: {cfg.out_dir / 'events.jsonl'}")
        rc = 0
    except Exception as exc:
        print(f"\nCould not finalize: {exc}")
        rc = 1
    if server:
        await server.close()
    return rc


def main() -> None:
    """Read terminal options and start the selected command."""
    ap = argparse.ArgumentParser(prog="record")
    sub = ap.add_subparsers(dest="cmd", required=True)
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--url", help="override WebSocket URL (tests use a mock)")
    common.add_argument("--keyword", action="append", help="term to bias recognition toward (repeatable)")
    common.add_argument("--language", action="append", help='language NAME to bias toward, e.g. "Portuguese"')

    s = sub.add_parser("smoke", parents=[common])
    s.add_argument("--wav")
    s.add_argument("--mode", default="DIARIZATION", choices=["PUSH_TO_TALK", "ENDPOINTING", "DIARIZATION"])

    for name in ("replay", "live"):
        p = sub.add_parser(name, parents=[common])
        p.add_argument("--participants", required=True, help="JSON list of {participant_id,name,preferred_language}")
        p.add_argument("--session-id", default="ct_session_001")
        p.add_argument("--primary-language", default="en")
        p.add_argument("--out", default="sessions")
        p.add_argument("--serve", type=int, help="start the control server on this port")
        p.add_argument("--enroll", action="store_true", help="start enrollment immediately, everyone in order")
        if name == "replay":
            p.add_argument("--wav", required=True)
            p.add_argument("--speed", type=float, default=1.0, help="keep 1.0 against the real API")
        else:
            p.add_argument("--device")

    args = ap.parse_args()
    try:
        if args.cmd == "smoke":
            rc = asyncio.run(cmd_smoke(args))
        elif args.cmd == "replay":
            rc = asyncio.run(run_session(args, WavSource(args.wav, speed=args.speed)))
        else:
            src = MicSource(args.device)
            rc = asyncio.run(run_session(args, src))
    except KeyboardInterrupt:
        rc = 130
    sys.exit(rc)


if __name__ == "__main__":
    main()
