# A2 listening relay

Person 1B replays two FLEURS recordings to validate two independent paths. Deepgram Flux transcribes the source audio and detects its language. OpenAI Realtime Translation consumes audio directly and returns translated captions and speech. Neither path changes Person 1A's meeting record or Muse finalization.

The WAV reader yields timed PCM16 chunks with `t_ms`. The original 16 kHz recordings go unchanged to Deepgram. For OpenAI's WebSocket, the recorded source is resampled to 24 kHz and replayed in 200 ms chunks. Both provider functions accept audio chunks; Person 1A's future 24 kHz `room_audio` can replace the recorded source.

## Part 3: session relay

The Node.js relay receives `room_audio`, keeps the OpenAI API key on the server, and publishes translated captions, PCM16 speech, and status to consumers such as Person 3's UI. It does not capture the microphone, render a listener page, identify speakers, use Muse, or write Person 1A's final meeting JSON. Deepgram remains an independent transcription and language-detection test; its output does not block or feed OpenAI translation.

Set `RELAY_ADMIN_TOKEN` in the local `.env` file. Start the relay without sending any paid audio:

```powershell
npm run relay
```

`RELAY_HOST` defaults to `127.0.0.1` and `RELAY_PORT` to `8788`. A separate terminal can replay the English WAV through the actual relay protocol, which **does** make a paid OpenAI call:

```powershell
npm run relay:replay
```

The replay saves a JSON event log and, when speech is returned, a WAV under `results/`. Run `npm test` first for a fully simulated, free validation. The relay has not yet been tested against the real OpenAI API in this environment.

### Relay protocol for Person 1A and Person 3

- `POST /sessions` with `Authorization: Bearer <RELAY_ADMIN_TOKEN>` and `{"target_language":"pt"}` creates a session. The response includes `session_id`, separate source/listener tokens, and WebSocket paths. Creating a session alone makes no OpenAI call. One OpenAI session starts per configured target language when the source connects. Multiple listeners of the same language receive the same output.
- Person 1A connects to `/sessions/{id}/source?token=<source_token>`. Each binary WebSocket message contains an unsigned 64-bit little-endian host `t_ms` followed by mono PCM16 at 24 kHz. Timestamps must increase. Send silence between phrases. Send `{"type":"source.end"}` only when the source ends; the relay then drains the provider output before replying with `source.complete`.
- The optional `{"type":"source.speech_end","end_ms":1234}` marks a known speech end for latency sampling. It is an extension for measurement, not part of the original `room_audio` contract. Until Person 1A supplies reliable speech-end times, `measured_lag_ms` may be `null`.
- Person 3 connects to `/sessions/{id}/listen?token=<listener_token>&language=pt`. The relay sends `session.ready`, `caption.line`, `translation.audio.chunk`, `translation.status`, and `translation.complete` or `translation.error`. `translation.audio.chunk` carries `sequence`, `received_ms`, `sample_rate`, `channels`, and base64 PCM16 in `pcm_base64`. Person 3 owns decoding, playback, headphone controls, and the listener page.
- The source token can read `GET /sessions/{id}/captions` so Person 1A can log the captions actually delivered. It can also read `GET /sessions/{id}/metrics`, and `DELETE /sessions/{id}` ends the session. Tokens are required; neither provider key is transmitted to clients.

The original handoff defines `caption.line` and `translation.status`, but not the audio transport. The `translation.audio.chunk` envelope above is the A2 proposal to agree with Person 3 before integration. The relay bounds incoming audio and outgoing listener buffers rather than silently building a large delay. A source disconnect marks the current translation as unavailable; a new session is required to resume. Late listeners receive output from the point they join.

The status starts as `degraded` while provider output is pending, becomes `ok` after both captions and audio arrive, and becomes `down` if a language fails without output. If sampled non-silent source audio receives no new provider output for eight seconds, that language returns to `degraded`. Each language has its own bounded input queue; a stalled language does not stop the others. The relay allows eight active sessions by default. Unstarted sessions expire after five minutes; completed sessions remain available for caption and metric retrieval for 30 minutes, or until deleted by the host.

`received_ms` uses the first source frame as a host-clock alignment estimate. Network transit time is unknown, so the latency samples in `/metrics` are estimates until the host and relay clocks are synchronized. The relay never presents this estimate as exact headphone playback time.

## Run

From this directory, with Node.js 20.6 or later, create a local `.env` file with `DEEPGRAM_API_KEY`, `OPENAI_API_KEY`, and a random `RELAY_ADMIN_TOKEN`. Git ignores this file. Keep the keys on the server side and never add them to source code or client-side apps.

```powershell
npm install
npm run check
npm test
npm run transcribe
npm run translate
```

`npm run check` and `npm test` require no API keys or paid calls. `npm run transcribe` runs both files through Deepgram. `npm run translate` sends only the English file to OpenAI, targeting Portuguese, to limit paid use. To test the other direction, run `npm run translate -- pt_br_0041 en`. The provider target language is configurable; only English and Portuguese are prototype test languages.

The translation test saves `results/<sample>-<target>.translation.json` with `caption.line`, `translation.status`, and timing data. When voice is returned, it also saves a playable WAV. `received_ms` follows the recorded source clock. For this file test, `measured_lag_ms` uses the last caption's arrival after the WAV ends; it is a proxy, because file end may not equal speech end. The JSON also records the first and last caption/audio arrival times. A live room source will need host-clock and speech-end timestamps for accurate per-utterance latency. OpenAI emits text and audio deltas while source audio arrives, and the client waits for `session.closed` before saving the output. See the [official OpenAI Realtime Translation guide](https://developers.openai.com/api/docs/guides/realtime-translation).

Flux detects the spoken language automatically: no `language_hint` is set. The WAV is sent in 80 ms chunks at playback speed. A short silence follows each file so Flux can finalize the last turn, following the approach in [Deepgram's flux-polyglot example](https://github.com/dg-coreylweathers/flux-polyglot). The API key stays in the local environment and is never included in the repository.

## Test audio

The two WAV files are original 16 kHz FLEURS test recordings redistributed as individual files by [FluidInference/fleurs](https://huggingface.co/datasets/FluidInference/fleurs). Reference transcripts and exact file URLs are in `fixtures/manifest.json`. FLEURS is licensed under [CC BY 4.0](https://huggingface.co/datasets/google/fleurs). Credit: Conneau et al., *FLEURS: Few-shot Learning Evaluation of Universal Representations of Speech* (2022).

Several candidate clips were nearly silent and were rejected. The selected English and Portuguese clips are 5.36 s and 6.96 s long, have RMS levels of 0.104 and 0.131 respectively, and contain no clipped samples. These are signal checks, not a human listening assessment.

These are short, single-speaker read sentences. They validate file playback and API wiring, not natural meeting speech, overlapping voices, or live latency. A bilingual listener must check meaning and whether Portuguese output sounds Brazilian. Setting the provider language to `pt` alone does not prove pt-BR quality. Other target languages can be requested, but provider support must be checked. No real OpenAI translation has been run yet because no API key was available in this environment.
