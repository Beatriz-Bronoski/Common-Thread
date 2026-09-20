# A2 recorded audio test

Person 1B replays two FLEURS recordings to validate two independent paths. Deepgram Flux transcribes the source audio and detects its language. OpenAI Realtime Translation consumes audio directly and returns translated captions and speech. Neither path changes Person 1A's meeting record or Muse finalization.

The WAV reader yields timed PCM16 chunks with `t_ms`. The original 16 kHz recordings go unchanged to Deepgram. For OpenAI's WebSocket, the recorded source is resampled to 24 kHz and replayed in 200 ms chunks. Both provider functions accept audio chunks; Person 1A's future 24 kHz `room_audio` can replace the recorded source.

## Run

From this directory, with Node.js 20 or later:

```powershell
npm install
npm run check
npm test
$env:DEEPGRAM_API_KEY = "your-key"
npm run transcribe
$env:OPENAI_API_KEY = "your-key"
npm run translate
```

`npm run check` and `npm test` require no API keys or paid calls. `npm run transcribe` runs both files through Deepgram. `npm run translate` sends only the English file to OpenAI, targeting Portuguese, to limit paid use. To test the other direction, run `npm run translate -- pt_br_0041 en`. The provider target language is configurable; only English and Portuguese are prototype test languages.

The translation test saves `results/<sample>-<target>.translation.json` with `caption.line`, `translation.status`, and timing data. When voice is returned, it also saves a playable WAV. `received_ms` follows the recorded source clock. For this file test, `measured_lag_ms` uses the last caption's arrival after the WAV ends; it is a proxy, because file end may not equal speech end. The JSON also records the first and last caption/audio arrival times. A live room source will need host-clock and speech-end timestamps for accurate per-utterance latency. OpenAI emits text and audio deltas while source audio arrives, and the client waits for `session.closed` before saving the output. See the [official OpenAI Realtime Translation guide](https://developers.openai.com/api/docs/guides/realtime-translation).

Flux detects the spoken language automatically: no `language_hint` is set. The WAV is sent in 80 ms chunks at playback speed. A short silence follows each file so Flux can finalize the last turn, following the approach in [Deepgram's flux-polyglot example](https://github.com/dg-coreylweathers/flux-polyglot). The API key stays in the local environment and is never included in the repository.

## Test audio

The two WAV files are original 16 kHz FLEURS test recordings redistributed as individual files by [FluidInference/fleurs](https://huggingface.co/datasets/FluidInference/fleurs). Reference transcripts and exact file URLs are in `fixtures/manifest.json`. FLEURS is licensed under [CC BY 4.0](https://huggingface.co/datasets/google/fleurs). Credit: Conneau et al., *FLEURS: Few-shot Learning Evaluation of Universal Representations of Speech* (2022).

Several candidate clips were nearly silent and were rejected. The selected English and Portuguese clips are 5.36 s and 6.96 s long, have RMS levels of 0.104 and 0.131 respectively, and contain no clipped samples. These are signal checks, not a human listening assessment.

These are short, single-speaker read sentences. They validate file playback and API wiring, not natural meeting speech, overlapping voices, or live latency. A bilingual listener must check meaning and whether Portuguese output sounds Brazilian. Setting the provider language to `pt` alone does not prove pt-BR quality. Other target languages can be requested, but provider support must be checked. No real OpenAI translation has been run yet because no API key was available in this environment.
