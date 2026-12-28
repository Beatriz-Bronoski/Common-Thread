"""Builds the finalized session JSON that goes to Person 2 and validates it against
contracts/person2_input.schema.json before anything is written."""
from __future__ import annotations

import json
from pathlib import Path

from jsonschema import Draft202012Validator

from .speakers import Participant, SpeakerBook
from .turns import Utterance

DEFAULT_SCHEMA = Path(__file__).resolve().parent.parent / "contracts" / "person2_input.schema.json"


class FinalizeError(RuntimeError):
    """Report a problem preparing or validating the final session."""
    pass


def guess_language(text: str, allowed: set[str], fallback: str) -> str:
    """Muse Voice Transcribe does not report the language of a turn, so we guess.
    Optional dependency: langdetect. Only trusted for 5+ words and only within the
    languages this team is known to use; otherwise the speaker's spoken language."""
    if len(text.split()) < 5:
        return fallback
    try:
        from langdetect import DetectorFactory, detect
        DetectorFactory.seed = 0
        code = detect(text).split("-")[0]
    except Exception:
        return fallback
    return code if code in allowed else fallback


def finalize_request(session_id: str, primary_language: str, participants: list[Participant],
                     utterances: list[dict], glossary: list[str] | None = None,
                     live_captions: list[dict] | None = None) -> dict:
    """Contract 4 request, sent to the finalize service (Muse Spark).
    Optional extras: glossary (names/terms to keep verbatim) and live_captions_heard."""
    targets = sorted({p.preferred_language for p in participants})
    req = {"session_id": session_id, "utterances": utterances,
           "target_languages": [t for t in targets if t != primary_language] or targets}
    if glossary:
        req["glossary"] = glossary
    if live_captions:
        req["live_captions_heard"] = live_captions
    return req


def translations_from_response(resp: dict) -> dict[str, list[dict]]:
    """Contract 4 response -> schema-shaped translations, keyed by utterance_id."""
    out: dict[str, list[dict]] = {}
    for item in resp.get("translations", []):
        uid = item["utterance_id"]
        entries = out.setdefault(uid, [])
        entries.append({"translation_id": f"tr_{uid.split('_')[-1]}_{len(entries) + 1:03d}",
                        "target_language": item["target_language"],
                        "translated_text": item["text"],
                        "flags": item.get("flags", [])})
    return out


def assign_languages(utterances: list[Utterance], speakers: SpeakerBook,
                     participants: list[Participant], primary_language: str) -> dict[str, str]:
    """utterance_id -> guessed language. preferred_language is what someone LISTENS in, not
    what they speak, so it is not used to label their speech. Default to the meeting's primary
    language unless the participant has a spoken_language."""
    allowed = ({p.preferred_language for p in participants}
               | {p.spoken_language for p in participants if p.spoken_language} | {primary_language})
    spoken = {p.participant_id: p.spoken_language or primary_language for p in participants}
    out = {}
    for u in utterances:
        pid, _ = speakers.resolve(u.utterance_id, u.speaker_key, u.multi_speaker)
        out[u.utterance_id] = guess_language(u.text, allowed, spoken.get(pid, primary_language))
    return out


def build_final_session(*, session_id: str, started_at: str, ended_at: str, primary_language: str,
                        participants: list[Participant], utterances: list[Utterance],
                        speakers: SpeakerBook, recording_available: bool,
                        recording_reference: str | None, capture_gaps: list[dict],
                        translations: dict[str, list[dict]] | None = None,
                        live_captions: list[dict] | None = None,
                        languages: dict[str, str] | None = None) -> dict:
    """Build the final meeting data with speakers, times, text, and recording references."""
    translations = translations or {}
    languages = languages or assign_languages(utterances, speakers, participants, primary_language)
    rows, uncertain = [], []
    for u in sorted(utterances, key=lambda x: x.start_ms):
        pid, status = speakers.resolve(u.utterance_id, u.speaker_key, u.multi_speaker)
        start, end = round(u.start_ms / 1000, 2), round(u.end_ms / 1000, 2)
        rows.append({
            "utterance_id": u.utterance_id, "participant_id": pid, "speaker_name": speakers.name_of(pid),
            "start_seconds": start, "end_seconds": end,
            "language": languages[u.utterance_id],
            "original_text": u.text, "attribution_status": status,
            "translations": translations.get(u.utterance_id, []),
            "evidence": {"audio_reference": f"audio://{session_id}/{start:.2f}-{end:.2f}"},
        })
        reasons = []
        if u.multi_speaker:
            reasons.append("model reported more than one speaker in this turn")
        if u.text_source == "partial":
            reasons.append("turn was cut off before the model finished it")
        if pid is None:
            reasons.append("speaker not identified")
        if reasons:
            uncertain.append({"utterance_id": u.utterance_id, "reason": "; ".join(reasons)})

    by_id = {u.utterance_id: u for u in utterances}
    corrections = []
    for uid, c in speakers.overrides.items():
        src = by_id.get(uid)
        corrections.append({**c, "from_participant_id": c["from_participant_id"] or
                            (speakers.label_map.get(src.speaker_key) if src and src.speaker_key else None)})

    meta = {"recording_available": recording_available, "recording_reference": recording_reference,
            "speaker_corrections": corrections, "uncertain_segments": uncertain}
    if capture_gaps:
        meta["capture_gaps"] = capture_gaps
    doc = {
        "schema_version": "1.0",
        "session": {"session_id": session_id, "started_at": started_at, "ended_at": ended_at,
                    "mode": "multilingual" if any(p.preferred_language != primary_language for p in participants)
                            else "same_language",
                    "primary_language": primary_language,
                    "languages_detected": sorted({r["language"] for r in rows}) or [primary_language]},
        "participants": [{"participant_id": p.participant_id, "name": p.name,
                          "preferred_language": p.preferred_language, "voice_profile_id": None}
                         for p in participants],
        "transcript": rows,
        "meeting_metadata": meta,
        "finalization": {"status": "finalized", "finalized_at": ended_at},
    }
    if live_captions:
        doc["live_captions_heard"] = live_captions
    return doc


def validate_final(doc: dict, schema_path: Path | str | None = None) -> None:
    """Check the final data against the JSON schema and report errors."""
    schema = json.loads(Path(schema_path or DEFAULT_SCHEMA).read_text(encoding="utf-8"))
    errors = sorted(Draft202012Validator(schema).iter_errors(doc), key=lambda e: list(e.path))
    if errors:
        lines = [f"  {'/'.join(str(p) for p in e.path) or '(root)'}: {e.message[:160]}" for e in errors[:15]]
        raise FinalizeError("Final session JSON does not match person2_input.schema.json:\n" + "\n".join(lines))
