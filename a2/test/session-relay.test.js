import assert from "node:assert/strict";
import test from "node:test";

import { AudioQueue } from "../src/audio-queue.js";
import { RelaySession } from "../src/session-relay.js";

test("audio queue closes after delivering queued frames", async () => {
  const queue = new AudioQueue({ maxBytes: 4 });
  queue.push({ pcm: Buffer.alloc(4), t_ms: 0 });
  assert.throws(() => queue.push({ pcm: Buffer.alloc(2), t_ms: 10 }), /too far behind/);
  queue.close();
  const frames = [];
  for await (const frame of queue) frames.push(frame.t_ms);
  assert.deepEqual(frames, [0]);
});

test("one source frame feeds every target language independently", async () => {
  const seen = new Map();
  const translator = async ({ chunks, targetLanguage, onCaption, onAudio, clockMs }) => {
    const timestamps = [];
    for await (const frame of chunks) timestamps.push(frame.t_ms);
    seen.set(targetLanguage, timestamps);
    onCaption({ text: `caption-${targetLanguage}`, received_ms: clockMs() });
    onAudio({ pcm: Buffer.alloc(4), received_ms: clockMs(), sampleRate: 24000, channels: 1 });
  };
  const session = new RelaySession({ targetLanguages: ["pt", "en"], translator });
  const events = [];
  session.subscribe("pt", (event) => events.push(event));
  session.startSource();
  session.pushAudio({ pcm: Buffer.alloc(4), t_ms: 0 });
  session.pushAudio({ pcm: Buffer.alloc(4), t_ms: 20 });
  await session.endSource();

  assert.deepEqual(seen.get("pt"), [0, 20]);
  assert.deepEqual(seen.get("en"), [0, 20]);
  assert.equal(events.find((event) => event.type === "caption.line")?.text, "caption-pt");
  assert.equal(events.find((event) => event.type === "translation.audio.chunk")?.sequence, 1);
  assert.equal(events.at(-2)?.state, "ok");
  assert.equal(events.at(-1)?.type, "translation.complete");
});

test("a failed language does not stop the other language", async () => {
  const seen = [];
  const translator = async ({ chunks, targetLanguage, onCaption }) => {
    if (targetLanguage === "pt") throw new Error("Provider rejected Portuguese");
    for await (const frame of chunks) seen.push(frame.t_ms);
    onCaption({ text: "Working", received_ms: 30 });
  };
  const session = new RelaySession({ targetLanguages: ["pt", "en"], translator });
  const events = [];
  session.subscribe("pt", (event) => events.push(event));
  session.startSource();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(session.pipelines.get("pt").failed, true);
  session.pushAudio({ pcm: Buffer.alloc(4), t_ms: 0 });
  await session.endSource();
  assert.deepEqual(seen, [0]);
  assert.equal(events.findLast((event) => event.type === "translation.status")?.state, "down");
});

test("the source stops accepting audio after every language fails", async () => {
  const session = new RelaySession({ targetLanguages: ["pt", "en"],
    translator: async () => { throw new Error("Provider unavailable"); } });
  await session.startSource();
  assert.equal(session.finished, true);
  assert.equal(session.sourceEnded, true);
  assert.throws(() => session.pushAudio({ pcm: Buffer.alloc(4), t_ms: 0 }),
    /not active/);
});

test("a slow language is dropped without interrupting another", async () => {
  const seen = [];
  const translator = async ({ chunks, targetLanguage, signal }) => {
    if (targetLanguage === "pt") {
      await new Promise((resolve, reject) => {
        signal.addEventListener("abort", () => reject(new Error("Cancelled")), { once: true });
      });
      return;
    }
    for await (const frame of chunks) seen.push(frame.t_ms);
  };
  const session = new RelaySession({ targetLanguages: ["pt", "en"], translator });
  const events = [];
  session.subscribe("pt", (event) => events.push(event));
  session.startSource();
  for (let index = 0; index < 12; index++) {
    session.pushAudio({ pcm: Buffer.alloc(96_000), t_ms: index * 2000 });
    await new Promise((resolve) => setImmediate(resolve));
  }
  await session.endSource();
  assert.equal(seen.length, 12);
  assert.equal(events.find((event) => event.type === "translation.error")?.message,
    "Audio consumer is too far behind the source");
});

test("ending the source still allows a stalled translation to be cancelled", async () => {
  let signalWasAborted = false;
  const translator = async ({ chunks, signal }) => {
    for await (const frame of chunks) assert.equal(frame.t_ms, 0);
    await new Promise((resolve, reject) => {
      signal.addEventListener("abort", () => {
        signalWasAborted = true;
        reject(new Error("Cancelled"));
      }, { once: true });
    });
  };
  const session = new RelaySession({ targetLanguages: ["pt"], translator });
  session.startSource();
  session.pushAudio({ pcm: Buffer.alloc(4), t_ms: 0 });
  const draining = session.endSource();
  await new Promise((resolve) => setImmediate(resolve));
  session.abort(new Error("Session closed"));
  await draining;
  assert.equal(signalWasAborted, true);
  assert.equal(session.finished, true);
});

test("starts connecting and accepts audio alone as healthy", async () => {
  const events = [];
  const session = new RelaySession({ targetLanguages: ["es"], translator: async ({ chunks, onAudio }) => {
    for await (const frame of chunks) onAudio({ pcm: frame.pcm, received_ms: 0 });
  }});
  session.subscribe("es", event => events.push(event));
  session.startSource();
  assert.equal(events.findLast(e => e.type === "translation.status").state, "connecting");
  session.pushAudio({ pcm: Buffer.alloc(4), t_ms: 0 });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(events.findLast(e => e.type === "translation.status").state, "ok");
  await session.endSource();
});

test("marks a previously healthy translation degraded when speech gets no output", async () => {
  let frameCount = 0;
  const translator = async ({ chunks, onCaption, onAudio }) => {
    for await (const frame of chunks) {
      frameCount++;
      if (frameCount === 1) {
        onCaption({ text: "Hello.", received_ms: frame.t_ms });
        onAudio({ pcm: Buffer.alloc(4), received_ms: frame.t_ms });
      }
    }
  };
  const session = new RelaySession({ targetLanguages: ["pt"], translator, stallMs: 20 });
  const events = [];
  session.subscribe("pt", (event) => events.push(event));
  session.startSource();
  const speech = Buffer.alloc(4);
  speech.writeInt16LE(4000, 0);
  session.pushAudio({ pcm: speech, t_ms: 0 });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(events.findLast((event) => event.type === "translation.status")?.state, "ok");
  session.pushAudio({ pcm: speech, t_ms: 20 });
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(events.findLast((event) => event.type === "translation.status")?.state, "degraded");
  await session.endSource();
});
