"""Starts the whole engine in-process with a fake of every outside service, so a meeting can be run end to end without accounts."""
from __future__ import annotations

import asyncio
import json
import threading
import time
from pathlib import Path

import httpx
import uvicorn
from websockets.asyncio.client import connect

from ctplatform.mailer import MailConfig, ResendMailer
from ctplatform.store import SupabaseStore
from engine.app import create_app
from engine.deps import build_deps
from engine.settings import Settings
from spark.client import SparkClient
from tests.ctplatform.test_mailer_store import FakeResend
from tests.engine.fake_openai import FakeOpenAI
from tests.engine.fake_supabase import FakeSupabase
from tests.engine.scripted_spark import ScriptedSpark
from tests.engine.test_intel import writer as default_writer
from tests.record.mock_mvt_server import MockMVT, turn

# What the transcription service "hears" while the test streams 22 s of audio (times are audio milliseconds).
MEETING = (turn(1, 1000, 3200, "Hi everyone, I'm Yash. Let's get started.", "A")
           + turn(2, 4500, 7500, "Hey, I'm Lily. I can take the captions UI.", "B", partials=["hey i'm"])
           + turn(3, 9000, 12500, "Hola, soy Carlos. Puedo probar la traducción.", "C", partials=["hola soy"])
           + turn(4, 14000, 18000, "Great. We ship the dashboard first. The deadline isn't decided yet.", "A")
           + turn(5, 19000, 21500, "Me preocupa el retraso de la traducción para la demo.", "C"))

HOST = {"authorization": "Bearer dev:yash@example.com"}


def default_extract(payload):
    u = {x["id"]: x for x in payload["utterances"]}
    people = {p["name"]: p["id"] for p in payload["participants"]}

    def ids(sub):
        return [i for i, x in u.items() if sub.lower() in x["text"].lower()]
    return {
        "project": {"name": None, "problem": None, "solution": None, "target_users": [], "scope": [], "completed": [], "in_progress": [], "planned": [], "removed": []},
        "facts": [
            {"type": "decision", "text": "Ship the dashboard first.", "owner_participant_id": None, "deadline": None, "certainty": "confirmed", "evidence": ids("dashboard first")},
            {"type": "open_question", "text": "The deadline has not been decided.", "owner_participant_id": None, "deadline": None, "certainty": "confirmed", "evidence": ids("deadline")}],
        "tasks": [
            {"task": "Build the captions UI", "owner_participant_id": people.get("Lily"), "status": "planned", "certainty": "confirmed", "deadline": None, "evidence": ids("captions UI")},
            {"task": "Test the translation", "owner_participant_id": people.get("Carlos"), "status": "planned", "certainty": "confirmed", "deadline": None, "evidence": ids("probar la traduc")}],
        "blockers": [{"description": "Translation delay may be too high for the demo.", "affected_area": None, "owner_participant_id": None,
                      "status": "open", "certainty": "uncertain", "evidence": ids("retraso")}],
        "architecture_decisions": [], "technologies": [], "knowledge_gaps": []}


class Stack:
    async def start(self, tmp_path: Path, *, script=MEETING, spark_kw=None, openai=True, supabase=True, resend=True, **settings_kw):
        self.mvt = MockMVT([script], api_key="test-key")
        asr_url = await self.mvt.start()
        self.openai = FakeOpenAI()
        oa_url = await self.openai.start()
        self.spark = ScriptedSpark(**{"extract": default_extract, "writer": default_writer, **(spark_kw or {})})
        self.supa, self.resend = FakeSupabase(), FakeResend()
        settings = Settings(translation_backend="python", app_url="http://app.test", allowed_origins=["*"], data_dir=tmp_path, asr_url=asr_url, asr_key="test-key",
                            openai_key="sk-test" if openai else "", openai_url=oa_url, dev_auth=True, retain_days=30, **settings_kw)
        deps = build_deps(settings)
        deps.spark_main = SparkClient("k", transport=self.spark.transport(), backoff_base=0.0)
        deps.spark_fast = SparkClient("k", transport=self.spark.transport(), backoff_base=0.0, reasoning_effort="minimal")
        deps.store = SupabaseStore("https://x.supabase.co", "sb_secret", transport=self.supa.transport()) if supabase else None
        deps.mailer = ResendMailer(MailConfig(api_key="re_t", from_address="CommonThread <reports@ourdomain.dev>"),
                                   transport=self.resend.transport(), backoff_base=0.0) if resend else None
        self.deps, self.app = deps, create_app(deps)
        cfg = uvicorn.Config(self.app, host="127.0.0.1", port=0, log_level="warning", ws_max_size=2 ** 20)
        self.server = uvicorn.Server(cfg)
        self.thread = threading.Thread(target=self.server.run, daemon=True)
        self.thread.start()
        while not self.server.started:
            await asyncio.sleep(0.02)
        self.port = self.server.servers[0].sockets[0].getsockname()[1]
        self.base = f"http://127.0.0.1:{self.port}"
        self.http = httpx.AsyncClient(base_url=self.base, timeout=30)
        return self

    def ws(self, path: str):
        return connect(f"ws://127.0.0.1:{self.port}{path}", max_size=2 ** 22)

    async def stop(self):
        await self.http.aclose()
        self.server.should_exit = True
        await asyncio.get_running_loop().run_in_executor(None, self.thread.join, 15)
        await self.mvt.stop()
        await self.openai.stop()


async def open_ws(stack: Stack, path: str, auth: dict):
    ws = await stack.ws(path).__aenter__()
    await ws.send(json.dumps({"type": "auth", **auth}))
    return ws


class Collector:
    """Reads a WebSocket in the background into a list."""

    def __init__(self, ws, binary: bool = False):
        self.ws, self.items, self.closed = ws, [], None
        self.task = asyncio.create_task(self._run())

    async def _run(self):
        try:
            async for m in self.ws:
                self.items.append(m if isinstance(m, bytes) else json.loads(m))
        except Exception as exc:
            self.closed = exc

    def of(self, kind: str):
        return [i for i in self.items if isinstance(i, dict) and i.get("type") == kind]


async def until(cond, timeout: float = 15.0, what: str = "condition"):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        if cond():
            return
        await asyncio.sleep(0.05)
    raise AssertionError(f"timed out waiting for {what}")
