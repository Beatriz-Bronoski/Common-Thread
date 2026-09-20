import time
from pathlib import Path

from engine.deps import Deps
from engine.manager import Manager
from engine.meeting import LiveMeeting, _level
from engine.naming import detect_language, intro_name, same_person
from engine.settings import Settings
from engine.summary import build_summary
from engine.translation import Listener

OWNER = {"id": "u1", "email": "yash@example.com", "name": "Yash"}


def meeting(tmp_path: Path) -> LiveMeeting:
    async def nobody(token):
        return None
    return LiveMeeting("m" * 32, "K7PX42", OWNER, Deps(settings=Settings(data_dir=tmp_path, asr_key="k"), authenticate=nobody))


def add(m: LiveMeeting, pid: str, name, lang: str):
    m.people[pid] = m._ui_person(pid, name, "P?", lang)


def join(m: LiveMeeting, email: str, lang: str) -> Listener:
    return m.join(email, lang)


def test_two_english_speakers_are_never_matched_to_attendees_by_guesswork(tmp_path):
    m = meeting(tmp_path)
    add(m, "speaker_002", None, "en")
    add(m, "speaker_003", None, "en")
    a, b = join(m, "alice@x.com", "en"), join(m, "bob@x.com", "en")
    assert a.participant_id is None and b.participant_id is None                   # a wrong match would email someone else's report
    assert not m.people["speaker_002"]["listening"]


def test_a_lone_english_speaker_and_a_lone_english_attendee_still_need_a_name_match(tmp_path):
    m = meeting(tmp_path)
    add(m, "speaker_002", None, "en")
    assert join(m, "sam@x.com", "en").participant_id is None
    m.people["speaker_002"]["name"] = "Sam"
    m._relink()
    assert m.listeners and next(iter(m.listeners.values())).participant_id == "speaker_002" and m.emails["speaker_002"] == "sam@x.com"


def test_names_pair_people_correctly_and_never_cross_over(tmp_path):
    m = meeting(tmp_path)
    add(m, "speaker_002", "Alice", "en")
    add(m, "speaker_003", "Bob", "en")
    b, a = join(m, "bob.k@x.com", "en"), join(m, "alice@x.com", "en")             # joined in the opposite order
    assert (a.participant_id, b.participant_id) == ("speaker_002", "speaker_003")
    assert m.emails == {"speaker_001": "yash@example.com", "speaker_002": "alice@x.com", "speaker_003": "bob.k@x.com"}


def test_one_spanish_speaker_and_one_spanish_listener_are_matched_but_two_speakers_are_not(tmp_path):
    m = meeting(tmp_path)
    add(m, "speaker_002", None, "es")
    assert join(m, "carlos@x.com", "es").participant_id == "speaker_002"
    m2 = meeting(tmp_path)
    add(m2, "speaker_002", None, "es")
    add(m2, "speaker_003", None, "es")
    assert join(m2, "carlos@x.com", "es").participant_id is None                    # ambiguous


def test_the_host_is_never_matched_and_a_removed_bubble_releases_its_attendee(tmp_path):
    m = meeting(tmp_path)
    assert join(m, "yash@example.com", "en").participant_id is None
    add(m, "speaker_002", "Carlos", "es")
    l = join(m, "carlos@x.com", "es")
    assert l.participant_id == "speaker_002"
    m.remove_person("speaker_002")
    assert l.participant_id is None and "speaker_002" not in m.emails and "speaker_002" not in m.people
    m.remove_person("speaker_001")                                                   # the host cannot be removed
    assert "speaker_001" in m.people


def test_the_meeting_is_capped_and_snapshots_carry_everything_a_late_joiner_needs(tmp_path):
    m = meeting(tmp_path)
    m.deps.settings.max_listeners = 2
    join(m, "a@x.com", "es")
    join(m, "b@x.com", "es")
    try:
        join(m, "c@x.com", "es")
        assert False, "should be full"
    except ValueError as exc:
        assert "full" in str(exc)
    m.lines.append({"id": "utt_001", "participantId": "speaker_001", "text": "hi", "language": "en", "translations": {}, "tMs": 0})
    snap = m.snapshot()["state"]
    assert snap["code"] == "K7PX42" and snap["lines"][0]["text"] == "hi" and snap["limitMs"] == 30 * 60 * 1000 and snap["primaryLanguage"] == "en"


def test_a_stuck_subscriber_is_cut_loose_instead_of_growing_forever(tmp_path):
    m = meeting(tmp_path)
    sub = m.subscribe("host")
    for i in range(2100):
        m.emit({"type": "audio.level", "level": 0.1})
    assert sub.dropped and sub not in m.subscribers


def test_old_meetings_are_forgotten_and_live_ones_are_not(tmp_path):
    async def nobody(token):
        return None
    mgr = Manager(Deps(settings=Settings(data_dir=tmp_path, asr_key="k"), authenticate=nobody))
    old, live, idle = mgr.create({"id": "a", "email": "a@x.com", "name": "A"}), mgr.create({"id": "b", "email": "b@x.com", "name": "B"}), mgr.create({"id": "c", "email": "c@x.com", "name": "C"})
    old.phase, old.ended_at = "ended", time.time() - 3 * 3600
    live.phase = "live"
    idle.created = time.time() - 7 * 3600
    assert mgr.sweep() == 2 and set(mgr.meetings) == {live.id}
    assert mgr.by_code(old.code) is None


def test_names_and_languages_come_from_what_people_say():
    langs = {"en", "es", "pt", "fr", "de", "it"}
    assert intro_name("Hey, I'm Lily. I can take the captions UI.") == "Lily"
    assert intro_name("Hola, soy Carlos.") == "Carlos" and intro_name("Eu sou a Ana") == "Ana"
    assert intro_name("I'm going to check") is None and intro_name("We should ship it") is None
    assert detect_language("Hola, soy Carlos. Puedo probar la traducción.", langs, "en") == "es"
    assert detect_language("We ship the dashboard first, and the deadline is not decided.", langs, "en") == "en"
    assert detect_language("ok", langs, "en") == "en"
    assert same_person("emily.r@x.com", "Emily") and not same_person("carlos@x.com", "Lily")


def test_the_room_level_is_quiet_for_silence_and_high_for_speech():
    import struct
    quiet, loud = b"\x00\x00" * 1920, struct.pack("<h", 12000) * 1920
    assert _level(quiet) == 0.0 and _level(loud) == 1.0 and 0 < _level(struct.pack("<h", 1500) * 1920) < 1


def test_a_summary_without_intelligence_still_shows_who_spoke_and_says_why_the_rest_is_missing():
    final = {"session": {"session_id": "s", "started_at": "2026-09-20T10:00:00Z", "ended_at": "2026-09-20T10:10:00Z", "primary_language": "en"},
             "participants": [{"participant_id": "speaker_001", "name": "Yash", "preferred_language": "en"}],
             "transcript": [{"utterance_id": "utt_001", "participant_id": "speaker_001", "speaker_name": "Yash", "start_seconds": 0, "end_seconds": 30,
                             "language": "en", "original_text": "Hello team.", "translations": []}]}
    s = build_summary(final, None, "Sync", "Summaries need Muse Spark.")
    assert s["durationMs"] == 600_000 and s["participants"][0]["talkMs"] == 30_000 and s["openQuestions"] == [{"text": "Summaries need Muse Spark."}]
    assert s["decisions"] == [] and s["actions"] == []


def test_six_english_voices_keep_distinct_names_and_live_partials(tmp_path):
    from types import SimpleNamespace
    from record.speakers import SpeakerBook
    m = meeting(tmp_path)
    m.record = SimpleNamespace(speakers=SpeakerBook(m.cfg_people))
    sub = m.subscribe("host")
    sub.queue.get_nowait()  # initial snapshot
    m._on_record_event({"type": "transcript.partial", "text": "My name", "participant_id": None})
    assert sub.queue.get_nowait()["participantId"] == "unknown"
    for i, name in enumerate(["Yash", "Alice", "Bob", "Carlos", "Dina", "Emily"]):
        key = f"s0:{i}"
        text = f"My name is {name}. We should test the meeting together."
        m._new_speaker(key, text, True)
        pid = m.record.speakers.label_map[key]
        m._on_final({"text": text, "participant_id": pid, "speaker_key": key,
                     "utterance_id": f"utt_{i}", "start_ms": i*2000, "end_ms": i*2000+1500})
    assert len(m.people) == 6
    assert len({line["participantId"] for line in m.lines}) == 6
    assert {p["name"] for p in m.people.values()} == {"Yash", "Alice", "Bob", "Carlos", "Dina", "Emily"}
    pid = m.lines[-1]["participantId"]
    m.rename_person(pid, "Emilia")
    assert m.people[pid]["name"] == m.record.speakers.name_of(pid) == "Emilia"


def test_first_unnamed_voice_is_not_assumed_to_be_host(tmp_path):
    from types import SimpleNamespace
    from record.speakers import SpeakerBook
    m = meeting(tmp_path)
    m.record = SimpleNamespace(speakers=SpeakerBook(m.cfg_people))
    m._new_speaker("s0:A", "We should test this meeting together.", True)
    pid = m.record.speakers.label_map["s0:A"]
    m._on_final({"text": "We should test this meeting together.", "participant_id": pid, "speaker_key": "s0:A",
                 "utterance_id": "utt_1", "start_ms": 0, "end_ms": 1000})
    assert m.lines[0]["participantId"] != m.host_pid
    assert intro_name("This is Carlos's idea") is None


def test_hosted_config_never_exposes_server_keys(tmp_path, monkeypatch):
    import asyncio
    import httpx
    from engine.app import create_app
    m = meeting(tmp_path)
    m.deps.settings.supabase_url = "https://example.supabase.co"
    async def go():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=create_app(m.deps)), base_url="http://test") as client:
            monkeypatch.setenv("SUPABASE_PUBLISHABLE_KEY", "sb_secret_wrong")
            assert (await client.get("/api/config")).status_code == 503
            monkeypatch.setenv("SUPABASE_PUBLISHABLE_KEY", "sb_publishable_browser")
            response = await client.get("/api/config")
            assert response.status_code == 200
            assert set(response.json()) == {"engineUrl", "supabaseUrl", "supabasePublishableKey"}
    asyncio.run(go())


def test_multiple_hosts_and_failed_mic_lobbies_do_not_block_new_meetings(tmp_path):
    import asyncio
    from unittest.mock import AsyncMock
    m = meeting(tmp_path)
    mgr = Manager(m.deps)
    rooms = [mgr.create(OWNER) for _ in range(10)]
    other = mgr.create({"id": "other", "name": "Other", "email": "other@x.com"})
    assert len({r.code for r in [*rooms, other]}) == 11
    async def go():
        for room in [*rooms, other]:
            async def start(consent, room=room):
                assert consent
                room.phase = "live"
            room.start = AsyncMock(side_effect=start)
        for room in rooms[:6]:
            await mgr.start(room, True)
        try:
            await mgr.start(rooms[6], True)
            assert False, "live meeting limit must still protect API usage"
        except ValueError as exc:
            assert "6 live meetings" in str(exc)
        await mgr.start(other, True)
        assert other.phase == "live"
        rooms[0].phase = "ended"
        await mgr.start(rooms[6], True)
        assert rooms[6].phase == "live"
        assert all(not r.lines for r in rooms)
    asyncio.run(go())
