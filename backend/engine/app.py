"""The engine's HTTP and WebSocket surface (what web/src/services/real.ts talks to).

  POST /api/sessions                  host (Supabase token)  create a meeting -> code, join link
  POST /api/join                      anyone with a code     -> join token (this is how attendees "sign in")
  WS   /api/sessions/{id}/events      host or attendee       UI events out, host commands in
  WS   /api/sessions/{id}/audio       host                   microphone audio in (24 kHz mono PCM16)
  WS   /api/sessions/{id}/listen      attendee               translated audio out (24 kHz mono PCM16) + status
  POST /api/sessions/{id}/email       host or attendee       email the reports
WebSocket clients authenticate with their first message, never in the URL (URLs end up in logs).
"""
from __future__ import annotations

import asyncio
import contextlib
import json
import os
from pathlib import Path
import re
import time
from collections import defaultdict, deque
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request, WebSocket
from fastapi.middleware.cors import CORSMiddleware

from .deps import Deps
from .manager import Manager
from .settings import SUPPORTED

MAX_AUDIO_MESSAGE = 64 * 1024
_EMAIL = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]{2,}$")


class RateLimiter:
    def __init__(self, limit: int, per_seconds: float) -> None:
        self.limit, self.per, self.hits = limit, per_seconds, defaultdict(deque)

    def allow(self, key: str) -> bool:
        now, q = time.monotonic(), self.hits[key]
        while q and now - q[0] > self.per:
            q.popleft()
        if len(q) >= self.limit:
            return False
        q.append(now)
        return True


def create_app(deps: Deps) -> FastAPI:
    mgr = Manager(deps)

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        mgr.start_cleaner()
        yield
        await mgr.close()

    app = FastAPI(title="CommonThread engine", lifespan=lifespan)
    app.add_middleware(CORSMiddleware, allow_origins=deps.settings.allowed_origins, allow_methods=["*"], allow_headers=["*"])
    join_limit = RateLimiter(20, 60)
    app.state.manager = mgr

    async def host_user(request: Request) -> dict:
        auth = request.headers.get("authorization", "")
        user = await deps.authenticate(auth[7:]) if auth.lower().startswith("bearer ") else None
        if not user:
            raise HTTPException(401, "Sign in again.")
        return user

    def meeting_or_404(mid: str):
        m = mgr.get(mid)
        if not m:
            raise HTTPException(404, "That meeting doesn't exist or has ended.")
        return m

    # ------------------------------------------------------------------ HTTP
    @app.get("/health")
    async def health():
        s = deps.settings
        return {"ok": True, "meetings": len(mgr.meetings), "transcription": bool(s.asr_key), "spoken_translation": bool(s.openai_key),
                "captions_and_summary": bool(deps.spark_main), "supabase": bool(deps.store), "email": bool(deps.mailer)}

    @app.post("/api/sessions")
    async def create_session(request: Request):
        user = await host_user(request)
        try:
            m = mgr.create(user)
        except ValueError as exc:
            raise HTTPException(409, str(exc))
        except RuntimeError as exc:
            raise HTTPException(503, str(exc))
        return {"meetingId": m.id, "code": m.code, "joinUrl": m.join_url, "limitMs": m.limit_ms}

    @app.post("/api/join")
    async def join(request: Request):
        if not join_limit.allow(request.client.host if request.client else "?"):
            raise HTTPException(429, "Too many tries. Wait a minute.")
        body = await request.json()
        code = re.sub(r"[^A-Za-z0-9]", "", str(body.get("code", ""))).upper()
        email, language = str(body.get("email", "")).strip(), str(body.get("language", ""))
        if not _EMAIL.match(email):
            raise HTTPException(400, "Enter a valid email.")
        if language not in SUPPORTED:
            raise HTTPException(400, "That language isn't supported.")
        m = mgr.by_code(code)
        if not m:
            raise HTTPException(404, "That code didn't match a meeting.")
        if m.phase == "ended":
            raise HTTPException(410, "That meeting has ended.")
        try:
            l = m.join(email, language)
        except ValueError as exc:
            raise HTTPException(409, str(exc))
        return {"meetingId": m.id, "phase": m.phase, "joinToken": l.token}

    @app.post("/api/sessions/{mid}/email")
    async def email(mid: str, request: Request):
        m = meeting_or_404(mid)
        token = request.headers.get("x-join-token")
        try:
            if token:
                l = m.listeners.get(token)
                if not l:
                    raise HTTPException(401, "Join the meeting again.")
                if not l.participant_id:
                    raise HTTPException(409, "We couldn't match you to someone who spoke, so there is no personal report. Use Download report.")
                return await m.email_reports(to_participant=l.participant_id)
            user = await host_user(request)
            if user["id"] != m.owner["id"]:
                raise HTTPException(403, "Only the host can send everyone's reports.")
            return await m.email_reports(to_participant=None)
        except RuntimeError as exc:
            raise HTTPException(503, str(exc))

    from .report_options import install_reports
    install_reports(app, deps, meeting_or_404, host_user)

    # ------------------------------------------------------------------ WebSockets
    async def ws_auth(ws: WebSocket, m):
        """First message: {"type":"auth","token": <Supabase token>} for the host, or {"type":"auth","joinToken": ...} for an attendee."""
        try:
            first = json.loads(await asyncio.wait_for(ws.receive_text(), 10))
        except Exception:
            await ws.close(4401)
            return None
        if first.get("type") != "auth":
            await ws.close(4401)
            return None
        if first.get("joinToken"):
            l = m.listeners.get(first["joinToken"])
            if l:
                return "client", l
        elif first.get("token"):
            user = await deps.authenticate(first["token"])
            if user and user["id"] == m.owner["id"]:
                return "host", user
        await ws.close(4403)
        return None

    @app.websocket("/api/sessions/{mid}/events")
    async def events(ws: WebSocket, mid: str):
        await ws.accept()
        m = mgr.get(mid)
        if not m:
            await ws.close(4404)
            return
        who = await ws_auth(ws, m)
        if not who:
            return
        role = who[0]
        sub = m.subscribe(role)

        async def sender():
            while True:
                e = await sub.queue.get()
                await ws.send_text(json.dumps(e, ensure_ascii=False))
                if sub.dropped:
                    await ws.close(4408)
                    return

        async def receiver():
            while True:
                msg = await ws.receive()
                if msg["type"] == "websocket.disconnect":
                    return
                if role != "host" or not msg.get("text"):
                    continue
                try:
                    cmd = json.loads(msg["text"])
                    if cmd.get("cmd") == "start":
                        await mgr.start(m, bool(cmd.get("consent")))
                    elif cmd.get("cmd") == "end":
                        asyncio.create_task(m.end())                 # takes a while; do not block commands
                    elif cmd.get("cmd") == "rename":
                        m.rename_person(str(cmd.get("id", "")), str(cmd.get("name", "")))
                    elif cmd.get("cmd") == "remove":
                        m.remove_person(str(cmd.get("id", "")))
                except Exception as exc:
                    sub.queue.put_nowait({"type": "error", "message": str(exc)})

        tasks = [asyncio.create_task(sender()), asyncio.create_task(receiver())]
        try:
            await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
        finally:
            for t in tasks:
                t.cancel()
            m.subscribers.discard(sub)
            with contextlib.suppress(Exception):
                await ws.close()

    @app.websocket("/api/sessions/{mid}/audio")
    async def audio(ws: WebSocket, mid: str):
        await ws.accept()
        m = mgr.get(mid)
        if not m:
            await ws.close(4404)
            return
        who = await ws_auth(ws, m)
        if not who or who[0] != "host":
            if who:
                await ws.close(4403)
            return
        try:
            while True:
                msg = await ws.receive()
                if msg["type"] == "websocket.disconnect":
                    return
                data = msg.get("bytes")
                if data and len(data) <= MAX_AUDIO_MESSAGE:
                    m.push_audio(data)
        finally:
            with contextlib.suppress(Exception):
                await ws.close()

    @app.websocket("/api/sessions/{mid}/listen")
    async def listen(ws: WebSocket, mid: str):
        await ws.accept()
        m = mgr.get(mid)
        if not m:
            await ws.close(4404)
            return
        who = await ws_auth(ws, m)
        if not who or who[0] != "client":
            if who:
                await ws.close(4403)
            return
        listener = who[1]
        await m.attach_audio(listener)

        async def sender():
            while True:
                item = await listener.audio.get()
                if isinstance(item, bytes):
                    await ws.send_bytes(item)
                else:
                    await ws.send_text(json.dumps(item))

        async def receiver():
            while True:
                if (await ws.receive())["type"] == "websocket.disconnect":
                    return

        tasks = [asyncio.create_task(sender()), asyncio.create_task(receiver())]
        try:
            await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
        finally:
            for t in tasks:
                t.cancel()
            await m.detach_audio(listener)
            with contextlib.suppress(Exception):
                await ws.close()

    @app.get("/api/config")
    async def public_config():
        key = os.environ.get("SUPABASE_PUBLISHABLE_KEY", "")
        # Only browser-safe keys may reach this unauthenticated endpoint.
        public_key = key.startswith("sb_publishable_")
        if key.startswith("eyJ"):
            import base64
            try:
                payload = key.split(".")[1]
                public_key = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))["role"] == "anon"
            except (ValueError, KeyError, IndexError):
                public_key = False
        if not public_key or not deps.settings.supabase_url:
            raise HTTPException(503, "Public sign-in configuration is missing.")
        return {"engineUrl": deps.settings.app_url, "supabaseUrl": deps.settings.supabase_url,
                "supabasePublishableKey": key}

    static_dir = os.environ.get("WEB_DIST")
    if static_dir and Path(static_dir).is_dir():
        from fastapi.staticfiles import StaticFiles
        app.mount("/", StaticFiles(directory=static_dir, html=True), name="web")
    return app
