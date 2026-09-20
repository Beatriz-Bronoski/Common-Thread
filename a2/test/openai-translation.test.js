import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { WebSocketServer } from "ws";

import { translateAudio } from "../src/openai-translation.js";
import { openRecordedAudio } from "../src/recorded-audio.js";

test("converts a recorded fixture to 24 kHz for OpenAI", async () => {
  const audio = await openRecordedAudio(new URL("../fixtures/en_us_0018.wav", import.meta.url),
    { sampleRate: 24000, frameMs: 200 });
  assert.equal(audio.sampleRate, 24000);
  assert.equal(Math.round(audio.durationMs), 5360);
  assert.equal((await audio.chunks.next()).value.pcm.length, 9600);
});

test("streams audio and collects translated captions and voice", async () => {
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await once(server, "listening");
  let targetLanguage;
  let audioChunks = 0;

  server.on("connection", (socket) => {
    socket.on("message", (raw) => {
      const event = JSON.parse(raw.toString());
      if (event.type === "session.update") {
        targetLanguage = event.session.audio.output.language;
        socket.send(JSON.stringify({ type: "session.updated" }));
      }
      if (event.type === "session.input_audio_buffer.append") {
        assert.equal(Buffer.from(event.audio, "base64").length, 9600);
        audioChunks++;
        if (audioChunks === 1) {
          socket.send(JSON.stringify({ type: "session.output_transcript.delta", delta: "Olá." }));
          socket.send(JSON.stringify({ type: "session.output_audio.delta", delta: Buffer.alloc(480).toString("base64") }));
        }
      }
      if (event.type === "session.close") socket.send(JSON.stringify({ type: "session.closed" }));
    });
  });

  async function* chunks() {
    yield { pcm: Buffer.alloc(9600), t_ms: 0 };
    yield { pcm: Buffer.alloc(9600), t_ms: 200 };
  }

  const captions = [];
  const voice = [];
  try {
    const result = await translateAudio({
      chunks: chunks(), sampleRate: 24000, apiKey: "test-key", targetLanguage: "pt",
      endpoint: `ws://127.0.0.1:${server.address().port}`,
      onCaption: (line) => captions.push(line),
      onAudio: ({ pcm }) => voice.push(pcm),
    });
    assert.equal(targetLanguage, "pt");
    assert.equal(audioChunks, 2);
    assert.equal(result.translatedText, "Olá.");
    assert.deepEqual(captions.map(({ text }) => text), ["Olá."]);
    assert.equal(Buffer.concat(voice).length, 480);
    assert.equal(result.audioBytes, 480);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("reports a rejected translation session", async () => {
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await once(server, "listening");
  server.on("connection", (socket) => {
    socket.on("message", () => socket.send(JSON.stringify({ type: "error", error: { message: "unsupported language" } })));
  });
  try {
    await assert.rejects(translateAudio({
      chunks: [], sampleRate: 24000, apiKey: "test-key", targetLanguage: "xx",
      endpoint: `ws://127.0.0.1:${server.address().port}`,
    }), /unsupported language/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("flushes an unpunctuated caption before the provider closes", async () => {
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await once(server, "listening");
  server.on("connection", (socket) => {
    socket.on("message", (raw) => {
      const event = JSON.parse(raw.toString());
      if (event.type === "session.update") socket.send(JSON.stringify({ type: "session.updated" }));
      if (event.type === "session.input_audio_buffer.append") {
        socket.send(JSON.stringify({ type: "session.output_transcript.delta", delta: "Hello there" }));
      }
      if (event.type === "session.close") {
        setTimeout(() => socket.send(JSON.stringify({ type: "session.closed" })), 150);
      }
    });
  });
  async function* chunks() {
    yield { pcm: Buffer.alloc(4), t_ms: 0 };
  }
  const captions = [];
  try {
    await translateAudio({ chunks: chunks(), sampleRate: 24000, apiKey: "test-key",
      targetLanguage: "pt", endpoint: `ws://127.0.0.1:${server.address().port}`,
      captionFlushMs: 20, onCaption: ({ text }) => captions.push(text) });
    assert.deepEqual(captions, ["Hello", "there"]);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
