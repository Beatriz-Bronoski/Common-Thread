"""Turns raw Muse Voice Transcribe events into utterances.

Rules taken from the docs:
  * speechEnd is a boundary, not the text. Text comes from speechComplete.
  * turns can overlap; keep state keyed by turnId.
  * partials carry no turnId: they belong to the turn opened by the latest speechStart.
  * a `speaker` event labels the audio BEHIND it (from the previous speechStart/speaker
    event up to this one). Labels are per session and are not identities.
  * audioProcessedMs is when the model emitted the event, not an acoustic boundary,
    so timings are approximate (turn level only, no word timestamps).
  * the API returns NO confidence scores, so none are produced here.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Callable

from .mvt import SttEvent


@dataclass
class Turn:
    """Track an in-progress speech turn, including its timing and speaker labels."""
    session_index: int
    turn_id: int
    utterance_id: str
    start_ms: int
    marker_ms: int
    end_ms: int | None = None
    partial: str = ""
    spans: list = field(default_factory=list)      # (label, start_ms, end_ms)
    done: bool = False


@dataclass
class Utterance:
    """Store a finished piece of transcript with its timing and speaker label."""
    utterance_id: str
    session_index: int
    start_ms: int
    end_ms: int
    text: str
    speaker_key: str | None        # "s0:A" = label A in realtime session 0
    multi_speaker: bool            # the model reported more than one label inside one turn
    text_source: str               # "complete" (speechComplete) or "partial" (stream ended first)


class TurnAssembler:
    """Group live transcription events into finished utterances."""
    def __init__(self, emit: Callable[[dict], None], id_prefix: str = "utt_") -> None:
        """Set up tracking for open turns and finished utterances."""
        self._emit = emit
        self._prefix = id_prefix
        self._counter = 0
        self._open: dict[tuple[int, int], Turn] = {}
        self._current: dict[int, Turn | None] = {}
        self.utterances: list[Utterance] = []

    # ------------------------------------------------------------------ input
    def on_stt_event(self, ev: SttEvent) -> None:
        """Handle speech events and build partial or final transcript updates."""
        d, si, kind = ev.data, ev.session_index, ev.type
        glob = lambda apm: ev.offset_ms + int(apm)          # noqa: E731  session ms -> meeting ms

        if kind == "speechStart":
            self._counter += 1
            turn = Turn(si, d["turnId"], f"{self._prefix}{self._counter:03d}",
                        glob(d["audioProcessedMs"]), glob(d["audioProcessedMs"]))
            self._open[(si, turn.turn_id)] = turn
            self._current[si] = turn
        elif kind == "transcript":
            turn = self._current.get(si)
            if turn and not turn.done:
                turn.partial = d.get("transcript", "")
                self._emit({"type": "transcript.partial", "utterance_id": turn.utterance_id,
                            "start_ms": turn.start_ms, "text": turn.partial,
                            "speaker_key": self._latest_key(turn)})
        elif kind == "speaker":
            turn = self._current.get(si)
            if turn and not turn.done:
                end = glob(d["audioProcessedMs"])
                turn.spans.append((d["label"], turn.marker_ms, end))
                turn.marker_ms = end
                if turn.partial:
                    self._emit({"type": "transcript.partial", "utterance_id": turn.utterance_id,
                                "start_ms": turn.start_ms, "text": turn.partial,
                                "speaker_key": self._latest_key(turn)})
        elif kind == "speechEnd":
            turn = self._open.get((si, d["turnId"]))
            if turn:
                turn.end_ms = glob(d["audioProcessedMs"])
        elif kind == "speechComplete":
            turn = self._open.get((si, d["turnId"]))
            if turn:
                self._finish(turn, d.get("transcript", ""), "complete", glob(d["audioProcessedMs"]))
        elif kind == "_session_closed":
            self.close_session(si)

    # ------------------------------------------------------------------ closing
    def close_session(self, session_index: int) -> None:
        """Realtime session ended: turns still open keep their last partial text."""
        for (si, _), turn in list(self._open.items()):
            if si == session_index and not turn.done:
                self._finish(turn, turn.partial, "partial", turn.end_ms or turn.marker_ms)

    def finish(self) -> None:
        """Finish any turns still open when recording ends."""
        for si in {si for (si, _) in self._open}:
            self.close_session(si)

    # ------------------------------------------------------------------ internals
    @staticmethod
    def _latest_key(turn: Turn) -> str | None:
        """Return the most recent speaker label for a turn, if available."""
        return f"s{turn.session_index}:{turn.spans[-1][0]}" if turn.spans else None

    def _finish(self, turn: Turn, text: str, source: str, apm_ms: int) -> None:
        """Save a finished utterance and emit its final transcript event."""
        turn.done = True
        self._open.pop((turn.session_index, turn.turn_id), None)
        if self._current.get(turn.session_index) is turn:
            self._current[turn.session_index] = None
        text = (text or "").strip()
        if not text:
            return                                            # noise or silence: no utterance
        totals: dict[str, int] = {}
        for label, start, end in turn.spans:
            totals[label] = totals.get(label, 0) + max(0, end - start)
        key = None
        if totals:
            key = f"s{turn.session_index}:{max(totals, key=totals.get)}"
        end_ms = max(turn.end_ms if turn.end_ms is not None else apm_ms, turn.start_ms)
        utt = Utterance(turn.utterance_id, turn.session_index, turn.start_ms, end_ms, text,
                        key, len(totals) > 1, source)
        self.utterances.append(utt)
        self._emit({"type": "transcript.final", "utterance_id": utt.utterance_id,
                    "start_ms": utt.start_ms, "end_ms": utt.end_ms, "text": utt.text,
                    "speaker_key": utt.speaker_key, "multi_speaker": utt.multi_speaker,
                    "text_source": utt.text_source})
