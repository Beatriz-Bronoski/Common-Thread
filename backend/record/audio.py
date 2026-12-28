"""Audio capture, fan-out bus, and crash-safe WAV recording.

The clock: every chunk carries t_ms, the number of milliseconds of audio emitted
since session start (sample-count clock, not wall time). Anything that consumes
the AudioBus shares this timeline.
"""
from __future__ import annotations

import asyncio
import struct
import wave
from dataclasses import dataclass
from pathlib import Path

SAMPLE_RATE = 24_000          # mono, signed 16-bit little-endian
FRAME_MS = 80
BYTES_PER_MS = SAMPLE_RATE * 2 // 1000            # 48
FRAME_SAMPLES = SAMPLE_RATE * FRAME_MS // 1000     # 1920
FRAME_BYTES = BYTES_PER_MS * FRAME_MS              # 3840


@dataclass(frozen=True)
class AudioChunk:
    """A piece of PCM audio and its start time in the recording."""
    t_ms: int      # ms of audio since session start at the START of this chunk
    pcm: bytes


class AudioBus:
    """Fan-out of AudioChunk to any number of subscribers (record, 1B, relay)."""

    def __init__(self) -> None:
        """Set up the list of audio listeners."""
        self._subs: list[asyncio.Queue] = []

    def subscribe(self) -> asyncio.Queue:
        """Create a queue that receives each new audio chunk."""
        q: asyncio.Queue = asyncio.Queue()
        self._subs.append(q)
        return q

    def unsubscribe(self, q: asyncio.Queue) -> None:
        """Remove a listener's audio queue."""
        if q in self._subs:
            self._subs.remove(q)

    def publish(self, chunk: AudioChunk) -> None:
        """Send an audio chunk to every listener."""
        for q in list(self._subs):
            q.put_nowait(chunk)

    def close(self) -> None:
        """End of stream: every subscriber receives a None sentinel."""
        for q in list(self._subs):
            q.put_nowait(None)


class WavSource:
    """Plays a 24 kHz mono 16-bit WAV as if it were the room microphone.

    speed=1.0 is real time and is REQUIRED against the real Meta API, which
    rejects audio that runs ahead of real time. speed>1 is for tests against a mock.
    """

    def __init__(self, path: str | Path, *, speed: float = 1.0, tail_silence_ms: int = 0) -> None:
        """Set the WAV file and playback speed."""
        self.path, self.speed, self.tail_silence_ms = Path(path), speed, tail_silence_ms

    def duration_ms(self) -> int:
        """Return the length of the WAV file in milliseconds."""
        with wave.open(str(self.path), "rb") as w:
            return int(w.getnframes() * 1000 / w.getframerate())

    async def run(self, bus: AudioBus, stop: asyncio.Event | None = None) -> None:
        """Read the WAV in chunks and send them to the audio bus."""
        loop = asyncio.get_running_loop()
        try:
            with wave.open(str(self.path), "rb") as w:
                if (w.getnchannels(), w.getsampwidth(), w.getframerate()) != (1, 2, SAMPLE_RATE):
                    raise ValueError(
                        f"{self.path}: need mono 16-bit {SAMPLE_RATE} Hz WAV. Convert with:\n"
                        f"  ffmpeg -i in.m4a -ac 1 -ar {SAMPLE_RATE} -c:a pcm_s16le out.wav"
                    )
                t0, n = loop.time(), 0
                while True:
                    data = w.readframes(FRAME_SAMPLES)
                    if not data:
                        break
                    if len(data) < FRAME_BYTES:
                        data += b"\x00" * (FRAME_BYTES - len(data))
                    bus.publish(AudioChunk(n * FRAME_MS, data))
                    n += 1
                    delay = t0 + n * FRAME_MS / 1000 / self.speed - loop.time()
                    if delay > 0:
                        await asyncio.sleep(delay)
                    if stop is not None and stop.is_set():
                        break
                for _ in range(self.tail_silence_ms // FRAME_MS):
                    bus.publish(AudioChunk(n * FRAME_MS, b"\x00" * FRAME_BYTES))
                    n += 1
                    delay = t0 + n * FRAME_MS / 1000 / self.speed - loop.time()
                    if delay > 0:
                        await asyncio.sleep(delay)
        finally:
            bus.close()


class PushSource:
    """Audio pushed in by the network (the host's browser microphone), in any chunk size.

    It re-cuts the bytes into 80 ms frames on the shared clock. If the sender stalls (a throttled tab, a network
    hiccup) it fills the gap with silence so the transcription stream is not closed for going idle.
    """

    def __init__(self, *, fill_silence: bool = True, stall_s: float = 0.25) -> None:
        """Set up a queue for audio sent by the host."""
        self._q: asyncio.Queue[bytes | None] = asyncio.Queue()
        self.fill_silence, self.stall_s = fill_silence, stall_s
        self.closed = False

    def push(self, pcm: bytes) -> None:
        """Queue a piece of incoming audio."""
        if not self.closed:
            self._q.put_nowait(pcm)

    def close(self) -> None:
        """Mark the incoming audio stream as finished."""
        if not self.closed:
            self.closed = True
            self._q.put_nowait(None)

    async def run(self, bus: AudioBus, stop: asyncio.Event | None = None) -> None:
        """Split incoming audio into frames and fill stalled periods with silence."""
        loop = asyncio.get_running_loop()
        buf, n = bytearray(), 0
        last_wall = loop.time()
        frame_s = FRAME_MS / 1000
        try:
            while True:
                if stop is not None and stop.is_set():
                    break
                try:
                    data = await asyncio.wait_for(self._q.get(), self.stall_s)
                except asyncio.TimeoutError:
                    if self.fill_silence:
                        frames = int((loop.time() - last_wall) / frame_s)
                        for _ in range(frames):
                            bus.publish(AudioChunk(n * FRAME_MS, b"\x00" * FRAME_BYTES))
                            n += 1
                        last_wall += frames * frame_s
                    continue
                if data is None:
                    break
                last_wall = loop.time()
                buf.extend(data)
                while len(buf) >= FRAME_BYTES:
                    bus.publish(AudioChunk(n * FRAME_MS, bytes(buf[:FRAME_BYTES])))
                    del buf[:FRAME_BYTES]
                    n += 1
            if buf:
                bus.publish(AudioChunk(n * FRAME_MS, bytes(buf) + b"\x00" * (FRAME_BYTES - len(buf))))
        finally:
            self.closed = True
            bus.close()


class MicSource:
    """Live microphone via sounddevice (pip install sounddevice; needs PortAudio)."""

    def __init__(self, device: int | str | None = None) -> None:
        """Choose the microphone device, or use the default."""
        self.device = device

    async def run(self, bus: AudioBus, stop: asyncio.Event) -> None:
        """Read microphone audio until the session stops."""
        import sounddevice as sd  # imported lazily so tests need no audio hardware

        loop = asyncio.get_running_loop()
        counter = {"n": 0}

        def push(data: bytes) -> None:                      # runs on the event loop thread
            """Send a microphone frame to the audio bus on the event loop."""
            bus.publish(AudioChunk(counter["n"] * FRAME_MS, data))
            counter["n"] += 1

        def callback(indata, frames, time_info, status) -> None:   # audio thread
            """Pass microphone data from the audio thread to the event loop."""
            loop.call_soon_threadsafe(push, bytes(indata))

        try:
            with sd.RawInputStream(samplerate=SAMPLE_RATE, channels=1, dtype="int16",
                                   blocksize=FRAME_SAMPLES, callback=callback, device=self.device):
                await stop.wait()
        finally:
            bus.close()


class WavWriter:
    """Writes a WAV whose header is re-patched about once a second, so the file is
    playable even if the process is killed mid-meeting."""

    def __init__(self, path: str | Path) -> None:
        """Open a WAV file and write its initial header."""
        self._f = open(path, "wb")
        self.n = 0
        self._since_patch = 0
        self._f.write(b"RIFF" + struct.pack("<I", 36) + b"WAVE" + b"fmt " +
                      struct.pack("<IHHIIHH", 16, 1, 1, SAMPLE_RATE, SAMPLE_RATE * 2, 2, 16) +
                      b"data" + struct.pack("<I", 0))
        self._f.flush()

    def write(self, pcm: bytes) -> None:
        """Append audio and update the header about once a second."""
        self._f.write(pcm)
        self.n += len(pcm)
        self._since_patch += len(pcm)
        if self._since_patch >= SAMPLE_RATE * 2:           # ~1 second of audio
            self._patch()

    def _patch(self) -> None:
        """Update the WAV header with the amount of audio written."""
        pos = self._f.tell()
        self._f.seek(4)
        self._f.write(struct.pack("<I", 36 + self.n))
        self._f.seek(40)
        self._f.write(struct.pack("<I", self.n))
        self._f.seek(pos)
        self._f.flush()
        self._since_patch = 0

    def close(self) -> None:
        """Finish the WAV header and close the file."""
        if not self._f.closed:
            self._patch()
            self._f.close()

    @property
    def duration_ms(self) -> int:
        """Return the length of the audio written in milliseconds."""
        return self.n // BYTES_PER_MS
