from __future__ import annotations

import asyncio
import contextlib
import time
import uuid

from record.mvt import FatalSttError  # noqa: F401  (re-exported for callers)

from .deps import Deps
from .meeting import LiveMeeting

_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"


def new_code() -> str:
    import secrets
    return "".join(secrets.choice(_ALPHABET) for _ in range(6))


class Manager:
    def __init__(self, deps: Deps) -> None:
        self.deps = deps
        self.meetings: dict[str, LiveMeeting] = {}
        self.codes: dict[str, str] = {}
        self._start_lock = asyncio.Lock()
        self._cleaner: asyncio.Task | None = None

    def create(self, owner: dict) -> LiveMeeting:
        s = self.deps.settings
        if not s.asr_key:
            raise RuntimeError("Transcription is not configured on the server (MODEL_API_KEY).")
        code = new_code()
        while code in self.codes:
            code = new_code()
        m = LiveMeeting(uuid.uuid4().hex, code, owner, self.deps)
        self.meetings[m.id] = m
        self.codes[code] = m.id
        return m

    async def start(self, meeting: LiveMeeting, consent: bool) -> None:
        async with self._start_lock:
            if meeting.phase != "lobby":
                return
            limit = self.deps.settings.max_active_per_owner
            live = sum(m.owner["id"] == meeting.owner["id"] and m.phase == "live"
                       for m in self.meetings.values())
            if live >= limit:
                raise ValueError(f"Your account has {limit} live meetings. End one before starting another.")
            await meeting.start(consent)

    def get(self, meeting_id: str) -> LiveMeeting | None:
        return self.meetings.get(meeting_id)

    def by_code(self, code: str) -> LiveMeeting | None:
        mid = self.codes.get(code)
        return self.meetings.get(mid) if mid else None

    def start_cleaner(self) -> None:
        if self._cleaner is None:
            self._cleaner = asyncio.create_task(self._clean())

    async def _clean(self) -> None:
        while True:
            await asyncio.sleep(60)
            self.sweep()

    def sweep(self, now: float | None = None) -> int:
        """Forget meetings that ended more than 2 hours ago, or were never started for 6 hours."""
        now = now or time.time()
        gone = [m for m in self.meetings.values()
                if (m.phase == "ended" and m.ended_at and now - m.ended_at > 2 * 3600) or (m.phase == "lobby" and now - m.created > 6 * 3600)]
        for m in gone:
            self.meetings.pop(m.id, None)
            self.codes.pop(m.code, None)
        return len(gone)

    async def close(self) -> None:
        if self._cleaner:
            self._cleaner.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self._cleaner
        for m in list(self.meetings.values()):
            if m.phase == "live":
                await m.end()
