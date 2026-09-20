import asyncio
import copy
import json
from pathlib import Path

import pytest

from engine.intel import IntelError, IntelPipeline, default_template
from spark.client import SparkClient
from tests.engine.scripted_spark import ScriptedSpark

FINAL = json.loads((Path(__file__).resolve().parents[2] / "contracts" / "example_final_session.json").read_text())


def extract(payload):
    """What a slightly over-eager model might return for the example meeting, including things it must not be allowed to keep."""
    return {
        "project": {"name": None, "problem": None, "solution": None, "target_users": [], "scope": ["one shared device captures the room"],
                    "completed": [], "in_progress": [], "planned": [], "removed": []},
        "facts": [
            {"type": "decision", "text": "One shared device captures the room.", "owner_participant_id": None, "deadline": None, "certainty": "confirmed", "evidence": ["utt_003"]},
            {"type": "open_question", "text": "The deadline has not been decided.", "owner_participant_id": None, "deadline": None, "certainty": "confirmed", "evidence": ["utt_006"]},
            {"type": "proposal", "text": "Build the live translation first.", "owner_participant_id": "speaker_001", "deadline": None, "certainty": "uncertain", "evidence": ["utt_001", "utt_002"]},
            {"type": "decision", "text": "Launch on Friday at 3 PM.", "owner_participant_id": None, "deadline": "Friday", "certainty": "confirmed", "evidence": ["utt_999"]},     # cites nothing real
            {"type": "decision", "text": "Ship the dashboard.", "owner_participant_id": None, "deadline": "Friday", "certainty": "confirmed", "evidence": ["utt_006"]},        # invented deadline
        ],
        "tasks": [
            {"task": "Own the audio capture", "owner_participant_id": "speaker_001", "status": "planned", "certainty": "confirmed", "deadline": None, "evidence": ["utt_003"]},
            {"task": "Build the captions interface", "owner_participant_id": "speaker_003", "status": "planned", "certainty": "confirmed", "deadline": None, "evidence": ["utt_004", "utt_005"]},
            {"task": "Write the demo script", "owner_participant_id": "speaker_002", "status": "planned", "certainty": "confirmed", "deadline": None, "evidence": ["utt_006"]},   # Lily is neither named nor speaking
        ],
        "blockers": [{"description": "Translation delay may be too high for the demo.", "affected_area": "live_translation", "owner_participant_id": None,
                      "status": "open", "certainty": "uncertain", "evidence": ["utt_007"]}],
        "architecture_decisions": [], "technologies": [],
        "knowledge_gaps": [{"topic": "Streaming mic audio over WebSocket", "why_needed": None, "priority": "medium", "evidence": ["utt_008"]}],
    }


def writer(payload):
    facts = payload["facts"]
    ids = lambda pred: [f["fact_id"] for f in facts if pred(f)]            # noqa: E731
    dec = ids(lambda f: f["type"] == "decision")
    act = ids(lambda f: f["type"] == "assignment")
    opn = ids(lambda f: f["type"] == "open_question")
    risk = ids(lambda f: f["type"] == "risk")
    titles = payload["template"]["sections"]
    text = {t: ("x", "supported", i) for t, i in zip(titles, (dec, act, opn, risk))}
    return {"sections": [{"title": t, "content": f"{t}: " + "; ".join(f['text'] for f in facts if f['fact_id'] in ids_), "status": "supported" if ids_ else "not_discussed",
                          "fact_ids": ids_} for t, (_, _, ids_) in text.items()]}


def pipeline(spark: ScriptedSpark) -> IntelPipeline:
    return IntelPipeline(SparkClient("k", transport=spark.transport(), backoff_base=0.0))


def run(p, **kw):
    return asyncio.run(p.run(copy.deepcopy(FINAL), **kw))


def test_the_model_cannot_smuggle_in_evidence_owners_or_deadlines_the_transcript_does_not_support():
    out = run(pipeline(ScriptedSpark(extract=extract, writer=writer)))              # run() also validates against person2_output.schema.json
    facts = {f["text"]: f for f in out["facts"]}
    assert "Launch on Friday at 3 PM." not in facts                                  # cited an utterance that does not exist
    assert facts["Ship the dashboard."]["deadline"] is None                          # "Friday" was never said in utt_006
    tasks = {t["task"]: t for t in out["project_intelligence"]["work_allocation"]["tasks"]}
    assert tasks["Own the audio capture"]["owner"] == "Yash"                          # named in the evidence
    assert tasks["Build the captions interface"]["owner"] == "Carlos"                 # spoken by Carlos
    assert tasks["Write the demo script"]["owner"] is None and tasks["Write the demo script"]["owner_participant_id"] is None
    assert all(t["deadline"] is None for t in tasks.values())
    assert out["project_intelligence"]["blockers"][0]["certainty"] == "uncertain"
    assert set(out["evidence_index"]["task_001"]) == {"utt_003"}
    assert all(f["evidence"] for f in out["facts"])


def test_reports_are_built_per_person_with_evidence_computed_from_facts_and_not_discussed_written_by_us():
    out = run(pipeline(ScriptedSpark(extract=extract, writer=writer)))
    by_person = {r["for_participant_id"]: r for r in out["reports"]}
    assert set(by_person) == {"speaker_001", "speaker_002", "speaker_003"}
    en, pt = by_person["speaker_001"], by_person["speaker_003"]
    assert [s["title"] for s in en["sections"]] == ["Decisions", "Action items", "Open questions", "Needs a check"]
    assert [s["title"] for s in pt["sections"]] == ["Decisões", "Tarefas", "Perguntas em aberto", "Precisa de revisão"]
    decisions = next(s for s in en["sections"] if s["title"] == "Decisions")
    assert decisions["status"] == "supported"
    assert decisions["evidence"] == ["utt_003", "utt_006"]                                   # exactly what the cited facts point at, not what the model claims
    assert en["verification"]["status"] == "passed" and pt["output_language"] == "pt"


def test_a_section_with_no_facts_says_not_discussed_in_the_reports_language():
    def no_open_questions(payload):
        out = writer(payload)
        for s in out["sections"]:
            if s["title"] in ("Open questions", "Perguntas em aberto"):
                s.update(status="supported", content="Deadline is Friday.", fact_ids=[])      # content without a source
        return out
    out = run(pipeline(ScriptedSpark(extract=extract, writer=no_open_questions)))
    pt = next(r for r in out["reports"] if r["output_language"] == "pt")
    sec = next(s for s in pt["sections"] if s["title"] == "Perguntas em aberto")
    assert sec["status"] == "flagged" and sec["evidence"] == []                             # visible, but never presented as supported


def test_an_invented_number_is_caught_and_repaired_once():
    def sloppy_then_fixed(payload):
        out = writer(payload)
        if "repair" not in payload:
            for s in out["sections"]:
                if s["title"] == "Decisions":
                    s["content"] += " It ships at 3 PM."                                    # a number nobody said
        return out
    spark = ScriptedSpark(extract=extract, writer=sloppy_then_fixed)
    out = run(pipeline(spark), recipients=[{"participant_id": "speaker_001", "language": "en", "template_ids": None}])
    r = out["reports"][0]
    assert r["verification"]["repair_passes"] == 1 and r["verification"]["status"] == "passed"
    assert "3 PM" not in json.dumps(r["sections"])
    assert any("repair" in p for p in spark.payloads("report_sections"))


def test_a_problem_that_survives_the_repair_stays_visible_as_flagged():
    def always_wrong(payload):
        out = writer(payload)
        for s in out["sections"]:
            if s["title"] == "Decisions":
                s["content"] += " It ships at 3 PM."
        return out
    out = run(pipeline(ScriptedSpark(extract=extract, writer=always_wrong)), recipients=[{"participant_id": "speaker_001", "language": "en", "template_ids": None}])
    r = out["reports"][0]
    dec = next(s for s in r["sections"] if s["title"] == "Decisions")
    assert dec["status"] == "flagged" and r["verification"]["status"] == "passed_with_flags"
    assert r["verification"]["issues"][0]["problem"] == "invented_detail"


def test_the_independent_reviewer_can_flag_things_the_rules_cannot():
    calls = {"n": 0}
    def reviewer(payload):
        calls["n"] += 1
        return {"issues": [{"section_title": "Action items", "problem": "inconsistent_with_facts", "note": "Owner differs from the fact."}]} if calls["n"] == 1 else {"issues": []}
    out = run(pipeline(ScriptedSpark(extract=extract, writer=writer, verifier=reviewer)), recipients=[{"participant_id": "speaker_001", "language": "en", "template_ids": None}])
    assert out["reports"][0]["verification"]["repair_passes"] == 1 and out["reports"][0]["verification"]["status"] == "passed"


def test_if_the_reviewer_is_down_the_report_says_it_was_not_verified():
    out = run(pipeline(ScriptedSpark(extract=extract, writer=writer, down={"report_verification"})),
              recipients=[{"participant_id": "speaker_001", "language": "en", "template_ids": None}])
    assert out["reports"][0]["verification"]["status"] == "not_run"
    assert out["generation_metadata"]["status"] == "partial" and out["generation_metadata"]["stages"]["verifier"] == "failed"


def test_if_the_writer_is_down_the_project_state_still_comes_back():
    out = run(pipeline(ScriptedSpark(extract=extract, writer=writer, down={"report_sections"})))
    assert out["reports"] == [] and out["project_intelligence"]["work_allocation"]["tasks"]
    assert out["generation_metadata"]["stages"]["template_writer"] == "failed"


def test_if_facts_cannot_be_extracted_the_pipeline_says_so():
    with pytest.raises(IntelError, match="extract"):
        run(pipeline(ScriptedSpark(extract=extract, writer=writer, down={"meeting_facts"})))


def test_one_writer_run_per_template_and_language_then_cloned_per_person():
    spark = ScriptedSpark(extract=extract, writer=writer)
    out = run(pipeline(spark), recipients=[{"participant_id": "speaker_001", "language": "en", "template_ids": None},
                                           {"participant_id": "speaker_002", "language": "en", "template_ids": None},
                                           {"participant_id": "speaker_003", "language": "pt", "template_ids": None}])
    assert len(spark.payloads("report_sections")) == 2 and len(out["reports"]) == 3            # en once, pt once
    assert [r["report_id"] for r in out["reports"]] == ["report_001", "report_002", "report_003"]


def test_a_teammates_own_template_decides_the_sections():
    tpl = {"template_id": "tpl_pitch", "template_name": "Pitch outline", "output_language": "en", "style": "Punchy",
           "sections": ["Problem", "Solution", "Audience", "Demo"]}
    spark = ScriptedSpark(extract=extract, writer=writer)
    out = run(pipeline(spark), templates=[tpl], recipients=[{"participant_id": "speaker_002", "language": "en", "template_ids": ["tpl_pitch"]}])
    r = out["reports"][0]
    assert r["template_name"] == "Pitch outline" and [s["title"] for s in r["sections"]] == ["Problem", "Solution", "Audience", "Demo"]
    assert spark.payloads("report_sections")[0]["template"]["style"] == "Punchy"
