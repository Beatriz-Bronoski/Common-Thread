// RECORDED AUDIO TEST: replay a WAV over the same room_audio transport Person 1A will use.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import WebSocket from "ws";

import { openRecordedAudio } from "./recorded-audio.js";
import { encodeRoomAudioFrame } from "./relay-server.js";
import { wavFromPcm } from "./wav-output.js";

const root = new URL("../", import.meta.url);
const fixtures = JSON.parse(await readFile(new URL("fixtures/manifest.json", root), "utf8"));
const sampleId = process.argv[2] ?? "en_us_0018";
const targetLanguage = process.argv[3] ?? "pt";
const sample = fixtures.find((item) => item.id === sampleId);
if (!sample) throw new Error(`Unknown sample: ${sampleId}`);
if (!process.env.RELAY_ADMIN_TOKEN) throw new Error("Set RELAY_ADMIN_TOKEN before replaying audio");

const baseUrl = new URL(process.env.RELAY_URL ?? "http://127.0.0.1:8788");
function websocketUrl(path, params) {
  const url = new URL(path, baseUrl);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url;
}

function connect(url, onMessage) {
  const socket = new WebSocket(url);
  let resolve;
  let reject;
  const finished = new Promise((res, rej) => { resolve = res; reject = rej; });
  // A provider may fail while the recorded file is still being sent.
  finished.catch(() => {});
  socket.on("message", (raw) => {
    const event = JSON.parse(raw.toString());
    onMessage(event);
    if (["source.complete", "translation.complete"].includes(event.type)) resolve(event);
    if (event.type === "translation.error") reject(new Error(event.message));
  });
  socket.on("error", reject);
  socket.on("close", () => reject(new Error("Relay connection closed before completion")));
  return { socket, opened: new Promise((res, rej) => {
    socket.once("open", res);
    socket.once("error", rej);
  }), finished };
}

const created = await fetch(new URL("/sessions", baseUrl), {
  method: "POST", headers: { authorization: `Bearer ${process.env.RELAY_ADMIN_TOKEN}`,
    "content-type": "application/json" },
  body: JSON.stringify({ target_language: targetLanguage }),
});
if (!created.ok) throw new Error(`Could not create relay session: ${created.status} ${await created.text()}`);
const session = await created.json();
const events = [];
const audioChunks = [];
let audioFormat;
const listener = connect(websocketUrl(session.listen_path,
  { token: session.listener_token, language: targetLanguage }), (event) => {
  events.push(event);
  if (event.type === "caption.line") console.log(`Caption: ${event.text}`);
  if (event.type === "translation.status") console.log(`Translation status: ${event.state}`);
  if (event.type === "translation.audio.chunk") {
    audioChunks.push(Buffer.from(event.pcm_base64, "base64"));
    audioFormat ??= { sampleRate: event.sample_rate, channels: event.channels };
  }
});

let source;
try {
  await listener.opened;
  source = connect(websocketUrl(session.source_path, { token: session.source_token }), () => {});
  await source.opened;
  const audio = await openRecordedAudio(new URL(`fixtures/${sample.file}`, root),
    { sampleRate: 24000, frameMs: 200 });
  let markedSpeechEnd = false;
  for await (const frame of audio.chunks) {
    source.socket.send(encodeRoomAudioFrame(frame));
    if (!markedSpeechEnd && frame.t_ms >= audio.durationMs) {
      source.socket.send(JSON.stringify({ type: "source.speech_end",
        end_ms: Math.round(audio.durationMs) }));
      markedSpeechEnd = true;
    }
  }
  source.socket.send(JSON.stringify({ type: "source.end" }));
  await Promise.all([source.finished, listener.finished]);

  await mkdir(new URL("results/", root), { recursive: true });
  const name = `${sampleId}-${targetLanguage}.relay`;
  const jsonPath = new URL(`results/${name}.json`, root);
  await writeFile(jsonPath, JSON.stringify({ sample_id: sampleId, target_language: targetLanguage,
    source: "recorded_audio_relay_test", events }, null, 2) + "\n");
  console.log(`Saved ${fileURLToPath(jsonPath)}`);
  if (audioChunks.length) {
    const wavPath = new URL(`results/${name}.wav`, root);
    await writeFile(wavPath, wavFromPcm(Buffer.concat(audioChunks), audioFormat));
    console.log(`Saved ${fileURLToPath(wavPath)}`);
  }
} finally {
  source?.socket.close();
  listener.socket.close();
}
