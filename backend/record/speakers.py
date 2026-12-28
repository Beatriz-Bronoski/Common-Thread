"""Speaker names.

Muse Voice Transcribe labels speakers "A", "B", ... per realtime session. Those are not
identities. We turn them into people in two ways:

  1. Enrollment: before the meeting each person introduces themselves in turn
     ("Hi, I'm Ana"). The first unmapped speaker label heard while that person is
     being enrolled is assigned to them.
  2. Correction: the host reassigns a label (all its utterances) or a single utterance.

Many labels may map to one person (the model sometimes splits one voice in two).
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Callable


@dataclass
class Participant:
    """Store a person's ID, name, and language preferences."""
    participant_id: str          # speaker_001 ...
    name: str
    preferred_language: str      # the language they want to LISTEN in, e.g. "pt"
    spoken_language: str | None = None   # what they speak, if different from the meeting's primary language


@dataclass
class SpeakerBook:
    """Match speaker labels to participants and track corrections."""
    participants: list[Participant]
    notify: Callable[[dict], None] = lambda e: None
    label_map: dict[str, str] = field(default_factory=dict)              # speaker_key -> participant_id
    overrides: dict[str, dict] = field(default_factory=dict)             # utterance_id -> correction
    _queue: list[str] = field(default_factory=list)

    def __post_init__(self) -> None:
        """Index participants by ID for quick lookup."""
        self._by_id = {p.participant_id: p for p in self.participants}

    # ------------------------------------------------------------------ dynamic people
    def add_participant(self, p: Participant) -> None:
        """A new person showed up (someone spoke who was not on the list). Shares the list held by the session config."""
        if p.participant_id in self._by_id:
            return
        self.participants.append(p)
        self._by_id[p.participant_id] = p

    def remove_participant(self, participant_id: str) -> None:
        """Take a person out (a host removed a bubble, or two labels turned out to be the host). Their labels become unattributed."""
        self.participants[:] = [p for p in self.participants if p.participant_id != participant_id]
        self._by_id.pop(participant_id, None)
        for key in [k for k, v in self.label_map.items() if v == participant_id]:
            del self.label_map[key]
        self.notify({"type": "speakers.updated", **self.snapshot(), "reason": f"removed {participant_id}"})

    def rename(self, participant_id: str, name: str) -> None:
        """Change a participant's name and notify listeners."""
        if participant_id in self._by_id and name.strip():
            self._by_id[participant_id].name = name.strip()
            self.notify({"type": "speakers.updated", **self.snapshot(), "reason": f"renamed {participant_id}"})

    # ------------------------------------------------------------------ lookups
    def name_of(self, participant_id: str | None) -> str | None:
        """Look up a participant's name by ID."""
        p = self._by_id.get(participant_id) if participant_id else None
        return p.name if p else None

    @property
    def enrolling(self) -> str | None:
        """Return the ID of the next person being enrolled, if any."""
        return self._queue[0] if self._queue else None

    def snapshot(self) -> dict:
        """Return the current speaker matches and enrollment state."""
        return {"label_map": dict(self.label_map), "overrides": dict(self.overrides),
                "enrolling": self.enrolling, "queue": list(self._queue)}

    # ------------------------------------------------------------------ enrollment
    def start_enrollment(self, participant_ids: list[str]) -> None:
        """Start matching voices to the listed participants in order."""
        unknown = [p for p in participant_ids if p not in self._by_id]
        if unknown:
            raise KeyError(f"unknown participants: {unknown}")
        self._queue = list(participant_ids)
        self._announce()

    def stop_enrollment(self) -> None:
        """Clear the enrollment queue and notify listeners."""
        self._queue = []
        self._announce()

    def observe_final(self, speaker_key: str | None, text: str) -> None:
        """Call for every finalized utterance. Advances enrollment when a new voice is heard."""
        who = self.enrolling
        if not who or not speaker_key or not text.strip():
            return
        owner = self.label_map.get(speaker_key)
        if owner and owner != who:
            self.notify({"type": "enrollment.conflict", "speaker_key": speaker_key,
                         "already_assigned_to": owner, "while_enrolling": who})
            return
        self.label_map[speaker_key] = who
        self._queue.pop(0)
        self.notify({"type": "speakers.updated", **self.snapshot(),
                     "reason": f"enrolled {self.name_of(who)} as {speaker_key}"})
        self._announce()

    def _announce(self) -> None:
        """Publish the current enrollment prompt and state."""
        who = self.enrolling
        self.notify({"type": "enrollment.state", "active": bool(who), "participant_id": who,
                     "name": self.name_of(who),
                     "prompt": f"{self.name_of(who)}, please say your name and what you're working on." if who else None})

    # ------------------------------------------------------------------ corrections
    def assign(self, speaker_key: str, participant_id: str) -> None:
        """Match a speaker label to a participant."""
        if participant_id not in self._by_id:
            raise KeyError(participant_id)
        self.label_map[speaker_key] = participant_id
        self.notify({"type": "speakers.updated", **self.snapshot(), "reason": f"{speaker_key} -> {participant_id}"})

    def correct(self, utterance_id: str, participant_id: str, corrected_by: str,
                from_participant_id: str | None = None) -> None:
        """Save a correction for one utterance's speaker."""
        if participant_id not in self._by_id or corrected_by not in self._by_id:
            raise KeyError("unknown participant")
        self.overrides[utterance_id] = {"utterance_id": utterance_id, "from_participant_id": from_participant_id,
                                        "to_participant_id": participant_id, "corrected_by": corrected_by}
        self.notify({"type": "speakers.updated", **self.snapshot(), "reason": f"{utterance_id} corrected"})

    # ------------------------------------------------------------------ resolution
    def resolve(self, utterance_id: str, speaker_key: str | None, multi_speaker: bool) -> tuple[str | None, str]:
        """-> (participant_id | None, attribution_status)."""
        if utterance_id in self.overrides:
            return self.overrides[utterance_id]["to_participant_id"], "corrected"
        mapped = self.label_map.get(speaker_key) if speaker_key else None
        if multi_speaker:
            return mapped, "uncertain"
        if mapped:
            return mapped, "confirmed"
        return None, "unknown"
