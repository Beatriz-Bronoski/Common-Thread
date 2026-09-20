"""Plugs the real Muse Spark service into Person 1A's RecordSession.finalize."""
import asyncio
import json

from record.session import RecordSession, SessionConfig
from record.speakers import Participant
from record.turns import Utterance
from spark.client import SparkClient
from spark.service import FinalizeService
from tests.spark.fake_spark import FakeSpark


def test_service_is_a_drop_in_translator_for_1a(tmp_path):
    people = [Participant("speaker_001", "Ana", "pt"), Participant("speaker_002", "Yash", "en")]
    cfg = SessionConfig(session_id="ct_int", participants=people, out_dir=tmp_path, keywords=["CommonThread"])
    sess = RecordSession(cfg, source=None, client=object())
    sess.assembler.utterances += [
        Utterance("utt_001", 0, 1000, 5000, "CommonThread demo is at 3 PM on Friday.", "s0:A", False, "complete"),
        Utterance("utt_002", 0, 6000, 9000, "Okay, I will take the captions UI.", "s0:B", False, "complete")]
    sess.speakers.assign("s0:A", "speaker_002")
    sess.speakers.assign("s0:B", "speaker_001")

    fake = FakeSpark(mutate=lambda uid, t: t.replace("3 PM", "5 PM"))        # the "model" changes a number
    service = FinalizeService(SparkClient("k", transport=fake.transport(), backoff_base=0.0))

    path = asyncio.run(sess.finalize(service))
    doc = json.loads(path.read_text(encoding="utf-8"))
    first = doc["transcript"][0]["translations"][0]
    assert first["target_language"] == "pt" and first["translated_text"].startswith("[pt] CommonThread")
    assert any(f["type"] == "number" for f in first["flags"])
    sent = json.loads(fake.requests[0]["messages"][1]["content"])
    assert "CommonThread" in sent["glossary"] and "Ana" in sent["glossary"]
    assert sent["translate"][0]["language"] == "en"
