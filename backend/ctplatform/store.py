"""Backend-side access to Supabase (service role): saves pipeline output, verifies users, logs emails.

The service/secret key bypasses row-level security, so it must live only on the server. Browsers use the
publishable key plus the signed-in user's session, and RLS protects the data. Everything here validates
its input first and never trusts a client-supplied owner id: the caller passes the id it got from verify_user().

Not verified against a live Supabase project (the build environment could not reach one). The PostgREST
conventions used (on_conflict + Prefer: resolution=merge-duplicates, eq./gte. filters, Storage upload with x-upsert)
are the documented ones; the tests check the exact requests.
"""
from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import httpx
from jsonschema import Draft202012Validator

CONTRACTS = Path(__file__).resolve().parent.parent / "contracts"


class StoreError(RuntimeError):
    pass


def _validate(doc: dict, schema_file: str, label: str) -> None:
    schema = json.loads((CONTRACTS / schema_file).read_text(encoding="utf-8"))
    errors = sorted(Draft202012Validator(schema).iter_errors(doc), key=lambda e: list(e.path))
    if errors:
        raise StoreError(f"{label} does not match {schema_file}: " +
                         "; ".join(f"{'/'.join(map(str, e.path))}: {e.message[:100]}" for e in errors[:5]))


class SupabaseStore:
    def __init__(self, url: str, service_key: str, *, transport: httpx.AsyncBaseTransport | None = None,
                 timeout: float = 60.0) -> None:
        if not (url and service_key):
            raise StoreError("Set SUPABASE_URL and the server-side secret/service key.")
        self.url = url.rstrip("/")
        self._key = service_key
        self._http = httpx.AsyncClient(timeout=timeout, transport=transport,
                                       headers={"apikey": service_key, "Authorization": f"Bearer {service_key}"})

    async def aclose(self) -> None:
        await self._http.aclose()

    # ------------------------------------------------------------------ auth
    async def verify_user(self, access_token: str) -> dict | None:
        """Asks Supabase Auth who this token belongs to. Returns {id, email, ...} or None if invalid/expired.
        Use the returned id as the owner; never accept an owner id from the client."""
        if not access_token:
            return None
        r = await self._http.get(f"{self.url}/auth/v1/user", headers={"Authorization": f"Bearer {access_token}"})
        if r.status_code in (401, 403):
            return None
        if r.status_code >= 400:
            raise StoreError(f"Auth check failed ({r.status_code}): {r.text[:200]}")
        user = r.json()
        return user if user.get("id") else None

    # ------------------------------------------------------------------ low-level
    async def _rest(self, method: str, table: str, *, params: dict | None = None, body: Any = None,
                    prefer: str | None = None) -> Any:
        headers = {"Content-Type": "application/json"}
        if prefer:
            headers["Prefer"] = prefer
        r = await self._http.request(method, f"{self.url}/rest/v1/{table}", params=params, headers=headers,
                                     content=json.dumps(body, ensure_ascii=False).encode() if body is not None else None)
        if r.status_code == 409:
            return None                                              # unique violation: caller decides what that means
        if r.status_code >= 400:
            raise StoreError(f"{method} {table} failed ({r.status_code}): {r.text[:300]}")
        return r.json() if r.content else None

    # ------------------------------------------------------------------ saving a finished meeting
    async def save_pipeline_output(self, owner_id: str, final_session: dict, intelligence: dict | None = None, *,
                                   title: str | None = None, member_emails: dict[str, str] | None = None,
                                   consent_at: str | None = None, retain_days: int | None = None) -> dict:
        """Stores Person 1's final session and Person 2's output. Per-person reports go to `reports`
        (private to their recipient); the shared `intelligence` blob has them stripped out."""
        _validate(final_session, "person2_input.schema.json", "final_session")
        if intelligence is not None:
            _validate(intelligence, "person2_output.schema.json", "intelligence")
        known = {p["participant_id"] for p in final_session["participants"]}
        unknown = [pid for pid in (member_emails or {}) if pid not in known]
        if unknown:
            raise StoreError(f"email given for unknown participant {unknown}")
        stray = [r["for_participant_id"] for r in (intelligence or {}).get("reports", []) if r["for_participant_id"] not in known]
        if stray:
            raise StoreError(f"reports addressed to people not in the meeting: {stray}")
        sess = final_session["session"]
        shared = {k: v for k, v in (intelligence or {}).items() if k != "reports"} if intelligence else None
        retain = (datetime.now(timezone.utc) + timedelta(days=retain_days)).isoformat() if retain_days else None
        row = await self._rest("POST", "sessions", params={"on_conflict": "owner_id,external_id"},
                               prefer="return=representation,resolution=merge-duplicates", body=[{
            "owner_id": owner_id, "external_id": sess["session_id"], "title": title or sess["session_id"],
            "status": "ready" if intelligence is not None else "processing",
            "primary_language": sess["primary_language"], "started_at": sess.get("started_at"),
            "ended_at": sess.get("ended_at"), "consent_recorded_at": consent_at,
            "final_session": final_session, "intelligence": shared, "retain_until": retain}])
        session_id = row[0]["id"]

        members = await self._rest("POST", "session_members", params={"on_conflict": "session_id,participant_id"},
                                   prefer="return=representation,resolution=merge-duplicates", body=[
            {"session_id": session_id, "participant_id": p["participant_id"], "name": p["name"],
             "preferred_language": p["preferred_language"], "consented_at": consent_at}
            for p in final_session["participants"]])
        member_ids = {m["participant_id"]: m["id"] for m in members}
        for pid, email in (member_emails or {}).items():
            if pid not in member_ids:
                raise StoreError(f"email given for unknown participant {pid}")
            await self._rest("PATCH", "session_members", params={"id": f"eq.{member_ids[pid]}"},
                             body={"email": email})

        report_ids: dict[str, str] = {}
        reports = (intelligence or {}).get("reports", [])
        if reports:
            missing = [r["for_participant_id"] for r in reports if r["for_participant_id"] not in member_ids]
            if missing:
                raise StoreError(f"reports addressed to people not in the meeting: {missing}")
            saved = await self._rest("POST", "reports", params={"on_conflict": "session_id,external_report_id"},
                                     prefer="return=representation,resolution=merge-duplicates", body=[{
                "session_id": session_id, "member_id": member_ids[r["for_participant_id"]],
                "external_report_id": r["report_id"], "template_name": r["template_name"],
                "output_language": r["output_language"], "content": {"template_id": r["template_id"], "sections": r["sections"]},
                "verification": r["verification"], "stale": r["stale"]} for r in reports])
            report_ids = {x["external_report_id"]: x["id"] for x in saved}
        return {"session_id": session_id, "member_ids": member_ids, "report_ids": report_ids}

    async def upload_recording(self, owner_id: str, session_id: str, wav_path: str | Path) -> str:
        """Private bucket; the first path segment must be the owner's user id (that is what the policy checks)."""
        object_path = f"{owner_id}/{session_id}/recording.wav"
        r = await self._http.post(f"{self.url}/storage/v1/object/recordings/{object_path}",
                                  headers={"Content-Type": "audio/wav", "x-upsert": "true"},
                                  content=Path(wav_path).read_bytes())
        if r.status_code >= 400:
            raise StoreError(f"recording upload failed ({r.status_code}): {r.text[:200]}")
        await self._rest("PATCH", "sessions", params={"id": f"eq.{session_id}"}, body={"recording_path": object_path})
        return object_path

    # ------------------------------------------------------------------ email support
    async def get_report_bundle(self, report_id: str) -> dict:
        rows = await self._rest("GET", "reports", params={
            "id": f"eq.{report_id}",
            "select": "*,member:session_members(*),session:sessions(id,owner_id,title,host:profiles(display_name,email))"})
        if not rows:
            raise StoreError(f"report {report_id} not found")
        r = rows[0]
        session = r.pop("session")
        host = session.pop("host", None) or {}
        return {"report": r, "member": r.pop("member"), "session": session, "host": host}

    async def count_deliveries_since(self, session_id: str, since_iso: str) -> int:
        rows = await self._rest("GET", "email_deliveries", params={
            "session_id": f"eq.{session_id}", "created_at": f"gte.{since_iso}", "select": "id"})
        return len(rows or [])

    async def create_delivery(self, session_id: str, report_id: str, to_email: str, key: str) -> dict | None:
        rows = await self._rest("POST", "email_deliveries", prefer="return=representation", body=[{
            "session_id": session_id, "report_id": report_id, "to_email": to_email, "idempotency_key": key}])
        return rows[0] if rows else None                               # None = this exact send already exists

    async def mark_delivery(self, delivery_id: str, status: str, *, provider_id: str | None = None,
                            error: str | None = None) -> None:
        body: dict = {"status": status, "provider_message_id": provider_id, "error": error}
        if status == "sent":
            body["sent_at"] = datetime.now(timezone.utc).isoformat()
        await self._rest("PATCH", "email_deliveries", params={"id": f"eq.{delivery_id}"}, body=body)
