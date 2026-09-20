import WebSocket from "ws";

const ENDPOINT = "wss://api.openai.com/v1/realtime/translations?model=gpt-realtime-translate";

// Audio chunks come from a recorded file now and room_audio later.
export function translateAudio({
  chunks, sampleRate, apiKey, targetLanguage, onTextDelta, onCaption, onAudio, clockMs, endpoint = ENDPOINT,
}) {
  if (sampleRate !== 24000) throw new Error("OpenAI translation requires 24 kHz PCM16 audio");
  if (!apiKey) throw new Error("Set OPENAI_API_KEY before translating audio");
  if (!targetLanguage) throw new Error("Set a target language");

  return new Promise((resolve, reject) => {
    const socket = new WebSocket(endpoint, { headers: { Authorization: `Bearer ${apiKey}` } });
    let finished = false;
    let sending = false;
    let clockOrigin;
    let translatedText = "";
    let pendingCaption = "";
    let firstCaptionMs;
    let firstAudioMs;
    let lastAudioMs;
    let audioBytes = 0;
    let audioFormat = { sampleRate: 24000, channels: 1 };
    let timeout = setTimeout(() => fail(new Error("OpenAI connection timed out")), 10000);

    function receivedMs() {
      return Math.round(clockMs?.() ?? performance.now() - clockOrigin);
    }

    function fail(error) {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      reject(error);
      socket.terminate();
    }

    function emitCaption(text) {
      const line = text.trim();
      if (!line) return;
      const time = receivedMs();
      firstCaptionMs ??= time;
      onCaption?.({ text: line, received_ms: time });
    }

    function flushCompleteCaptions() {
      let boundary = /[.!?…](?=\s|$)|\n/.exec(pendingCaption);
      while (boundary) {
        const end = boundary.index + boundary[0].length;
        emitCaption(pendingCaption.slice(0, end));
        pendingCaption = pendingCaption.slice(end).trimStart();
        boundary = /[.!?…](?=\s|$)|\n/.exec(pendingCaption);
      }
    }

    async function sendAudio() {
      try {
        for await (const { pcm, t_ms } of chunks) {
          if (finished) return;
          clockOrigin ??= performance.now() - t_ms;
          socket.send(JSON.stringify({ type: "session.input_audio_buffer.append", audio: pcm.toString("base64") }));
        }
        if (finished) return;
        socket.send(JSON.stringify({ type: "session.close" }));
        timeout = setTimeout(() => fail(new Error("OpenAI did not finish the translation session")), 20000);
      } catch (error) {
        fail(error);
      }
    }

    socket.on("open", () => {
      clearTimeout(timeout);
      socket.send(JSON.stringify({ type: "session.update", session: { audio: { output: { language: targetLanguage } } } }));
      timeout = setTimeout(() => fail(new Error("OpenAI did not confirm the target language")), 10000);
    });

    socket.on("message", (data) => {
      if (finished) return;
      try {
        const event = JSON.parse(data.toString());
        if (event.type === "error") throw new Error(event.error?.message ?? "OpenAI translation failed");
        if (event.type === "session.updated" && !sending) {
          sending = true;
          clearTimeout(timeout);
          sendAudio();
        }
        if (event.type === "session.output_transcript.delta") {
          const delta = event.delta ?? "";
          translatedText += delta;
          pendingCaption += delta;
          onTextDelta?.({ text: delta, received_ms: receivedMs() });
          flushCompleteCaptions();
        }
        if (event.type === "session.output_audio.delta") {
          const pcm = Buffer.from(event.delta ?? "", "base64");
          if (pcm.length) {
            firstAudioMs ??= receivedMs();
            lastAudioMs = receivedMs();
            audioBytes += pcm.length;
            audioFormat = { sampleRate: event.sample_rate ?? audioFormat.sampleRate,
              channels: event.channels ?? audioFormat.channels };
            onAudio?.({ pcm, received_ms: receivedMs() });
          }
        }
        if (event.type === "session.closed") {
          emitCaption(pendingCaption);
          finished = true;
          clearTimeout(timeout);
          socket.close();
          resolve({ translatedText: translatedText.trim(), firstCaptionMs: firstCaptionMs ?? null,
            firstAudioMs: firstAudioMs ?? null, lastAudioMs: lastAudioMs ?? null, audioBytes, audioFormat });
        }
      } catch (error) {
        fail(error);
      }
    });

    socket.on("error", fail);
    socket.on("close", () => fail(new Error("OpenAI connection closed before session.closed")));
  });
}
