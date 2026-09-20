// RECORDED AUDIO TEST: use FLEURS WAV files now; room_audio will be another source later.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { transcribeAudio } from "./deepgram.js";
import { openRecordedAudio } from "./recorded-audio.js";

const root = new URL("../", import.meta.url);
const fixtures = JSON.parse(await readFile(new URL("fixtures/manifest.json", root), "utf8"));
const args = process.argv.slice(2);
const checkOnly = args.includes("--check");
const selected = args.find((arg) => !arg.startsWith("--"));
const samples = selected ? fixtures.filter((sample) => sample.id === selected) : fixtures;

if (!samples.length) throw new Error(`Unknown sample: ${selected}`);
if (!checkOnly && !process.env.DEEPGRAM_API_KEY) {
  throw new Error("Set DEEPGRAM_API_KEY before running a transcription");
}

for (const sample of samples) {
  const file = new URL(`fixtures/${sample.file}`, root);
  const audio = await openRecordedAudio(file);
  console.log(`${sample.id}: ${audio.sampleRate} Hz, ${(audio.durationMs / 1000).toFixed(2)} s`);
  console.log(`Reference: ${sample.reference_text}`);
  if (checkOnly) continue;

  const turns = await transcribeAudio({
    ...audio,
    apiKey: process.env.DEEPGRAM_API_KEY,
    onTurn: (turn) => console.log(`Deepgram: ${turn.text} [${turn.languages.join(", ")}]`),
  });
  const output = { sample_id: sample.id, expected_language: sample.language, reference_text: sample.reference_text, turns };
  await mkdir(new URL("results/", root), { recursive: true });
  const path = new URL(`results/${sample.id}.json`, root);
  await writeFile(path, JSON.stringify(output, null, 2) + "\n");
  console.log(`Saved ${fileURLToPath(path)}`);
}
