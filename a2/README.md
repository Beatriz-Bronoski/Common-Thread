# A2 recorded audio test

This first A2 milestone replays two FLEURS recordings through Deepgram Flux and saves the completed transcript turns. It does not translate, generate speech, identify speakers, or change Person 1A's record.

The WAV reader yields timed PCM16 chunks with `t_ms`. The Deepgram function consumes those chunks without knowing whether they came from a file. Later, Person 1A's `room_audio` can replace the reader. Both 16 kHz (original FLEURS files) and 24 kHz (the planned `room_audio` contract) are supported; the source rate is passed to Deepgram, so the test audio is not resampled.

## Run

From this directory, with Node.js 20 or later:

```powershell
npm install
npm run check
$env:DEEPGRAM_API_KEY = "your-key"
npm run transcribe
```

To run one file: `npm run transcribe -- en_us_0018` or `npm run transcribe -- pt_br_0041`. The transcripts are saved in ignored `results/*.json` files. `npm run check` only validates the WAV files and requires no API key.

Flux detects the spoken language automatically: no `language_hint` is set. The WAV is sent in 80 ms chunks at playback speed. A short silence follows each file so Flux can finalize the last turn, following the approach in [Deepgram's flux-polyglot example](https://github.com/dg-coreylweathers/flux-polyglot). The API key stays in the local environment and is never included in the repository.

## Test audio

The two WAV files are original 16 kHz FLEURS test recordings redistributed as individual files by [FluidInference/fleurs](https://huggingface.co/datasets/FluidInference/fleurs). Reference transcripts and exact file URLs are in `fixtures/manifest.json`. FLEURS is licensed under [CC BY 4.0](https://huggingface.co/datasets/google/fleurs). Credit: Conneau et al., *FLEURS: Few-shot Learning Evaluation of Universal Representations of Speech* (2022).

Several candidate clips were nearly silent and were rejected. The selected English and Portuguese clips are 5.36 s and 6.96 s long, have RMS levels of 0.104 and 0.131 respectively, and contain no clipped samples. These are signal checks, not a human listening assessment.

These are short, single-speaker read sentences. They validate file playback, English/Portuguese detection, and transcription. They do not validate natural meeting speech, overlapping voices, translation quality, or live latency. Reported `received_ms` is measured from the start of file replay; it includes network and processing delay.
