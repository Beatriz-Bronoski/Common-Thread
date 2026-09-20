import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";

import WebSocket from "ws";

import { createRelayServer, encodeRoomAudioFrame } from "../src/relay-server.js";

function watch(socket) {
  const messages = [];
  const waiting = [];
  socket.on("message", (raw) => {
    const event = JSON.parse(raw.toString());
    messages.push(event);
    for (const waiter of [...waiting]) {
      if (waiter.predicate(event)) {
        clearTimeout(waiter.timeout);
        waiting.splice(waiting.indexOf(waiter), 1);
        waiter.resolve(event);
      }
    }
  });
  return {
    messages,
    until(predicate) {
      const existing = messages.find(predicate);
      if (existing) return Promise.resolve(existing);
      return new Promise((resolve, reject) => {
        const waiter = { predicate, resolve };
        waiter.timeout = setTimeout(() => reject(new Error("Timed out waiting for relay event")), 2000);
        waiting.push(waiter);
      });
    },
  };
}

test("relay accepts room_audio and streams captions, audio, and status", async () => {
  const translator = async ({ chunks, onCaption, onAudio, clockMs }) => {
    for await (const frame of chunks) {
      assert.equal(frame.t_ms, 0);
    }
    onCaption({ text: "Olá.", received_ms: clockMs() });
    onAudio({ pcm: Buffer.alloc(480), received_ms: clockMs(), sampleRate: 24000, channels: 1 });
  };
  const relay = createRelayServer({ adminToken: "test-admin", translator, maxSessions: 1 });
  const address = await relay.listen({ port: 0 });
  const http = `http://127.0.0.1:${address.port}`;
  const ws = `ws://127.0.0.1:${address.port}`;
  try {
    const rejected = await fetch(`${http}/sessions`, { method: "POST" });
    assert.equal(rejected.status, 401);

    const created = await fetch(`${http}/sessions`, { method: "POST",
      headers: { authorization: "Bearer test-admin", "content-type": "application/json" },
      body: JSON.stringify({ target_language: "pt" }) });
    assert.equal(created.status, 201);
    const session = await created.json();
    const listener = new WebSocket(`${ws}${session.listen_path}?language=pt&token=${session.listener_token}`);
    await once(listener, "open");
    const output = watch(listener);
    const source = new WebSocket(`${ws}${session.source_path}?token=${session.source_token}`);
    await once(source, "open");
    const sourceOutput = watch(source);
    source.send(encodeRoomAudioFrame({ pcm: Buffer.alloc(9600), t_ms: 0 }));
    source.send(JSON.stringify({ type: "source.speech_end", end_ms: 0 }));
    source.send(JSON.stringify({ type: "source.end" }));
    await sourceOutput.until((event) => event.type === "source.complete");
    await output.until((event) => event.type === "translation.complete");

    assert.equal(output.messages.find((event) => event.type === "caption.line")?.text, "Olá.");
    const audio = output.messages.find((event) => event.type === "translation.audio.chunk");
    assert.equal(audio.sequence, 1);
    assert.equal(Buffer.from(audio.pcm_base64, "base64").length, 480);
    assert.equal(output.messages.findLast((event) => event.type === "translation.status")?.state, "ok");

    const captions = await fetch(`${http}/sessions/${session.session_id}/captions`,
      { headers: { authorization: `Bearer ${session.source_token}` } });
    assert.equal((await captions.json()).captions.length, 1);
    const metrics = await fetch(`${http}/sessions/${session.session_id}/metrics`,
      { headers: { authorization: `Bearer ${session.source_token}` } });
    assert.deepEqual((await metrics.json()).latency_samples.map((item) => item.kind), ["caption", "audio"]);
    const next = await fetch(`${http}/sessions`, { method: "POST",
      headers: { authorization: "Bearer test-admin", "content-type": "application/json" },
      body: JSON.stringify({ target_language: "en" }) });
    assert.equal(next.status, 201);
    source.close();
    listener.close();
  } finally {
    await relay.close();
  }
});
