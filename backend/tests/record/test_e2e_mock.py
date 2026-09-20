import asyncio
import json
import struct
import wave
from pathlib import Path

import pytest
from websockets.asyncio.client import connect

from record.audio import WavSource
from record.finalize import FinalizeError
from record.mvt import MetaRealtimeClient
from record.server import ControlServer
from record.session import RecordSession, SessionConfig
from record.speakers import Participant
from tests.record.helpers import make_wav
from tests.record.mock_mvt_server import MockMVT, turn

PEOPLE = [Participant("speaker_001", "Ana", "pt"),
          Participant("speaker_002", "Yash", "en"),
          Participant("speaker_003", "Lily", "en")]

MEETING = (turn(1, 1200, 3000, "Hi, I'm Ana.", "A", partials=["hi i'm"])
           + turn(2, 5200, 7000, "Hi, I'm Yash.", "B")
           + turn(3, 9000, 11000, "We should ship the dashboard first.", "A", partials=["we should ship"])
           + turn(4, 12500, 14500, "Agreed. I'll take the audio capture.", "B")
           + [{"type": "speechStart", "turnId": 5, "audioProcessedMs": 16000},
              {"type": "speaker", "label": "A", "audioProcessedMs": 17000},
              {"type": "speaker", "label": "B", "audioProcessedMs": 18800},
              {"type": "speechEnd", "turnId": 5, "audioProcessedMs": 19000},
              {"type": "speechComplete", "turnId": 5, "transcript": "Yes, but who owns the deadline?", "audioProcessedMs": 19000}])


def make_session(tmp_path, url, wav_seconds=20, *, key="test-key", speed=25, **client_kw):
    wav = make_wav(tmp_path / "in.wav", wav_seconds)
    cfg = SessionConfig(session_id="ct_test", participants=PEOPLE, out_dir=tmp_path / "out", api_key=key,
                        keywords=["CommonThread", "Ana"], language_bias=["English", "Portuguese"], url=url)
    client = MetaRealtimeClient(key, url=url, keywords=cfg.keywords, language_bias=cfg.language_bias,
                                backoff_base=0.02, **client_kw)
    return RecordSession(cfg, WavSource(wav, speed=speed), client=client)


def test_full_meeting_enrollment_names_and_valid_final_json(tmp_path: Path):
    async def go():
        mock = MockMVT([MEETING])
        url = await mock.start()
        session = make_session(tmp_path, url)
        session.speakers.start_enrollment(["speaker_001", "speaker_002"])
        await session.run()
        seen_translator_payload = {}

        def translator(payload):
            seen_translator_payload.update(payload)
            return {"translations": [{"utterance_id": u["utterance_id"], "target_language": "pt",
                                      "text": "[pt] " + u["text"], "flags": []} for u in payload["utterances"]]}

        path = await session.finalize(translator)
        await mock.stop()
        return mock, session, path, seen_translator_payload

    mock, session, path, payload = asyncio.run(go())
    hs = mock.handshakes[0]                                           # what we told Meta
    assert hs["mode"] == "DIARIZATION" and hs["audioEncoding"] == "PCM_24KHZ"
    assert hs["authorization"]["accessToken"] == "Bearer test-key"
    assert hs["keywords"] == ["CommonThread", "Ana"] and hs["languageBias"] == ["English", "Portuguese"]

    doc = json.loads(path.read_text(encoding="utf-8"))
    rows = {r["utterance_id"]: r for r in doc["transcript"]}
    assert [r["original_text"] for r in doc["transcript"]][:2] == ["Hi, I'm Ana.", "Hi, I'm Yash."]
    assert rows["utt_003"]["speaker_name"] == "Ana" and rows["utt_003"]["attribution_status"] == "confirmed"
    assert rows["utt_004"]["speaker_name"] == "Yash"
    assert rows["utt_005"]["attribution_status"] == "uncertain"       # two labels inside one turn
    assert any(u["utterance_id"] == "utt_005" for u in doc["meeting_metadata"]["uncertain_segments"])
    assert rows["utt_003"]["language"] == "en"                        # Ana LISTENS in pt; she speaks the primary language
    assert rows["utt_003"]["translations"][0]["target_language"] == "pt"
    assert payload["target_languages"] == ["pt"]
    assert {"CommonThread", "Ana", "Yash"} <= set(payload["glossary"])            # names/terms to keep verbatim
    first = payload["utterances"][0]
    assert first["original_language"] == "en" and first["end_seconds"] > first["start_seconds"]
    assert "speaker_confidence" not in rows["utt_003"]                # the API returns no confidence, so we invent none
    assert doc["session"]["mode"] == "multilingual"

    with wave.open(str(tmp_path / "out" / "recording.wav"), "rb") as w:   # audio saved, full length
        assert abs(w.getnframes() / w.getframerate() - 20.0) < 0.2
    lines = [json.loads(l) for l in (tmp_path / "out" / "events.jsonl").read_text().splitlines()]
    assert {"session.state", "stt.status", "transcript.partial", "transcript.final", "enrollment.state"} <= {e["type"] for e in lines}


def test_translator_failure_does_not_block_the_record(tmp_path: Path):
    async def go():
        mock = MockMVT([MEETING])
        session = make_session(tmp_path, await mock.start())
        await session.run()
        path = await session.finalize(lambda payload: (_ for _ in ()).throw(RuntimeError("1B is down")))
        await mock.stop()
        return path

    doc = json.loads(asyncio.run(go()).read_text(encoding="utf-8"))
    assert doc["transcript"] and all(r["translations"] == [] for r in doc["transcript"])


def test_rotation_before_the_60_minute_cap_keeps_time_monotonic(tmp_path: Path):
    s0 = turn(1, 500, 2000, "First session line.", "A")
    s1 = turn(1, 500, 2000, "Second session line.", "A")
    s2 = turn(1, 500, 2000, "Third session line.", "A")

    async def go():
        mock = MockMVT([s0, s1, s2])
        session = make_session(tmp_path, await mock.start(), wav_seconds=15, max_session_ms=5000)
        await session.run()
        await mock.stop()
        return mock, session

    mock, session = asyncio.run(go())
    assert mock.sessions >= 3
    utts = sorted(session.assembler.utterances, key=lambda u: u.start_ms)
    assert [u.speaker_key for u in utts][:3] == ["s0:A", "s1:A", "s2:A"]      # labels are per session
    starts = [u.start_ms for u in utts]
    assert starts == sorted(starts) and starts[1] >= 5000 and starts[2] >= 10000   # offsets applied


def test_dropped_connection_reconnects_and_records_a_gap(tmp_path: Path):
    s0 = turn(1, 500, 1500, "Before the drop.", "A")
    s1 = turn(1, 500, 1500, "After the drop.", "A")

    async def go():
        mock = MockMVT([s0, s1], close_after_ms=4000, close_code=1011, close_reason="internal error")
        session = make_session(tmp_path, await mock.start(), wav_seconds=12, speed=5)
        await session.run()
        path = await session.finalize()
        await mock.stop()
        return session, path

    session, path = asyncio.run(go())
    texts = [u.text for u in session.assembler.utterances]
    assert "Before the drop." in texts and "After the drop." in texts
    doc = json.loads(path.read_text(encoding="utf-8"))
    assert doc["meeting_metadata"]["capture_gaps"], "the outage must be visible in the record"


def test_bad_key_stops_transcription_but_not_the_recording(tmp_path: Path):
    async def go():
        mock = MockMVT([MEETING], api_key="the-real-key")
        session = make_session(tmp_path, await mock.start(), key="wrong-key", wav_seconds=6)
        await session.run()
        with pytest.raises(FinalizeError, match="No transcript"):
            await session.finalize()
        await mock.stop()
        return session

    session = asyncio.run(go())
    with wave.open(str(tmp_path / "out" / "recording.wav"), "rb") as w:
        assert w.getnframes() / w.getframerate() > 5.5            # audio kept even though STT never worked
    events = [json.loads(l) for l in (tmp_path / "out" / "events.jsonl").read_text().splitlines()]
    down = [e for e in events if e["type"] == "stt.status" and e.get("state") == "down"]
    assert down and "invalid api key" in down[0]["reason"]      # the server's own message is surfaced


def test_control_server_streams_events_takes_commands_and_relays_audio(tmp_path: Path):
    async def go():
        mock = MockMVT([MEETING])
        url = await mock.start()
        session = make_session(tmp_path, url, speed=8)
        server = ControlServer(session)
        await server.start()
        base = f"ws://127.0.0.1:{server.port}"
        got, audio_ts = [], []

        async def watch_events(ws):
            async for raw in ws:
                got.append(json.loads(raw))

        async def watch_audio(ws):
            async for raw in ws:
                audio_ts.append(struct.unpack(">Q", raw[:8])[0])

        async with connect(f"{base}/events") as ev, connect(f"{base}/audio") as au:
            hello = json.loads(await ev.recv())
            t1, t2 = asyncio.create_task(watch_events(ev)), asyncio.create_task(watch_audio(au))
            await ev.send(json.dumps({"cmd": "enroll.start", "participant_ids": ["speaker_001", "speaker_002"], "id": 1}))
            await session.run()
            await ev.send(json.dumps({"cmd": "speaker.correct", "utterance_id": "utt_003",
                                      "participant_id": "speaker_003", "corrected_by": "speaker_003", "id": 2}))
            await ev.send(json.dumps({"cmd": "nonsense", "id": 3}))
            await ev.send(json.dumps({"cmd": "session.finalize", "id": 4}))
            await asyncio.sleep(0.5)
            t1.cancel(); t2.cancel()
        await server.close()
        await mock.stop()
        return hello, got, audio_ts, session

    hello, got, audio_ts, session = asyncio.run(go())
    assert hello["type"] == "hello" and len(hello["participants"]) == 3
    replies = {e["id"]: e for e in got if e["type"] in ("cmd.ok", "cmd.error")}
    assert replies[1]["type"] == "cmd.ok" and replies[2]["type"] == "cmd.ok"
    assert replies[3]["type"] == "cmd.error" and "unknown command" in replies[3]["message"]
    assert replies[4]["type"] == "cmd.ok" and replies[4]["path"].endswith("final_session.json")
    assert any(e["type"] == "transcript.final" and e["speaker_name"] == "Ana" for e in got)
    assert len(audio_ts) > 100 and audio_ts == sorted(audio_ts) and audio_ts[1] - audio_ts[0] == 80   # Contract 1 relay
    doc = json.loads(Path(replies[4]["path"]).read_text(encoding="utf-8"))
    row = next(r for r in doc["transcript"] if r["utterance_id"] == "utt_003")
    assert row["attribution_status"] == "corrected" and row["speaker_name"] == "Lily"
    assert doc["meeting_metadata"]["speaker_corrections"][0]["from_participant_id"] == "speaker_001"


def test_async_callable_object_is_awaited_as_a_translator(tmp_path: Path):
    class Service:                                     # like the Muse Spark service: an object with async __call__
        async def __call__(self, payload):
            await asyncio.sleep(0)
            return {"translations": [{"utterance_id": u["utterance_id"], "target_language": "pt",
                                      "text": "ok", "flags": []} for u in payload["utterances"]]}

    async def go():
        mock = MockMVT([MEETING])
        session = make_session(tmp_path, await mock.start())
        await session.run()
        path = await session.finalize(Service())
        await mock.stop()
        return path

    doc = json.loads(asyncio.run(go()).read_text(encoding="utf-8"))
    assert all(r["translations"] and r["translations"][0]["translated_text"] == "ok" for r in doc["transcript"])
