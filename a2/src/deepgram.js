import { setTimeout as delay } from "node:timers/promises";
import { DeepgramClient } from "@deepgram/sdk";

export async function transcribeAudio({ sampleRate, chunks, apiKey, onTurn }) {
  const client = new DeepgramClient({ apiKey });
  const stream = await client.listen.v2.connect({
    model: "flux-general-multi",
    encoding: "linear16",
    sample_rate: sampleRate,
    eot_timeout_ms: 500,
    reconnectAttempts: 0,
    connectionTimeoutInSeconds: 10,
  });

  const turns = [];
  let started;
  let failure;
  let done = false;

  stream.on("message", (message) => {
    if (message.type === "FatalError") {
      failure = new Error(message.description ?? "Deepgram failed");
    }
    if (message.type !== "TurnInfo" || message.event !== "EndOfTurn") return;
    const text = message.transcript?.trim();
    if (!text) return;
    const turn = {
      text,
      languages: message.languages ?? [],
      received_ms: Math.round(performance.now() - started),
    };
    turns.push(turn);
    onTurn?.(turn);
  });
  stream.on("error", (error) => { failure = error; });
  stream.on("close", () => {
    if (!done) failure ??= new Error("Deepgram closed before the recording ended");
  });

  stream.connect();
  try {
    await stream.waitForOpen();
    started = performance.now();
    for await (const { pcm } of chunks) {
      if (failure) throw failure;
      stream.sendMedia(pcm);
    }
    await delay(400);
    if (failure) throw failure;
    if (!turns.length) throw new Error("Deepgram returned no completed turns");
    return turns;
  } finally {
    done = true;
    stream.close();
  }
}
