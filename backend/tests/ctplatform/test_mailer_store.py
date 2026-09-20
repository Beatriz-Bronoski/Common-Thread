import asyncio
import base64
import copy
import json
from datetime import datetime, timezone
from pathlib import Path

import httpx
import pytest

from ctplatform.mailer import (MailConfig, MailerError, ResendMailer, deliver_report, idempotency_key,
                               render_report_email)
from ctplatform.store import StoreError, SupabaseStore

CONTRACTS = Path(__file__).resolve().parents[2] / "contracts"
FINAL = json.loads((CONTRACTS / "example_final_session.json").read_text())
INTEL = json.loads((CONTRACTS / "example_project_intelligence.json").read_text())
OWNER, MEMBER_USER, STRANGER = "user-owner", "user-member", "user-stranger"


def run(coro):
    return asyncio.run(coro)


# ------------------------------------------------------------------ Resend fake
class FakeResend:
    def __init__(self, statuses=()):
        self.requests, self.statuses = [], list(statuses)

    def transport(self):
        return httpx.MockTransport(self._handle)

    def _handle(self, req: httpx.Request):
        self.requests.append(req)
        if self.statuses:
            code = self.statuses.pop(0)
            if code == 403:
                return httpx.Response(403, json={"statusCode": 403, "message": "You can only send to your own email"})
            return httpx.Response(code, headers={"retry-after": "0"}, text=f"status {code}")
        return httpx.Response(200, json={"id": "msg_123"})


def mailer(fake, **cfg):
    cfg = {"api_key": "re_test", "from_address": "CommonThread <reports@ourdomain.dev>", **cfg}
    return ResendMailer(MailConfig(**cfg), transport=fake.transport(), backoff_base=0.0)


# ------------------------------------------------------------------ store fake (in memory)
class FakeStore:
    def __init__(self, updated_at="2026-09-20T10:00:00Z", email="Lily@Example.com", user_id=MEMBER_USER):
        self.deliveries, self.recent = [], 0
        self.bundle = {
            "report": {"id": "r1", "template_name": "Product Brief", "output_language": "en", "updated_at": updated_at,
                       "verification": {"status": "passed"},
                       "content": {"sections": [{"title": "Next steps", "content": "Yash owns audio capture.", "status": "supported"}]}},
            "member": {"id": "m1", "name": "Lily", "email": email, "user_id": user_id},
            "session": {"id": "s1", "owner_id": OWNER, "title": "HackMIT sync"},
            "host": {"display_name": "Yash", "email": "yash@example.com"}}

    async def get_report_bundle(self, report_id):
        return copy.deepcopy(self.bundle)

    async def count_deliveries_since(self, session_id, since):
        return self.recent + len(self.deliveries)

    async def create_delivery(self, session_id, report_id, to, key):
        if any(d["key"] == key for d in self.deliveries):
            return None
        d = {"id": f"d{len(self.deliveries) + 1}", "key": key, "to": to, "status": "queued"}
        self.deliveries.append(d)
        return d

    async def mark_delivery(self, did, status, provider_id=None, error=None):
        d = next(x for x in self.deliveries if x["id"] == did)
        d.update(status=status, provider_id=provider_id, error=error)


# ================================================================== rendering
def test_email_content_from_transcripts_is_escaped_and_subject_is_one_line():
    subject, html, text, md = render_report_email(
        session_title="Sync\r\nBcc: evil@x.com", host_name="<b>Yash</b>", member_name="Lily", template_name="Brief",
        language="en", verification_status="passed_with_flags", open_url="https://app.test/s/1?a=1&b=2",
        sections=[{"title": "Risks", "content": "<script>alert(1)</script> & more", "status": "flagged"},
                  {"title": "Deadline", "content": "Not discussed.", "status": "not_discussed"}])
    assert "\n" not in subject and "\r" not in subject
    assert "<script>" not in html and "&lt;script&gt;" in html and "&lt;b&gt;Yash&lt;/b&gt;" in html
    assert "Needs your check" in html and "Needs your check" in text
    assert "a=1&amp;b=2" in html                                       # URLs are attribute-escaped too
    assert "Some items need your review" in text
    assert "## Risks" in md


def test_email_is_rendered_in_the_reports_language():
    subject, html, text, _ = render_report_email(
        session_title="Reunião", host_name="Yash", member_name="Carlos", template_name="Atualização", language="pt",
        verification_status="passed", open_url=None, sections=[{"title": "Prazos", "content": "Não discutido.", "status": "not_discussed"}])
    assert subject.startswith("Seu relatório") and "Olá, Carlos," in text and 'lang="pt"' in html


# ================================================================== sending
def test_send_shape_headers_and_attachment_round_trip():
    fake = FakeResend()
    m = mailer(fake)
    msg_id = run(m.send(to="lily@example.com", subject="S", html="<p>h</p>", text="t", idempotency_key="k1",
                        attachments=[{"filename": "a.md", "content": base64.b64encode(b"# hi").decode()}]))
    req = fake.requests[0]
    assert msg_id == "msg_123" and str(req.url) == "https://api.resend.com/emails"
    assert req.headers["authorization"] == "Bearer re_test" and req.headers["idempotency-key"] == "k1"
    body = json.loads(req.content)
    assert body["from"] == "CommonThread <reports@ourdomain.dev>" and body["to"] == ["lily@example.com"]
    assert base64.b64decode(body["attachments"][0]["content"]) == b"# hi"


def test_sandbox_sender_refuses_teammates_before_calling_resend():
    fake = FakeResend()
    m = mailer(fake, from_address="CommonThread <onboarding@resend.dev>", sandbox_recipients={"me@gmail.com"})
    with pytest.raises(MailerError, match="Verify a domain"):
        run(m.send(to="teammate@example.com", subject="S", html="h", text="t", idempotency_key="k"))
    assert fake.requests == []                                         # never reached the network
    run(m.send(to="ME@gmail.com", subject="S", html="h", text="t", idempotency_key="k"))         # your own address is fine
    run(m.send(to="delivered@resend.dev", subject="S", html="h", text="t", idempotency_key="k2"))  # Resend's test inbox
    assert len(fake.requests) == 2


def test_rate_limit_and_server_errors_are_retried_and_client_errors_are_not():
    fake = FakeResend(statuses=[429, 503])
    assert run(mailer(fake).send(to="a@b.co", subject="S", html="h", text="t", idempotency_key="k")) == "msg_123"
    assert len(fake.requests) == 3
    fake = FakeResend(statuses=[403])
    with pytest.raises(MailerError, match="403"):
        run(mailer(fake).send(to="a@b.co", subject="S", html="h", text="t", idempotency_key="k"))
    assert len(fake.requests) == 1


# ================================================================== delivering a report
def deliver(store, fake, who=OWNER, **kw):
    return run(deliver_report(store, mailer(fake), "r1", requested_by=who, app_url="https://app.test", **kw))


def test_owner_and_the_recipient_may_send_but_strangers_may_not():
    store, fake = FakeStore(), FakeResend()
    assert deliver(store, fake, OWNER)["status"] == "sent"
    store2, fake2 = FakeStore(), FakeResend()
    assert deliver(store2, fake2, MEMBER_USER)["status"] == "sent"
    store3, fake3 = FakeStore(), FakeResend()
    with pytest.raises(PermissionError):
        deliver(store3, fake3, STRANGER)
    assert fake3.requests == [] and store3.deliveries == []


def test_delivery_is_logged_with_the_provider_id_and_sent_to_the_normalized_address():
    store, fake = FakeStore(), FakeResend()
    out = deliver(store, fake)
    assert out == {"status": "sent", "to": "lily@example.com", "message_id": "msg_123"}
    assert store.deliveries[0]["status"] == "sent" and store.deliveries[0]["provider_id"] == "msg_123"
    body = json.loads(fake.requests[0].content)
    assert body["to"] == ["lily@example.com"] and "Yash owns audio capture." in body["text"]
    assert "https://app.test/sessions/s1/reports/r1" in body["text"]


def test_double_click_sends_once_but_an_edited_report_can_be_sent_again():
    store, fake = FakeStore(), FakeResend()
    assert deliver(store, fake)["status"] == "sent"
    assert deliver(store, fake)["status"] == "duplicate" and len(fake.requests) == 1
    store.bundle["report"]["updated_at"] = "2026-09-20T11:30:00Z"       # the recipient edited the report
    assert deliver(store, fake)["status"] == "sent" and len(fake.requests) == 2
    assert deliver(store, fake, nonce="manual-resend")["status"] == "sent"   # explicit resend
    assert idempotency_key("r1", "t", "A@x.com") == idempotency_key("r1", "t", "a@x.com")


def test_hourly_cap_missing_email_and_provider_failure_are_handled():
    store, fake = FakeStore(), FakeResend()
    store.recent = 20
    with pytest.raises(MailerError, match="Too many"):
        deliver(store, fake)
    assert fake.requests == []
    with pytest.raises(MailerError, match="no email"):
        deliver(FakeStore(email=""), FakeResend())
    store, fake = FakeStore(), FakeResend(statuses=[403])
    with pytest.raises(MailerError):
        deliver(store, fake)
    assert store.deliveries[0]["status"] == "failed" and "403" in store.deliveries[0]["error"]   # visible to the host


# ================================================================== Supabase store
class FakePostgREST:
    def __init__(self):
        self.calls: list[httpx.Request] = []

    def transport(self):
        return httpx.MockTransport(self._handle)

    def _handle(self, req: httpx.Request):
        self.calls.append(req)
        path = req.url.path
        body = json.loads(req.content) if req.content and req.headers.get("content-type", "").startswith("application/json") else None
        if path == "/rest/v1/sessions" and req.method == "POST":
            return httpx.Response(201, json=[{"id": "sess-uuid"}])
        if path == "/rest/v1/session_members" and req.method == "POST":
            return httpx.Response(201, json=[{"id": f"m-{r['participant_id']}", "participant_id": r["participant_id"]} for r in body])
        if path == "/rest/v1/reports" and req.method == "POST":
            return httpx.Response(201, json=[{"id": f"rep-{r['external_report_id']}", "external_report_id": r["external_report_id"]} for r in body])
        if path == "/auth/v1/user":
            ok = req.headers["authorization"] == "Bearer good-token"
            return httpx.Response(200, json={"id": "user-1", "email": "a@x.com"}) if ok else httpx.Response(401, json={})
        if path.startswith("/storage/v1/object/recordings/"):
            return httpx.Response(200, json={"Key": "ok"})
        if path == "/rest/v1/reports" and req.method == "GET":
            return httpx.Response(200, json=[{"id": "r1", "updated_at": "t", "content": {}, "member": {"id": "m1", "name": "L"},
                                              "session": {"id": "s1", "owner_id": "o", "title": "T",
                                                          "host": {"display_name": "Yash"}}}])
        return httpx.Response(204)


def store_with(fake):
    return SupabaseStore("https://proj.supabase.co/", "sb_secret_test", transport=fake.transport())


def calls(fake, method, path):
    return [c for c in fake.calls if c.method == method and c.url.path == path]


def test_saving_a_meeting_strips_private_reports_from_the_shared_blob_and_maps_reports_to_members():
    fake = FakePostgREST()
    out = run(store_with(fake).save_pipeline_output(
        "user-1", FINAL, INTEL, title="HackMIT sync", member_emails={"speaker_003": "Carlos@Example.com"},
        consent_at="2026-09-20T09:59:00Z", retain_days=30))
    assert out["session_id"] == "sess-uuid" and out["report_ids"] == {"report_001": "rep-report_001", "report_002": "rep-report_002"}

    s = calls(fake, "POST", "/rest/v1/sessions")[0]
    assert s.url.params["on_conflict"] == "owner_id,external_id" and "merge-duplicates" in s.headers["prefer"]
    assert s.headers["apikey"] == "sb_secret_test" and s.headers["authorization"] == "Bearer sb_secret_test"
    row = json.loads(s.content)[0]
    assert row["owner_id"] == "user-1" and row["status"] == "ready" and row["retain_until"]
    assert "reports" not in row["intelligence"] and "facts" in row["intelligence"]     # per-person reports are not in the shared blob

    rep = json.loads(calls(fake, "POST", "/rest/v1/reports")[0].content)
    assert {r["external_report_id"]: r["member_id"] for r in rep} == {"report_001": "m-speaker_001", "report_002": "m-speaker_003"}
    assert rep[1]["output_language"] == "pt" and rep[1]["verification"]["status"] == "passed_with_flags"
    patch = calls(fake, "PATCH", "/rest/v1/session_members")[0]
    assert patch.url.params["id"] == "eq.m-speaker_003" and json.loads(patch.content) == {"email": "Carlos@Example.com"}
    assert len(calls(fake, "PATCH", "/rest/v1/session_members")) == 1                   # emails only where provided


def test_bad_input_is_rejected_before_anything_is_written():
    bad = copy.deepcopy(FINAL)
    bad["transcript"][0]["utterance_id"] = "u_1"
    stray = copy.deepcopy(INTEL)
    stray["reports"][0]["for_participant_id"] = "speaker_009"
    for args, kwargs, match in (((bad,), {}, "final_session"),
                                ((FINAL, INTEL), {"member_emails": {"speaker_999": "x@x.com"}}, "unknown participant"),
                                ((FINAL, stray), {}, "not in the meeting")):
        fake = FakePostgREST()
        with pytest.raises(StoreError, match=match):
            run(store_with(fake).save_pipeline_output("u", *args, **kwargs))
        assert fake.calls == []                                          # nothing was written, not even the session row


def test_verify_user_uses_the_users_token_and_returns_none_for_invalid_tokens():
    fake = FakePostgREST()
    st = store_with(fake)
    assert run(st.verify_user("good-token"))["id"] == "user-1"
    assert run(st.verify_user("expired")) is None and run(st.verify_user("")) is None
    req = calls(fake, "GET", "/auth/v1/user")[0]
    assert req.headers["authorization"] == "Bearer good-token"          # not the service key: Auth checks the USER's token
    assert req.headers["apikey"] == "sb_secret_test"


def test_recording_goes_to_the_owners_own_folder_in_the_private_bucket(tmp_path):
    fake = FakePostgREST()
    wav = tmp_path / "r.wav"
    wav.write_bytes(b"RIFFxxxx")
    path = run(store_with(fake).upload_recording("user-1", "sess-uuid", wav))
    assert path == "user-1/sess-uuid/recording.wav"
    up = calls(fake, "POST", "/storage/v1/object/recordings/user-1/sess-uuid/recording.wav")[0]
    assert up.headers["x-upsert"] == "true"
    assert json.loads(calls(fake, "PATCH", "/rest/v1/sessions")[0].content) == {"recording_path": path}


def test_report_bundle_is_flattened_for_the_mailer():
    b = run(store_with(FakePostgREST()).get_report_bundle("r1"))
    assert b["member"]["name"] == "L" and b["session"]["title"] == "T" and b["host"]["display_name"] == "Yash"
    assert "member" not in b["report"] and "session" not in b["report"]
