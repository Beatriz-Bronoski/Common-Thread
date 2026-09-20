import { randomUUID, randomBytes, timingSafeEqual } from "node:crypto";

import { AudioQueue } from "./audio-queue.js";
import { translateAudio } from "./openai-translation.js";

function newToken() {
  return randomBytes(24).toString("base64url");
}

export function tokenMatches(actual, expected) {
  if (typeof actual !== "string" || typeof expected !== "string") return false;
  const a = Buffer.from(actual);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function containsSpeech(pcm) {
  for (let offset = 0; offset < pcm.length; offset += 32) {
    if (Math.abs(pcm.readInt16LE(offset)) > 1200) return true;
  }
  return false;
}

export class RelaySession {
  constructor({ targetLanguages, apiKey, translator = translateAudio,
    maxSessionMs = 15 * 60_000, stallMs = 8000 }) {
    if (!Array.isArray(targetLanguages) || !targetLanguages.length ||
        targetLanguages.some((language) => !/^[a-z]{2,3}(?:-[A-Za-z]{2,4})?$/.test(language))) {
      throw new Error("At least one valid target language is required");
    }
    this.id = randomUUID();
    this.sourceToken = newToken();
    this.listenerToken = newToken();
    this.targetLanguages = [...new Set(targetLanguages)];
    this.apiKey = apiKey;
    this.translator = translator;
    this.maxSessionMs = maxSessionMs;
    this.stallMs = stallMs;
    this.listeners = new Map(this.targetLanguages.map((language) => [language, new Set()]));
    this.pipelines = new Map();
    this.captions = [];
    this.latencySamples = [];
    this.sourceStarted = false;
    this.sourceEnded = false;
    this.aborted = false;
    this.finished = false;
    this.lastSourceMs = -1;
    this.clockOrigin = null;
    this.timer = null;
    this.completion = null;
  }

  subscribe(language, send) {
    const listeners = this.listeners.get(language);
    if (!listeners) throw new Error("This language is not configured for the session");
    listeners.add(send);
    send({ type: "session.ready", session_id: this.id, target_language: language,
      audio_encoding: "pcm16", source_sample_rate: 24000 });
    const status = this.pipelines.get(language)?.status;
    if (status) send(status);
    return () => listeners.delete(send);
  }

  publish(language, event) {
    for (const send of this.listeners.get(language) ?? []) {
      try { send(event); } catch { this.listeners.get(language).delete(send); }
    }
  }

  setStatus(language, state, lag = null) {
    const pipeline = this.pipelines.get(language);
    if (!pipeline) return;
    const event = { type: "translation.status", target_language: language,
      state, measured_lag_ms: lag };
    if (pipeline.status?.state === state && pipeline.status.measured_lag_ms === lag) return;
    pipeline.status = event;
    this.publish(language, event);
  }

  startSource() {
    if (this.sourceStarted) throw new Error("The source is already connected");
    this.sourceStarted = true;
    this.timer = setTimeout(() => this.abort(new Error("Session duration limit reached")), this.maxSessionMs);

    const completions = [];
    for (const language of this.targetLanguages) {
      const queue = new AudioQueue();
      const pipeline = { queue, controller: new AbortController(), sequence: 0,
        captionCount: 0, audioCount: 0, status: null,
        pendingSpeechEndMs: null, captionLagMs: null, audioLagMs: null,
        failed: false, failureReported: false, stallTimer: null };
      this.pipelines.set(language, pipeline);
      this.setStatus(language, "degraded");
      const outputReceived = () => {
        clearTimeout(pipeline.stallTimer);
        pipeline.stallTimer = null;
      };
      pipeline.fail = (error) => {
        if (pipeline.failureReported) return;
        pipeline.failureReported = true;
        pipeline.failed = true;
        outputReceived();
        pipeline.queue.fail(error);
        this.setStatus(language, pipeline.captionCount || pipeline.audioCount ? "degraded" : "down",
          pipeline.audioLagMs ?? pipeline.captionLagMs);
        this.publish(language, { type: "translation.error", target_language: language,
          message: error.message });
      };
      const completion = Promise.resolve().then(() => this.translator({
        chunks: queue, sampleRate: 24000, apiKey: this.apiKey, targetLanguage: language,
        signal: pipeline.controller.signal,
        clockMs: () => this.clockMs(),
        onCaption: ({ text, received_ms }) => {
          if (pipeline.failed) return;
          outputReceived();
          const event = { type: "caption.line", line_id: `c_${String(this.captions.length + 1).padStart(4, "0")}`,
            target_language: language, text, received_ms };
          this.captions.push(event);
          pipeline.captionCount++;
          this.publish(language, event);
          this.recordLatency(language, pipeline, "caption", received_ms);
          this.setStatus(language, pipeline.audioCount ? "ok" : "degraded",
            pipeline.audioLagMs ?? pipeline.captionLagMs);
        },
        onAudio: ({ pcm, received_ms, sampleRate = 24000, channels = 1 }) => {
          if (pipeline.failed || !Buffer.isBuffer(pcm) || !pcm.length) return;
          outputReceived();
          pipeline.audioCount++;
          this.publish(language, { type: "translation.audio.chunk", target_language: language,
            sequence: ++pipeline.sequence, received_ms, sample_rate: sampleRate,
            channels, pcm_base64: pcm.toString("base64") });
          this.recordLatency(language, pipeline, "audio", received_ms);
          this.setStatus(language, pipeline.captionCount ? "ok" : "degraded",
            pipeline.audioLagMs ?? pipeline.captionLagMs);
        },
      })).then(() => {
        outputReceived();
        if (pipeline.failed) return;
        this.setStatus(language, pipeline.captionCount && pipeline.audioCount ? "ok" : "degraded",
          pipeline.audioLagMs ?? pipeline.captionLagMs);
        this.publish(language, { type: "translation.complete", target_language: language });
      }).catch((error) => {
        pipeline.fail(error);
      });
      completions.push(completion);
    }
    this.completion = Promise.all(completions).finally(() => {
      if (!this.sourceEnded) this.abort(new Error("All translation pipelines stopped"));
      clearTimeout(this.timer);
      this.finished = true;
    });
    return this.completion;
  }

  clockMs() {
    return this.clockOrigin == null ? 0 : Math.max(0, Math.round(performance.now() - this.clockOrigin));
  }

  pushAudio({ pcm, t_ms }) {
    if (!this.sourceStarted || this.sourceEnded) throw new Error("The audio source is not active");
    if (!Buffer.isBuffer(pcm) || !pcm.length || pcm.length % 2) {
      throw new Error("Audio chunks must contain nonempty PCM16 samples");
    }
    if (!Number.isSafeInteger(t_ms) || t_ms < 0 || t_ms <= this.lastSourceMs) {
      throw new Error("Audio timestamps must increase in host-clock milliseconds");
    }
    if (this.clockOrigin == null) this.clockOrigin = performance.now() - t_ms;
    this.lastSourceMs = t_ms;
    const speech = containsSpeech(pcm);
    for (const [language, pipeline] of this.pipelines) {
      if (pipeline.failed) continue;
      try {
        pipeline.queue.push({ pcm, t_ms });
      } catch (error) {
        pipeline.fail(error);
        pipeline.controller.abort();
        continue;
      }
      if (speech && !pipeline.stallTimer) {
        pipeline.stallTimer = setTimeout(() => {
          pipeline.stallTimer = null;
          if (!this.sourceEnded && !pipeline.failed) {
            this.setStatus(language, "degraded", pipeline.audioLagMs ?? pipeline.captionLagMs);
          }
        }, this.stallMs);
        pipeline.stallTimer.unref?.();
      }
    }
  }

  markSpeechEnd(endMs) {
    if (!this.sourceStarted || this.sourceEnded || !Number.isSafeInteger(endMs) || endMs < 0 ||
        endMs > this.lastSourceMs) throw new Error("Invalid speech end timestamp");
    for (const pipeline of this.pipelines.values()) {
      pipeline.pendingSpeechEndMs = endMs;
      pipeline.captionLagMs = null;
      pipeline.audioLagMs = null;
    }
  }

  recordLatency(language, pipeline, kind, receivedMs) {
    const endMs = pipeline.pendingSpeechEndMs;
    const key = kind === "audio" ? "audioLagMs" : "captionLagMs";
    if (endMs == null || pipeline[key] != null || receivedMs < endMs) return;
    pipeline[key] = receivedMs - endMs;
    this.latencySamples.push({ target_language: language, kind, speech_end_ms: endMs,
      output_received_ms: receivedMs, lag_ms: pipeline[key],
      basis: "first_source_frame_clock_estimate" });
  }

  async endSource() {
    if (!this.sourceStarted || this.sourceEnded) return this.completion;
    this.sourceEnded = true;
    for (const pipeline of this.pipelines.values()) {
      clearTimeout(pipeline.stallTimer);
      pipeline.queue.close();
    }
    await this.completion;
    return this.completion;
  }

  abort(error = new Error("Audio source disconnected")) {
    if (!this.sourceStarted || this.aborted || this.finished) return;
    this.aborted = true;
    this.sourceEnded = true;
    clearTimeout(this.timer);
    for (const pipeline of this.pipelines.values()) {
      clearTimeout(pipeline.stallTimer);
      pipeline.controller.abort();
      pipeline.queue.fail(error);
    }
  }
}
