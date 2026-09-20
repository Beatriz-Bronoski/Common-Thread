// RECORDED AUDIO TEST: room_audio can replace this source later.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { translateAudio } from "./openai-translation.js";
import { openRecordedAudio } from "./recorded-audio.js";

function wavFromPcm(pcm, { sampleRate, channels }) {
  const wav = Buffer.alloc(44 + pcm.length);
  const blockAlign = channels * 2;
  wav.write("RIFF", 0);
  wav.writeUInt32LE(36 + pcm.length, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(channels, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * blockAlign, 28);
  wav.writeUInt16LE(blockAlign, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(pcm.length, 40);
  pcm.copy(wav, 44);
  return wav;
}

const root = new URL("../", import.meta.url);
const fixtures = JSON.parse(await readFile(new URL("fixtures/manifest.json", root), "utf8"));
const sampleId = process.argv[2] ?? "en_us_0018";
const targetLanguage = process.argv[3] ?? "pt";
const sample = fixtures.find((item) => item.id === sampleId);
if (!sample) throw new Error(`Unknown sample: ${sampleId}`);
if (!/^[a-zA-Z]{2,3}(?:-[a-zA-Z]{2,4})?$/.test(targetLanguage)) throw new Error("Invalid target language");
if (!process.env.OPENAI_API_KEY) throw new Error("Set OPENAI_API_KEY before translating audio");

const audio = await openRecordedAudio(new URL(`fixtures/${sample.file}`, root),
  { sampleRate: 24000, frameMs: 200 });
const events = [];
const audioChunks = [];
let result;
let error;

try {
  result = await translateAudio({
    ...audio,
    apiKey: process.env.OPENAI_API_KEY,
    targetLanguage,
    onTextDelta: ({ text }) => process.stdout.write(text),
    onCaption: ({ text, received_ms }) => {
      events.push({ type: "caption.line", line_id: `c_${String(events.length + 1).padStart(4, "0")}`,
        target_language: targetLanguage, text, received_ms });
    },
    onAudio: ({ pcm }) => audioChunks.push(pcm),
  });
  process.stdout.write("\n");
} catch (cause) {
  error = cause.message;
}

const state = error ? (events.length || audioChunks.length ? "degraded" : "down") :
  result.translatedText && result.audioBytes ? "ok" : "degraded";
const lastCaptionMs = events.at(-1)?.received_ms ?? null;
const fileEndOffset = (time) => time == null ? null : Math.round(time - audio.durationMs);
events.push({ type: "translation.status", target_language: targetLanguage, state,
  measured_lag_ms: lastCaptionMs == null ? null : Math.max(0, fileEndOffset(lastCaptionMs)) });

const output = {
  sample_id: sample.id,
  source: "recorded_audio_test",
  lag_basis: "recorded_file_end",
  expected_language: sample.language,
  target_language: targetLanguage,
  reference_text: sample.reference_text,
  translated_text: result?.translatedText ?? null,
  first_caption_ms: result?.firstCaptionMs ?? events[0]?.received_ms ?? null,
  last_caption_ms: lastCaptionMs,
  first_audio_ms: result?.firstAudioMs ?? null,
  last_audio_ms: result?.lastAudioMs ?? null,
  file_audio_end_ms: Math.round(audio.durationMs),
  caption_file_end_offset_ms: fileEndOffset(lastCaptionMs),
  audio_file_end_offset_ms: fileEndOffset(result?.lastAudioMs),
  events,
  ...(error && { error }),
};

await mkdir(new URL("results/", root), { recursive: true });
const name = `${sample.id}-${targetLanguage}`;
const jsonPath = new URL(`results/${name}.translation.json`, root);
await writeFile(jsonPath, JSON.stringify(output, null, 2) + "\n");
if (audioChunks.length) {
  const wavPath = new URL(`results/${name}.translation.wav`, root);
  await writeFile(wavPath, wavFromPcm(Buffer.concat(audioChunks), result?.audioFormat ??
    { sampleRate: 24000, channels: 1 }));
  console.log(`Saved ${fileURLToPath(wavPath)}`);
}
console.log(`Saved ${fileURLToPath(jsonPath)} (${state})`);
if (error) {
  console.error(error);
  process.exitCode = 1;
}
