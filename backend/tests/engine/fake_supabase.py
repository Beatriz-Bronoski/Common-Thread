"""A small stateful stand-in for the parts of Supabase (PostgREST + Auth + Storage) the engine uses."""
from __future__ import annotations

import json
import uuid

import httpx


class FakeSupabase:
    def __init__(self):
        self.sessions: dict[str, dict] = {}
        self.members: dict[str, dict] = {}
        self.reports: dict[str, dict] = {}
        self.deliveries: list[dict] = []
        self.uploads: list[str] = []
        self.requests: list[httpx.Request] = []

    def transport(self):
        return httpx.MockTransport(self._handle)

    def _rows(self, req):
        return json.loads(req.content) if req.content else None

    def _handle(self, req: httpx.Request):
        self.requests.append(req)
        path, m, q = req.url.path, req.method, dict(req.url.params)
        if path.startswith("/storage/v1/object/recordings/"):
            self.uploads.append(path.split("/recordings/", 1)[1])
            return httpx.Response(200, json={"Key": "ok"})
        if path == "/rest/v1/sessions" and m == "POST":
            out = []
            for r in self._rows(req):
                sid = next((k for k, v in self.sessions.items() if v["owner_id"] == r["owner_id"] and v["external_id"] == r["external_id"]), None) or str(uuid.uuid4())
                self.sessions[sid] = {**self.sessions.get(sid, {}), **r, "id": sid}
                out.append({"id": sid})
            return httpx.Response(201, json=out)
        if path == "/rest/v1/sessions" and m == "PATCH":
            self.sessions[q["id"][3:]].update(self._rows(req))
            return httpx.Response(204)
        if path == "/rest/v1/session_members" and m == "POST":
            out = []
            for r in self._rows(req):
                mid = next((k for k, v in self.members.items() if v["session_id"] == r["session_id"] and v["participant_id"] == r["participant_id"]), None) or str(uuid.uuid4())
                self.members[mid] = {**self.members.get(mid, {}), **r, "id": mid}
                out.append({"id": mid, "participant_id": r["participant_id"]})
            return httpx.Response(201, json=out)
        if path == "/rest/v1/session_members" and m == "PATCH":
            self.members[q["id"][3:]].update({"email": self._rows(req)["email"].lower()})
            return httpx.Response(204)
        if path == "/rest/v1/reports" and m == "POST":
            out = []
            for r in self._rows(req):
                rid = str(uuid.uuid4())
                self.reports[rid] = {**r, "id": rid, "updated_at": "2026-09-20T10:00:00Z"}
                out.append({"id": rid, "external_report_id": r["external_report_id"]})
            return httpx.Response(201, json=out)
        if path == "/rest/v1/reports" and m == "GET":
            r = self.reports[q["id"][3:]]
            member, sess = self.members[r["member_id"]], self.sessions[r["session_id"]]
            return httpx.Response(200, json=[{**r, "member": member, "session": {"id": sess["id"], "owner_id": sess["owner_id"], "title": sess["title"],
                                                                                   "host": {"display_name": "Yash", "email": "yash@example.com"}}}])
        if path == "/rest/v1/email_deliveries" and m == "GET":
            return httpx.Response(200, json=[{"id": d["id"]} for d in self.deliveries])
        if path == "/rest/v1/email_deliveries" and m == "POST":
            row = self._rows(req)[0]
            if any(d["idempotency_key"] == row["idempotency_key"] for d in self.deliveries):
                return httpx.Response(409, text="duplicate")
            d = {**row, "id": str(uuid.uuid4()), "status": "queued"}
            self.deliveries.append(d)
            return httpx.Response(201, json=[d])
        if path == "/rest/v1/email_deliveries" and m == "PATCH":
            next(d for d in self.deliveries if d["id"] == q["id"][3:]).update(self._rows(req))
            return httpx.Response(204)
        return httpx.Response(404, text=f"unhandled {m} {path}")
