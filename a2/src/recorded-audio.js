// RECORDED AUDIO TEST: replay a WAV file as timed PCM16 chunks.
// Later, replace this source with Person 1A's room_audio; the Deepgram stream stays the same.

import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

const FRAME_MS = 80;
const END_SILENCE_MS = 1600;

export async function openRecordedAudio(path) {
  const wav = await readFile(path);
  if (wav.toString("ascii", 0, 4) !== "RIFF" || wav.toString("ascii", 8, 12) !== "WAVE") {
    throw new Error("Audio must be a WAV file");
  }

  let format;
  let pcm;
  for (let offset = 12; offset + 8 <= wav.length;) {
    const type = wav.toString("ascii", offset, offset + 4);
    const size = wav.readUInt32LE(offset + 4);
    const start = offset + 8;
    const end = start + size;
    if (end > wav.length) throw new Error("Incomplete WAV chunk");
    if (type === "fmt ") {
      if (size < 16) throw new Error("Invalid WAV format chunk");
      format = {
        encoding: wav.readUInt16LE(start),
        channels: wav.readUInt16LE(start + 2),
        sampleRate: wav.readUInt32LE(start + 4),
        bitsPerSample: wav.readUInt16LE(start + 14),
      };
    }
    if (type === "data") pcm = wav.subarray(start, end);
    offset = end + (size % 2);
  }

  if (!format || !pcm?.length) throw new Error("WAV has no audio data");
  if (format.encoding !== 1 || format.channels !== 1 || format.bitsPerSample !== 16) {
    throw new Error("Audio must be mono PCM16 WAV");
  }
  if (![16000, 24000].includes(format.sampleRate)) {
    throw new Error("Audio sample rate must be 16 or 24 kHz");
  }

  const bytesPerSecond = format.sampleRate * 2;
  const frameBytes = (bytesPerSecond * FRAME_MS) / 1000;
  const durationMs = (pcm.length * 1000) / bytesPerSecond;

  async function* chunks() {
    const started = performance.now();
    async function waitUntil(audioMs) {
      await delay(Math.max(0, started + audioMs - performance.now()));
    }

    for (let offset = 0; offset < pcm.length; offset += frameBytes) {
      const tMs = (offset * 1000) / bytesPerSecond;
      await waitUntil(tMs);
      yield { pcm: pcm.subarray(offset, offset + frameBytes), t_ms: Math.round(tMs) };
    }

    // Flux needs silence after the file to complete the final spoken turn.
    const silence = Buffer.alloc(frameBytes);
    for (let tMs = durationMs; tMs < durationMs + END_SILENCE_MS; tMs += FRAME_MS) {
      await waitUntil(tMs);
      yield { pcm: silence, t_ms: Math.round(tMs) };
    }
  }

  return { sampleRate: format.sampleRate, durationMs, chunks: chunks() };
}
