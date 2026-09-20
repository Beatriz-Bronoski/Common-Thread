import json

import psycopg2
import pytest
from psycopg2 import errors

DENIED = errors.InsufficientPrivilege        # RLS violations and missing grants both raise 42501


def new_session(db, owner, title="Demo", ext="ct_session_002"):
    with db.as_user(owner) as s:
        sid = s.rows("insert into public.sessions (owner_id, title, external_id, final_session) "
                     "values (%s, %s, %s, '{\"secret\": \"transcript\"}') returning id", (owner, title, ext))[0][0]
        s.conn.commit()
    return str(sid)


def add_member(db, owner, sid, pid, name, email):
    with db.as_user(owner) as s:
        mid = s.rows("insert into public.session_members (session_id, participant_id, name, email) "
                     "values (%s, %s, %s, %s) returning id", (sid, pid, name, email))[0][0]
        s.conn.commit()
    return str(mid)


def add_report(db, sid, mid, rid, text="hello"):        # reports are written by the backend (service role)
    with db.as_user(None, role="service_role") as s:
        s.run("insert into public.reports (session_id, member_id, external_report_id, template_name, content, verification) "
              "values (%s, %s, %s, 'Product Brief', %s::jsonb, '{\"status\":\"passed\"}')",
              (sid, mid, rid, json.dumps({"sections": [{"title": "Next steps", "content": text}]})))
        s.conn.commit()


def test_google_signup_creates_a_profile_with_verified_email(db):
    uid = db.signup("Ada@Example.com", "Ada Lovelace")
    row = db.admin("select email, email_verified, display_name, avatar_url from public.profiles where id = %s", (uid,), fetch=True)[0]
    assert row == ("ada@example.com", True, "Ada Lovelace", "https://img/Ada Lovelace")


def test_owners_only_see_their_own_sessions_and_cannot_create_for_others(db):
    a, b, c = (db.signup(f"{n}@x.com", n) for n in "abc")
    new_session(db, a)
    with db.as_user(a) as s: assert s.count("public.sessions") == 1
    with db.as_user(b) as s: assert s.count("public.sessions") == 0
    with db.as_user(c) as s:
        with pytest.raises(DENIED):
            s.run("insert into public.sessions (owner_id, title) values (%s, 'planted')", (a,))


def test_member_added_before_signing_up_gets_access_once_they_sign_in(db):
    a = db.signup("host@x.com", "Host")
    sid = new_session(db, a)
    add_member(db, a, sid, "speaker_001", "Host", "host@x.com")
    mid = add_member(db, a, sid, "speaker_002", "Bea", "  Bea@X.com ")          # B does not exist yet
    add_member(db, a, sid, "speaker_003", "Cy", "cy@x.com")
    assert db.admin("select user_id, email from public.session_members where id = %s", (mid,), fetch=True)[0] == (None, "bea@x.com")

    b = db.signup("bea@x.com", "Bea")                                            # signs in with Google later
    assert db.admin("select user_id from public.session_members where id = %s", (mid,), fetch=True)[0][0] is not None

    with db.as_user(b) as s:
        assert s.count("public.sessions") == 1
        assert s.rows("select final_session from public.sessions")[0][0] == {"secret": "transcript"}
        assert s.count("public.session_members") == 1                            # only her own row, no teammates' emails
        assert s.run("update public.sessions set title = 'hijack'").rowcount == 0   # read-only for members
        assert s.run("delete from public.sessions").rowcount == 0
        with pytest.raises(DENIED):
            s.run("insert into public.session_members (session_id, participant_id, name, email) values (%s, 'speaker_009', 'X', 'x@x.com')", (sid,))


def test_existing_user_added_as_member_is_linked_immediately(db):
    a, b = db.signup("a@x.com", "A"), db.signup("b@x.com", "B")
    sid = new_session(db, a)
    add_member(db, a, sid, "speaker_002", "B", "B@x.com")
    with db.as_user(b) as s:
        assert s.count("public.sessions") == 1


def test_unverified_email_never_grants_access_until_it_is_confirmed(db):
    a = db.signup("a@x.com", "A")
    sid = new_session(db, a)
    add_member(db, a, sid, "speaker_002", "Victim", "victim@x.com")
    attacker = db.signup("victim@x.com", "Attacker", verified=False)             # signs up with someone else's address
    with db.as_user(attacker) as s:
        assert s.count("public.sessions") == 0
        assert s.count("public.session_members") == 0
    db.admin("update auth.users set email_confirmed_at = now() where id = %s", (attacker,))   # they prove ownership later
    with db.as_user(attacker) as s:
        assert s.count("public.sessions") == 1


def test_clients_cannot_edit_their_own_email_or_verified_flag(db):
    d = db.signup("d@x.com", "D", verified=False)
    with db.as_user(d) as s:
        assert s.run("update public.profiles set display_name = 'New name'").rowcount == 1
        s.conn.rollback()
    for sql in ("update public.profiles set email_verified = true", "update public.profiles set email = 'victim@x.com'"):
        with db.as_user(d) as s:
            with pytest.raises(DENIED):
                s.run(sql)


def test_reports_are_visible_only_to_the_owner_and_the_person_they_are_for(db):
    a, b, e, c = (db.signup(f"{n}@x.com", n) for n in "abec")
    sid = new_session(db, a)
    ma = add_member(db, a, sid, "speaker_001", "A", "a@x.com")
    mb = add_member(db, a, sid, "speaker_002", "B", "b@x.com")
    me = add_member(db, a, sid, "speaker_003", "E", "e@x.com")
    for mid, rid in ((ma, "report_001"), (mb, "report_002"), (me, "report_003")):
        add_report(db, sid, mid, rid)
    with db.as_user(a) as s: assert s.count("public.reports") == 3
    with db.as_user(b) as s:
        assert [r[0] for r in s.rows("select external_report_id from public.reports")] == ["report_002"]
        assert s.run("update public.reports set content = '{\"edited\": true}' where external_report_id = 'report_002'").rowcount == 1
        assert s.run("update public.reports set content = '{}' where external_report_id = 'report_003'").rowcount == 0   # not hers
        with pytest.raises(DENIED):
            s.run("update public.reports set verification = '{\"status\":\"passed\"}'")      # cannot rewrite the verifier's result
    with db.as_user(c) as s: assert s.count("public.reports") == 0


def test_email_log_is_readable_by_the_owner_and_writable_by_nobody_but_the_backend(db):
    a, b = db.signup("a@x.com", "A"), db.signup("b@x.com", "B")
    sid = new_session(db, a)
    with db.as_user(None, role="service_role") as s:
        s.run("insert into public.email_deliveries (session_id, to_email, idempotency_key) values (%s, 'a@x.com', 'k1')", (sid,))
        s.conn.commit()
    with db.as_user(a) as s:
        assert s.count("public.email_deliveries") == 1
        with pytest.raises(DENIED):
            s.run("insert into public.email_deliveries (session_id, to_email, idempotency_key) values (%s, 'x@x.com', 'k2')", (sid,))
    with db.as_user(b) as s: assert s.count("public.email_deliveries") == 0


def test_anonymous_visitors_get_nothing(db):
    for table in ("sessions", "profiles", "reports", "session_members", "email_deliveries", "templates"):
        with db.as_user(None, role="anon") as s:          # fresh session each time: a rollback also undoes SET ROLE
            with pytest.raises(DENIED):
                s.run(f"select * from public.{table}")


def test_recordings_bucket_is_limited_to_the_owners_own_folder(db):
    a, b = db.signup("a@x.com", "A"), db.signup("b@x.com", "B")
    with db.as_user(a) as s:
        s.run("insert into storage.objects (bucket_id, name) values ('recordings', %s)", (f"{a}/sess1/recording.wav",))
        with pytest.raises(DENIED):
            s.run("insert into storage.objects (bucket_id, name) values ('recordings', %s)", (f"{b}/sess1/recording.wav",))
        s.conn.rollback()
    db.admin("insert into storage.objects (bucket_id, name) values ('recordings', %s)", (f"{a}/sess2/recording.wav",))
    with db.as_user(a) as s: assert s.count("storage.objects") == 1
    with db.as_user(b) as s: assert s.count("storage.objects") == 0
    assert db.admin("select public from storage.buckets where id = 'recordings'", fetch=True)[0][0] is False


def test_templates_are_private(db):
    a, b = db.signup("a@x.com", "A"), db.signup("b@x.com", "B")
    with db.as_user(a) as s:
        s.run("insert into public.templates (owner_id, name, definition) values (%s, 'Brief', '{\"sections\": [\"Problem\"]}')", (a,))
        s.conn.commit()
    with db.as_user(b) as s:
        assert s.count("public.templates") == 0
        with pytest.raises(DENIED):
            s.run("insert into public.templates (owner_id, name, definition) values (%s, 'planted', '{}')", (a,))


def test_deleting_a_user_removes_everything_they_own(db):
    a = db.signup("a@x.com", "A")
    sid = new_session(db, a)
    mid = add_member(db, a, sid, "speaker_001", "A", "a@x.com")
    add_report(db, sid, mid, "report_001")
    db.admin("delete from auth.users where id = %s", (a,))
    for table in ("profiles", "sessions", "session_members", "reports"):
        assert db.admin(f"select count(*) from public.{table}", fetch=True)[0][0] == 0


def test_retention_purge_is_backend_only_and_removes_only_expired_sessions(db):
    a = db.signup("a@x.com", "A")
    with db.as_user(a) as s:
        s.run("insert into public.sessions (owner_id, external_id, retain_until) values (%s, 'old', now() - interval '1 day')", (a,))
        s.run("insert into public.sessions (owner_id, external_id, retain_until) values (%s, 'new', now() + interval '30 days')", (a,))
        s.run("insert into public.sessions (owner_id, external_id) values (%s, 'forever')", (a,))
        s.conn.commit()
    with db.as_user(a) as s:
        with pytest.raises(DENIED):
            s.run("select public.purge_expired_sessions()")
    with db.as_user(None, role="service_role") as s:
        assert s.rows("select public.purge_expired_sessions()")[0][0] == 1
        s.conn.commit()
    assert sorted(r[0] for r in db.admin("select external_id from public.sessions", fetch=True)) == ["forever", "new"]
