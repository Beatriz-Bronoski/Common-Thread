"""Event bus for everything Person 3 (UI) and Person 1B may want to watch.

Every event is a JSON-serializable dict. Each one is appended to events.jsonl so a
meeting can be replayed into the UI without any API calls.
"""
from __future__ import annotations

import asyncio
import json
import time
from pathlib import Path


class EventBus:
    """Send meeting updates to listeners and optionally log them to disk."""
    def __init__(self, log_path: str | Path | None = None) -> None:
        """Set up listeners, event numbering, and the optional log file."""
        self._subs: list[asyncio.Queue] = []
        self._seq = 0
        self._log = open(log_path, "a", encoding="utf-8") if log_path else None

    def subscribe(self) -> asyncio.Queue:
        """Create a queue for meeting updates."""
        q: asyncio.Queue = asyncio.Queue()
        self._subs.append(q)
        return q

    def unsubscribe(self, q: asyncio.Queue) -> None:
        """Remove a queue from the event listeners."""
        if q in self._subs:
            self._subs.remove(q)

    def publish(self, event: dict) -> dict:
        """Number and timestamp an event, log it, and send it to listeners."""
        self._seq += 1
        event = {"seq": self._seq, "ts": round(time.time(), 3), **event}
        if self._log:
            self._log.write(json.dumps(event, ensure_ascii=False) + "\n")
            self._log.flush()
        for q in list(self._subs):
            q.put_nowait(event)
        return event

    def close(self) -> None:
        """Close the event log if it is open."""
        if self._log and not self._log.closed:
            self._log.close()
