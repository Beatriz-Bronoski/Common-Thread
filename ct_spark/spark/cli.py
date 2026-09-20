"""Command line for the Muse Spark finalize service.

  python -m spark.cli smoke                                   # key + model + structured output check
  python -m spark.cli translate --in final_session.json --targets pt --report review.md
  python -m spark.cli serve --port 8787                       # POST /finalize (Contract 4) for any language

Key: MODEL_API_KEY (or META_API_KEY) in the environment or a .env file. Never commit it.
Model: muse-spark-1.3 by default. The '-contributor' tier is refused (it lets Meta train on your prompts).
"""
from __future__ import annotations

import argparse
import asyncio
import json
import os
import sys
import threading
from concurrent.futures import TimeoutError as FutureTimeout
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from jsonschema import Draft202012Validator

from .client import DEFAULT_MODEL, SparkAuthError, SparkClient, SparkError
from .report import render_review
from .service import FinalizeService

SCHEMA = Path(__file__).resolve().parent.parent / "contracts" / "person2_input.schema.json"


def load_key() -> str:
    env = Path(".env")
    if env.exists():
        for line in env.read_text().splitlines():
            if "=" in line and not line.lstrip().startswith("#"):
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip().strip("'\""))
    return os.environ.get("MODEL_API_KEY") or os.environ.get("META_API_KEY") or ""


def request_from_final(doc: dict, targets: list[str] | None, extra_glossary: list[str] | None = None) -> dict:
    primary = doc["session"]["primary_language"]
    targets = targets or sorted({p["preferred_language"] for p in doc["participants"]} - {primary})
    glossary = list(dict.fromkeys([*[p["name"] for p in doc["participants"]], *(extra_glossary or [])]))
    req = {"session_id": doc["session"]["session_id"], "target_languages": targets, "glossary": glossary,
           "utterances": [{"utterance_id": r["utterance_id"], "speaker_name": r.get("speaker_name"),
                           "original_language": r["language"], "text": r["original_text"],
                           "start_seconds": r["start_seconds"], "end_seconds": r["end_seconds"]}
                          for r in doc["transcript"]]}
    if doc.get("live_captions_heard"):
        req["live_captions_heard"] = doc["live_captions_heard"]
    return req


def apply_to_final(doc: dict, response: dict) -> dict:
    """Write the service's translations into a final session JSON (replacing same-language entries)."""
    by_utt: dict[str, list[dict]] = {}
    for t in response["translations"]:
        by_utt.setdefault(t["utterance_id"], []).append(t)
    for row in doc["transcript"]:
        new = by_utt.get(row["utterance_id"], [])
        replaced = {t["target_language"] for t in new}
        keep = [t for t in row.get("translations", []) if t["target_language"] not in replaced]
        n = row["utterance_id"].split("_")[-1]
        row["translations"] = keep + [
            {"translation_id": f"tr_{n}_{len(keep) + i + 1:03d}", "target_language": t["target_language"],
             "translated_text": t["text"], "flags": t["flags"]} for i, t in enumerate(new)]
    return doc


def validate(doc: dict, schema_path: Path) -> list[str]:
    schema = json.loads(schema_path.read_text(encoding="utf-8"))
    return [f"{'/'.join(map(str, e.path))}: {e.message[:140]}" for e in Draft202012Validator(schema).iter_errors(doc)]


def make_client(args) -> SparkClient:
    key = load_key()
    if not key:
        print("No key found. Put MODEL_API_KEY=... in .env or export it.")
        sys.exit(2)
    return SparkClient(key, model=args.model, base_url=args.base_url, reasoning_effort=args.effort or None)


async def cmd_smoke(args) -> int:
    client = make_client(args)
    req = {"session_id": "smoke", "target_languages": ["pt"], "glossary": ["CommonThread", "Yash"],
           "utterances": [
               {"utterance_id": "utt_001", "speaker_name": "Yash", "original_language": "en",
                "text": "We could ship the dashboard first, maybe by 3 PM on Friday.", "start_seconds": 1.0, "end_seconds": 5.0},
               {"utterance_id": "utt_002", "speaker_name": "Ana", "original_language": "en",
                "text": "Okay, I'll take the CommonThread captions UI.", "start_seconds": 6.0, "end_seconds": 9.0}]}
    try:
        resp = await FinalizeService(client).translate(req)
    except SparkAuthError as exc:
        print(f"AUTH FAILED: {exc}")
        return 1
    except SparkError as exc:
        print(f"FAILED: {exc}")
        return 1
    finally:
        await client.aclose()
    print(json.dumps(resp, indent=2, ensure_ascii=False))
    ok = len(resp["translations"]) == 2 and not resp["warnings"]
    print("\nOK: structured translation + audit round trip worked." if ok else "\nPARTIAL: see warnings above.")
    return 0 if ok else 1


async def cmd_translate(args) -> int:
    doc = json.loads(Path(args.inp).read_text(encoding="utf-8"))
    req = request_from_final(doc, args.targets, args.keyword)
    if not req["target_languages"]:
        print("No target languages: pass --targets pt (or add a participant with another preferred_language).")
        return 2
    client = make_client(args)
    try:
        resp = await FinalizeService(client, window=args.window).translate(req)
    except SparkError as exc:
        print(f"FAILED: {exc}")
        return 1
    finally:
        await client.aclose()
    out = apply_to_final(doc, resp)
    errors = validate(out, Path(args.schema))
    if errors:
        print("Result does not match person2_input.schema.json:\n  " + "\n  ".join(errors[:10]))
        return 1
    Path(args.out or args.inp.replace(".json", ".translated.json")).write_text(
        json.dumps(out, indent=2, ensure_ascii=False), encoding="utf-8")
    if args.report:
        Path(args.report).write_text(render_review(req, resp), encoding="utf-8")
    flagged = sum(1 for t in resp["translations"] if t["flags"])
    print(f"Translated {len(resp['translations'])} items, {flagged} flagged, {len(resp['warnings'])} warnings. "
          f"Tokens: {resp['usage']}")
    for n in resp["notes"]:
        print("  note:", n)
    return 0


def make_http_server(service: FinalizeService, loop: asyncio.AbstractEventLoop, host: str, port: int,
                     timeout: float = 300.0) -> ThreadingHTTPServer:
    class Handler(BaseHTTPRequestHandler):
        def _send(self, code: int, body: dict) -> None:
            data = json.dumps(body, ensure_ascii=False).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self):
            self._send(200 if self.path == "/health" else 404,
                       {"ok": True, "model": service.client.model} if self.path == "/health" else {"error": "not found"})

        def do_POST(self):
            if self.path != "/finalize":
                return self._send(404, {"error": "not found"})
            try:
                req = json.loads(self.rfile.read(int(self.headers.get("Content-Length", "0"))))
                fut = asyncio.run_coroutine_threadsafe(service.translate(req), loop)
                self._send(200, fut.result(timeout))
            except FutureTimeout:
                self._send(504, {"error": "finalize timed out"})
            except (KeyError, ValueError) as exc:
                self._send(400, {"error": f"bad request: {exc!r}"})
            except SparkError as exc:
                self._send(502, {"error": str(exc)})

        def log_message(self, *a):  # quiet
            pass

    return ThreadingHTTPServer((host, port), Handler)


def cmd_serve(args) -> int:
    loop = asyncio.new_event_loop()
    threading.Thread(target=loop.run_forever, daemon=True).start()
    service = FinalizeService(make_client(args))
    server = make_http_server(service, loop, args.host, args.port)
    print(f"Finalize service on http://{args.host}:{args.port}/finalize  (model {service.client.model})")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    return 0


def main() -> None:
    ap = argparse.ArgumentParser(prog="spark")
    sub = ap.add_subparsers(dest="cmd", required=True)
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--model", default=DEFAULT_MODEL)
    common.add_argument("--base-url", default="https://api.meta.ai/v1")
    common.add_argument("--effort", default="low", help="reasoning_effort: minimal|low|medium|high|xhigh ('' to omit)")
    sub.add_parser("smoke", parents=[common])
    t = sub.add_parser("translate", parents=[common])
    t.add_argument("--in", dest="inp", required=True, help="final_session.json from Person 1A")
    t.add_argument("--out")
    t.add_argument("--targets", nargs="+", help="e.g. pt (default: participants' other preferred languages)")
    t.add_argument("--keyword", action="append", help="extra term to keep verbatim (repeatable)")
    t.add_argument("--report", help="write a markdown review sheet for a bilingual reviewer")
    t.add_argument("--window", type=int, default=20)
    t.add_argument("--schema", default=str(SCHEMA))
    s = sub.add_parser("serve", parents=[common])
    s.add_argument("--host", default="127.0.0.1")
    s.add_argument("--port", type=int, default=8787)
    args = ap.parse_args()
    if args.cmd == "serve":
        sys.exit(cmd_serve(args))
    sys.exit(asyncio.run(cmd_smoke(args) if args.cmd == "smoke" else cmd_translate(args)))


if __name__ == "__main__":
    main()
