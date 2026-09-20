import math
import struct
import wave
from pathlib import Path


def make_wav(path: Path, seconds: float, rate: int = 24_000) -> Path:
    """A quiet tone with gaps; content is irrelevant to the mock, only duration matters."""
    n = int(rate * seconds)
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(b"".join(struct.pack("<h", int(3000 * math.sin(2 * math.pi * 220 * i / rate)) if (i // rate) % 2 == 0 else 0)
                               for i in range(n)))
    return path
