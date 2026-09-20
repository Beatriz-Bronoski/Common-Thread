# CommonThread: Muse Spark finalize service

After the meeting, Person 1A hands over the finalized utterances. This service asks **Muse Spark** to
translate each one with context and to audit its own work, then hands back translations plus flags.
Those go into `final_session.json` for Person 2, so reports can be checked against what was actually said.

## Read this first: what has and has not been tested

- **Tested (19 tests):** everything except Meta itself. The tests run against a fake
  `/chat/completions` endpoint that mimics the request shape we send. They cover windowing,
  repair of missing items, parameter fallback, rate limits, fenced JSON, prompt-injection handling,
  the privacy guard, caption alignment, the HTTP endpoint, and a real `RecordSession.finalize` from 1A.
  I broke the code on purpose in four places to confirm the tests catch it.
- **Not tested:** the real `api.meta.ai`. The environment this was built in could not reach it.
- **Not read first-hand:** Meta's own chat-completions parameter reference and rate-limit pages. The facts used
  (base URL `https://api.meta.ai/v1`, Bearer `MODEL_API_KEY`, `/chat/completions`, structured output through
  `response_format`, `reasoning_effort` minimal..xhigh, developer message preferred, reasoning tokens billed and
  counted toward the output cap) come from Meta's developer blog and third-party provider docs. Because of that, the client
  **lets Meta reject any optional parameter**: on a 400 it drops the one named in the error, remembers that,
  and lists it under "Parameters Meta rejected" so you can see what the real API refused.

## Setup

```bash
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env       # paste your key into .env; never commit it or paste it into chat
```

## Do these three things first

```bash
python -m spark.cli smoke                      # 1. key, model, structured output. Prints the raw result
python -m spark.cli translate --in contracts/example_final_session.json \
       --targets pt --report review.md         # 2. real Portuguese on the demo transcript
# 3. give review.md to a Portuguese speaker on the team: is the meaning right? do the flags make sense?
```

The `smoke` output also shows token usage (reasoning tokens count) and any parameter Meta refused.
If `smoke` says `AUTH FAILED`, check the key and that you are in a region with access (US-only public preview as announced).

## Model and privacy

- Default model: **`muse-spark-1.3`**. The `-contributor` tier is cheaper but permits Meta to use your prompts
  and completions to train future models. Meeting transcripts are private, so the client **refuses it** unless you
  pass `allow_training_on_data=True`.
- The transcript leaves your machine. Read Meta's data-use terms for the standard tier before recording other people, and keep the
  consent banner in the UI.

## How it plugs in

**Same Python process as 1A (simplest):**

```python
from spark.client import SparkClient
from spark.service import FinalizeService

service = FinalizeService(SparkClient(api_key))
path = await session.finalize(service)          # 1A awaits it; failure just means no translations
```

**Any other language (Person 1B's server is Node, say):** `python -m spark.cli serve --port 8787`, then
`POST http://127.0.0.1:8787/finalize` with the Contract 4 request, and `GET /health`.

**On an existing file:** `python -m spark.cli translate --in final_session.json --targets pt`
writes `final_session.translated.json` (validated against `contracts/person2_input.schema.json`) and an optional review sheet.

## Contract 4

```json
request:  {"session_id": "ct_session_002", "target_languages": ["pt"],
           "utterances": [{"utterance_id": "utt_003", "speaker_name": "Lily", "original_language": "en",
                           "text": "...", "start_seconds": 15.0, "end_seconds": 23.6}],
           "glossary": ["CommonThread", "Ana"],                       optional: kept verbatim
           "live_captions_heard": [{"line_id": "c_0031", "target_language": "pt",
                                    "text": "...", "received_seconds": 45.9}],   optional
           "caption_lag_seconds": 1.8}                                optional: Person 1B's measured lag; default 2.0

response: {"translations": [{"utterance_id": "utt_003", "target_language": "pt", "text": "...",
                             "flags": [{"type": "number", "note": "..."}]}],
           "warnings": [...], "usage": {...}, "model": "muse-spark-1.3", "notes": [...]}
```

Flag types match Person 2's schema: `name_or_term`, `number`, `meaning_drift`, `other`.
Utterances already in the target language are skipped (nothing to translate). Anything the model fails to return is
listed in `warnings` and left out, never guessed.

## What the audit does

Two layers, so a single model mistake cannot slip through unnoticed:

1. **The model audits itself.** It flags unclear names, ambiguous figures, judgment calls that could change the meaning,
   and where what the listener heard live differs from the clean translation. It is told to keep hedges as hedges
   ("might" must not become "will"), which matters because Person 2 separates proposals from decisions.
2. **Automatic checks that do not trust the model:** numbers compared between source and translation (1,000 = 1.000), glossary
   names and terms that must appear verbatim, an "untranslated" check, and a length-ratio check for omissions or additions.

Limits: spelled-out numbers ("three") are not compared. "Heard live" is aligned by time (captions trail speech by about
`caption_lag_seconds`), so a short utterance can slip to its neighbour; the model is told to ignore a clear mismatch. The
audit is a reviewer aid, not proof. Have a bilingual teammate read `review.md` for the demo sentences.

## Cost and speed

Long meetings are split into windows of 20 utterances (4 earlier ones as read-only context) and up to 3 run at once.
`reasoning_effort` defaults to `low`. Pick another with `--effort minimal|low|medium|high|xhigh`. Reasoning tokens are billed as output and
count toward the cap, so the client starts at 8,000 and doubles once if a reply comes back empty. On a 429 it honors `Retry-After`.
I did not read Meta's current prices or rate limits; watch the token usage that every run prints.

## Reuse for Person 2

`SparkClient.chat_json(developer_prompt, user_payload, json_schema, name)` already handles retries, fallback, and JSON
parsing. Person 2's Fact Extractor, Template Writer, and Verifier can call it directly.

## Layout

```
spark/client.py    HTTP client: retries, parameter fallback, JSON parsing, privacy guard
spark/prompts.py   developer prompt + output schema
spark/audit.py     number/name/length checks, live-caption alignment
spark/service.py   windows, repair passes, merge (the Contract 4 implementation)
spark/report.py    markdown review sheet
spark/cli.py       smoke | translate | serve
contracts/         person2_input.schema.json + example session
tests/             fake Meta endpoint + 19 tests   (python -m pytest)
```
