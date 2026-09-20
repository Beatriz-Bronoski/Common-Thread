import wave
from pathlib import Path

from record.audio import WavWriter
from record.mvt import SttEvent
from record.speakers import Participant, SpeakerBook

from record.turns import TurnAssembler


def feed(asm, events, si=0, offset=0):
    for kind, data in events:
        asm.on_stt_event(SttEvent(kind, data, si, offset))


def new_asm():
    out = []
    return TurnAssembler(out.append), out


def test_text_comes_from_speechComplete_not_partial_and_times_use_offset():
    asm, out = new_asm()
    feed(asm, [("speechStart", {"turnId": 1, "audioProcessedMs": 1000}),
               ("transcript", {"transcript": "how is the", "final": False, "audioProcessedMs": 1500}),
               ("speaker", {"label": "A", "audioProcessedMs": 2000}),
               ("speechEnd", {"turnId": 1, "audioProcessedMs": 2200}),
               ("speechComplete", {"turnId": 1, "transcript": "How is the weather?", "audioProcessedMs": 2200})],
         offset=60_000)
    u = asm.utterances[0]
    assert u.text == "How is the weather?" and u.speaker_key == "s0:A"
    assert (u.start_ms, u.end_ms) == (61_000, 62_200)
    assert [e["type"] for e in out] == ["transcript.partial", "transcript.partial", "transcript.final"]
    assert out[0]["speaker_key"] is None
    assert out[1]["speaker_key"] == "s0:A" and out[1]["text"] == "how is the"


def test_overlapping_turns_are_keyed_by_turn_id():
    asm, _ = new_asm()
    feed(asm, [("speechStart", {"turnId": 1, "audioProcessedMs": 1000}),
               ("speechStart", {"turnId": 2, "audioProcessedMs": 1500}),
               ("speechComplete", {"turnId": 1, "transcript": "first", "audioProcessedMs": 2500}),
               ("speechComplete", {"turnId": 2, "transcript": "second", "audioProcessedMs": 3000})])
    assert [(u.utterance_id, u.text) for u in asm.utterances] == [("utt_001", "first"), ("utt_002", "second")]


def test_two_labels_in_one_turn_pick_the_longer_and_flag_multi_speaker():
    asm, _ = new_asm()
    feed(asm, [("speechStart", {"turnId": 1, "audioProcessedMs": 0}),
               ("speaker", {"label": "A", "audioProcessedMs": 500}),
               ("speaker", {"label": "B", "audioProcessedMs": 3000}),
               ("speechComplete", {"turnId": 1, "transcript": "hello there", "audioProcessedMs": 3000})])
    u = asm.utterances[0]
    assert u.speaker_key == "s0:B" and u.multi_speaker


def test_turn_without_speechComplete_keeps_last_partial_when_session_closes():
    asm, _ = new_asm()
    feed(asm, [("speechStart", {"turnId": 1, "audioProcessedMs": 0}),
               ("transcript", {"transcript": "cut off mid sen", "final": False, "audioProcessedMs": 900}),
               ("_session_closed", {})])
    u = asm.utterances[0]
    assert u.text == "cut off mid sen" and u.text_source == "partial"


def test_empty_turns_are_dropped_and_no_speaker_event_means_no_key():
    asm, _ = new_asm()
    feed(asm, [("speechStart", {"turnId": 1, "audioProcessedMs": 0}),
               ("speechComplete", {"turnId": 1, "transcript": "  ", "audioProcessedMs": 500}),
               ("speechStart", {"turnId": 2, "audioProcessedMs": 900}),
               ("speechComplete", {"turnId": 2, "transcript": "ok", "audioProcessedMs": 1500})])
    assert len(asm.utterances) == 1 and asm.utterances[0].speaker_key is None


def test_speaker_keys_are_scoped_to_the_realtime_session():
    asm, _ = new_asm()
    for si in (0, 1):
        feed(asm, [("speechStart", {"turnId": 1, "audioProcessedMs": 0}),
                   ("speaker", {"label": "A", "audioProcessedMs": 500}),
                   ("speechComplete", {"turnId": 1, "transcript": f"session {si}", "audioProcessedMs": 900})], si=si)
    assert [u.speaker_key for u in asm.utterances] == ["s0:A", "s1:A"]


def people():
    return [Participant("speaker_001", "Ana", "pt"), Participant("speaker_002", "Yash", "en")]


def test_enrollment_assigns_in_order_and_flags_conflicts():
    events = []
    book = SpeakerBook(people(), notify=events.append)
    book.start_enrollment(["speaker_001", "speaker_002"])
    book.observe_final("s0:A", "Hi I'm Ana")
    assert book.label_map == {"s0:A": "speaker_001"} and book.enrolling == "speaker_002"
    book.observe_final("s0:A", "still Ana talking")            # same voice again while enrolling Yash
    assert book.enrolling == "speaker_002"
    assert any(e["type"] == "enrollment.conflict" for e in events)
    book.observe_final("s0:B", "Hi I'm Yash")
    assert book.label_map["s0:B"] == "speaker_002" and book.enrolling is None


def test_resolution_statuses_and_corrections():
    book = SpeakerBook(people())
    book.assign("s0:A", "speaker_001")
    assert book.resolve("utt_001", "s0:A", False) == ("speaker_001", "confirmed")
    assert book.resolve("utt_002", "s0:C", False) == (None, "unknown")
    assert book.resolve("utt_003", "s0:A", True) == ("speaker_001", "uncertain")
    book.correct("utt_001", "speaker_002", "speaker_002")
    assert book.resolve("utt_001", "s0:A", False) == ("speaker_002", "corrected")
    book.assign("s0:D", "speaker_001")                            # two labels, one person
    assert book.resolve("utt_009", "s0:D", False) == ("speaker_001", "confirmed")


def test_wav_is_playable_even_if_the_process_dies_without_close(tmp_path: Path):
    w = WavWriter(tmp_path / "r.wav")
    for _ in range(100):                                          # 100 x 80 ms = 8 s
        w.write(b"\x01\x00" * 1920)
    # deliberately no close()
    with wave.open(str(tmp_path / "r.wav"), "rb") as f:
        assert f.getframerate() == 24000 and f.getnchannels() == 1
        assert f.getnframes() >= 7 * 24000                       # everything but the last unpatched second
