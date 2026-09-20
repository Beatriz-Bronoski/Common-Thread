"""Turns the finalized session and Person 2's output into the summary screen's data (field names are the UI's)."""
from __future__ import annotations

from datetime import datetime


def _ms(iso: str | None) -> int | None:
    try:
        return int(datetime.fromisoformat((iso or "").replace("Z", "+00:00")).timestamp() * 1000)
    except ValueError:
        return None


def build_summary(final: dict, intel: dict | None, title: str, notice: str | None = None) -> dict:
    sess, people = final["session"], {p["participant_id"]: p for p in final["participants"]}
    by_id = {u["utterance_id"]: u for u in final["transcript"]}
    talk: dict[str, float] = {}
    said: dict[str, list[str]] = {}
    for u in final["transcript"]:
        pid = u["participant_id"]
        if pid:
            talk[pid] = talk.get(pid, 0) + max(0.0, u["end_seconds"] - u["start_seconds"])
            said.setdefault(pid, []).append(u["original_text"])
    started, ended = _ms(sess.get("started_at")), _ms(sess.get("ended_at"))
    last = max((u["end_seconds"] for u in final["transcript"]), default=0)

    def speaker_of(ev: list[str]) -> str:
        for e in ev:
            n = by_id.get(e, {}).get("speaker_name")
            if n:
                return n
        return "The team"

    facts = (intel or {}).get("facts", [])
    pi = (intel or {}).get("project_intelligence", {})
    # Evidence is the ids of real transcript lines, exactly as the pipeline validated them. Nothing is added here.
    flagged = [{"text": b["description"], "note": "Raised as a concern, not a confirmed problem." if b["certainty"] == "uncertain" else "Raised in the meeting.",
                "evidence": b["evidence"]}
               for b in pi.get("blockers", []) if b["status"] == "open" and b["certainty"] in ("uncertain", "conflict")]
    flagged += [{"text": f["text"], "note": "People said different things about this.", "evidence": f["evidence"]} for f in facts if f["certainty"] == "conflict"]
    open_q = [{"text": f["text"], "evidence": f["evidence"]} for f in facts if f["type"] == "open_question"]
    if notice:
        open_q.insert(0, {"text": notice})
    return {
        "title": title, "startedAt": started or 0,
        "durationMs": int((ended - started) if started and ended else last * 1000),
        "participants": [{"id": pid, "name": p["name"], "language": p["preferred_language"] if pid not in talk else _spoken(final, pid, p),
                          "talkMs": int(talk.get(pid, 0) * 1000), "contributions": len(said.get(pid, [])), "points": said.get(pid, [])[:6]}
                         for pid, p in people.items()],
        "decisions": [{"text": f["text"], "by": speaker_of(f["evidence"]), "evidence": f["evidence"]} for f in facts if f["type"] == "decision"],
        "actions": [{"text": t["task"], "owner": t["owner"] or "Unassigned", "deadline": t["deadline"], "evidence": t["evidence"]}
                    for t in pi.get("work_allocation", {}).get("tasks", []) if t["status"] != "removed"],
        "openQuestions": open_q,
        "flagged": flagged,
    }


def _spoken(final: dict, pid: str, person: dict) -> str:
    langs = [u["language"] for u in final["transcript"] if u["participant_id"] == pid]
    return max(set(langs), key=langs.count) if langs else person["preferred_language"]
