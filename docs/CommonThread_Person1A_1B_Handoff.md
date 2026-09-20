# CommonThread — Person 1A / 1B Handoff

> Historical design reference, retained for context. It may describe planned or superseded behavior. For implemented architecture, current UI, integration scope and verification, use [the current architecture](../ARCHITECTURE.md), [README](../README.md) and [integration status](INTEGRATION_STATUS.md).


**Person 1A: Capture and Record** · **Person 1B: Translate and Deliver**
Written September 19, 2026. Based on vendor announcements and docs, not on our own tests. Section 8 lists what to verify on day one.

---

## 1. The idea of the split

The room microphone feeds **two independent branches**. They share one audio stream and one clock, and nothing else.

- **Branch A (1A) builds the record.** Who said what and when, with an honest attribution status. Meta Muse Voice Transcribe.
- **Branch B (1B) builds the listening experience.** Translated speech and captions to each listener's headphones. OpenAI Realtime Translation.

If Branch B breaks, the record still works. If Branch A breaks, the listener still hears translation. Each person can build against fake data from the other.

---

## 2. Architecture

```text
                  HOST DEVICE (laptop or phone)
                        room microphone
                              │
                     AUDIO TAP  (1A)
            mono PCM16 @ 24 kHz + host clock (t_ms)
                              │
              ┌───────────────┴────────────────┐
              ▼                                ▼
   BRANCH A: RECORD (1A)            BRANCH B: LISTEN (1B)
   Meta Muse Voice Transcribe       Session server (relay, holds API keys)
   text + speaker labels                       │
   endpointing                      OpenAI gpt-realtime-translate
              │                     one session per listener language
   Enrollment: label → name                    │
   Recording saved to disk          translated audio + caption deltas
              │                                │
              │                     Listener devices + headphones
              │                                │
              └───────────────┬────────────────┘
                              ▼
                 END OF MEETING (1A finalizes)
       1A calls 1B's finalize service (Meta Muse Spark):
       clean per-utterance translation + audit flags
                              ▼
               Final session JSON → Person 2
```

**Why two providers.** Muse Voice Transcribe is speech-to-text only, and Muse Spark returns text only. Neither produces spoken audio. OpenAI's `gpt-realtime-translate` takes speech in and returns translated speech plus transcript text, with Portuguese as a supported output language. So Meta powers the record and the text intelligence, and OpenAI powers the live voice.

---

## 3. Who owns what

| | **1A: Capture and Record** | **1B: Translate and Deliver** |
|---|---|---|
| **Answers** | What happened? | Can the listener follow it live? |
| **Owns** | Host capture, audio tap, Muse Voice Transcribe client, speaker enrollment and name correction, recording to disk, transcript finalization, final session JSON | Session server, QR/link join, listener language selection, OpenAI translation sessions, audio relay to listeners, translated captions, status and failure signals, latency measurement, Muse Spark finalize service |
| **Provider** | Meta Model API (Muse Voice Transcribe) | OpenAI Realtime Translation; Meta Model API (Muse Spark) |
| **Does NOT own** | Translation, TTS, listener devices, UI | The microphone, diarization, speaker names, transcript truth |
| **Done when** | Host ends meeting, corrects two speaker names, final JSON matches Person 2's contract | One teammate speaks English, listener hears Portuguese at a measured, usable delay, tested in a noisy room |

Person 3 (UI) consumes events from both. Person 2 consumes only the final session JSON.

---

## 4. The seam: four contracts

Agree on these on day one. Everything else is private to each person.

**Clock rule:** the host device is the time authority. Every message carries `t_ms`, milliseconds since the host pressed Start.

### Contract 1: `room_audio` (1A → 1B)

Binary chunks of mono PCM16 at 24 kHz, each stamped with `t_ms`. 1B never touches the microphone.

### Contract 2: transcript events (1A → UI, 1B may read)

```json
{
  "type": "transcript.final",
  "utterance_id": "utt_007",
  "start_ms": 41200,
  "end_ms": 44800,
  "speaker_key": "s0:B",
  "participant_id": "speaker_002",
  "speaker_name": "Yash",
  "attribution_status": "confirmed",
  "text": "We should ship the dashboard first."
}
```

`type` is `transcript.partial` while speech is in progress and `transcript.final` once committed. `speaker_key` is Meta's per-session label (`s0:B` = label B in realtime session 0); it becomes a person through enrollment or manual correction. **Muse Voice Transcribe returns no confidence scores, so none are sent.** Use `attribution_status` (`confirmed`, `corrected`, `uncertain`, `unknown`). The working implementation and the full event list are in `commonthread_1a.zip` (see its README).

### Contract 3: live translation events (1B → UI, 1A logs them)

```json
{ "type": "caption.line", "line_id": "c_0031", "target_language": "pt",
  "text": "Devemos lançar o painel primeiro.", "received_ms": 45900 }

{ "type": "translation.status", "target_language": "pt",
  "state": "ok", "measured_lag_ms": 1800 }
```

`state` is `ok`, `degraded`, or `down`. Captions must keep working when audio does not. Caption lines carry `received_ms`, not utterance IDs, because the translation model streams text without knowing our utterance boundaries.

### Contract 4: finalize service (1A calls, 1B answers)

Request: the finalized utterances (each with its guessed `original_language` and `start_seconds`/`end_seconds`) and the target languages, plus optional `glossary` (names and terms to keep verbatim), `live_captions_heard`, and `caption_lag_seconds` (the lag 1B measured, default 2.0). The Muse Spark implementation is `commonthread_spark.zip`: in-process (`await session.finalize(service)`) or over HTTP (`python -m spark.cli serve`, `POST /finalize`).
Response, per utterance (extra keys such as `warnings` and `usage` are allowed and ignored by 1A):

```json
{
  "utterance_id": "utt_007",
  "target_language": "pt",
  "text": "Devemos lançar o painel primeiro.",
  "flags": [{ "type": "name_or_term", "note": "'dashboard' translated inconsistently" }]
}
```

**Live events versus the final JSON:** live events use milliseconds and raw speaker keys (`start_ms`, `s0:B`). The final session JSON that goes to Person 2 uses seconds (`start_seconds`, `end_seconds`) and participant IDs (`speaker_002`), as in the master brief. 1A converts at finalize. The exact final shape is in `person2_input.schema.json`.

1A puts this in the final JSON as the clean translation. What the listener actually heard is stored separately as `live_captions_heard`. That separation keeps the record honest: clean text for reports, evidence for what was delivered live.

---

## 5. Person 1A: Capture and Record

**Build order**

1. **Audio tap.** Mic → mono PCM16 24 kHz → one stream with a `t_ms` clock. Save the raw audio to disk from the first second.
2. **Muse Voice Transcribe over WebSocket.** Partial and final text, speaker labels, endpointing. Keep sending audio continuously, including silence. Settings such as language and keyword hints are fixed when the stream connects, so changing them means reconnecting.
3. **Keyword hints** for team and project names, and a language hint for English.
4. **Enrollment.** Before the meeting, each person says who they are ("Hi, I'm Ana, I'm working on the UI"). Map their speaker label to that name and let the host correct it. A canned prompt on screen is enough; a full voice agent is optional polish.
5. **Finalize.** Host stops recording, corrects names, flags unclear passages, then 1A calls Contract 4 and writes the final session JSON.

**Rules**
- Original text and translated text stay separate fields.
- Never show a speaker name as certain if attribution is only final after the meeting.
- Log every reconnect and drop in the record.

---

## 6. Person 1B: Translate and Deliver

**Build order**

1. **Session server.** Creates sessions, serves the join link and QR code, holds all API keys. Nothing secret reaches a browser.
2. **Listener join.** Opens on the listener's device, picks a language, prompts for headphones.
3. **Translation sessions.** One OpenAI translation session per distinct listener language, all fed the same `room_audio`. Output language is set per session. Relay the returned translated audio to the right listener devices over a WebSocket, and emit Contract 3 events.
4. **Ducking, not muting.** Lower the room audio slightly on the listener device while translated speech plays.
5. **Status and failure handling.** If translated audio fails, say so on screen and keep captions going.
6. **Finalize service.** Muse Spark translates each finalized utterance with recent context and flags mismatches against what was heard live (names, numbers, meaning drift).
7. **Latency log.** Measure speech end to translated audio, and speech end to caption, on real runs. Report the numbers; do not promise "instant."

**Rules**
- The translation model does not accept custom prompts, glossaries, or voice selection. Test names and project terms directly and report the failures.
- The translated voice adapts to the source speaker's tone, so you do not pick a "standard voice". Update the demo script accordingly.
- Keep the original audio audible in the room; the model may not translate speech that is already in the listener's language.

---

## 7. Edge cases

| # | Scenario | What happens | Owner | Scope |
|---|---|---|---|---|
| 1 | **Everyone speaks the same language** | Branch B never starts. Branch A records and attributes speakers. Same final JSON, no translations. | 1A | MVP |
| 2 | **One listener, English → Portuguese** | One translation session. Listener wears headphones, sees original and translated captions. | 1B | MVP |
| 3 | **Listener's own language is spoken at the table** | Translation may stay silent for that segment, which is correct: they hear the original. Do not fully mute room audio. | 1B | MVP |
| 4 | **Two listeners, two languages** | One session per language, same audio in. Cost and load scale with the number of languages, not people. | 1B | Stretch |
| 5 | **Listener speaks back** | Their device streams to a session with English as the output, played on the host speaker. **Danger:** the host mic re-captures the synthetic voice, causing duplicate transcript and feedback. Use push-to-talk, pause capture while it plays, and tag synthetic audio so it never enters the record as a speaker. | 1A + 1B | Stretch |
| 6 | **Overlapping speech** | One mic feeds mixed audio to both branches; translation quality drops. Show a "one at a time" indicator. Not solved in the MVP. | Both | Known limit |
| 7 | **Mixed-language speech** | Muse Voice Transcribe handles switching within a sentence. Translation may be choppy where the output language matches. Keep original audio available. | Both | Test |
| 8 | **Names and jargon** | Transcribe side: keyword hints. Translation side: no glossary, so the finalize audit flags mismatches. | 1A + 1B | MVP |
| 9 | **Connection drops** | Reconnect, show status, keep captions, log the gap in the record. | Both | MVP |
| 10 | **Listener joins late** | Translation starts from now. Catch-up captions come from the record. | 1B | Stretch |
| 11 | **Speaker labels on live captions** | Translation text has no speaker attribution. Labels arrive later from Branch A and are attached to the caption afterward. Say so in the UI. | UI | MVP |
| 12 | **Consent and privacy** | Visible "recording and translation active" banner with stop control. Check the data-use terms of any Meta tier before sending real meeting content. | All | MVP |

---

## 8. Day-one spike tests (about one hour each)

Do these before building anything else. They decide whether the plan holds.

**1A: Muse Voice Transcribe**
- Stream a laptop mic at 24 kHz PCM16 over the WebSocket. Do partial and final text come back?
- Three people at a table, one at a time: are the speaker labels usable?
- **Portuguese is on Meta's list of 25 supported languages** (checked in the docs), so it is safe for `languageBias`. Still test real Portuguese speech if the listener will ever speak back.
- **Read the diarization output on a three-person clip.** Meta says speaker labels are per session and are not identities, so check how often one voice is split into two labels.

**1B: OpenAI translation**
- English in, Portuguese out, over WebSocket from the server. Measure delay from end of speech to first translated audio.
- Test with two people talking over each other, and with the laptop speaker leaking into the mic.
- Have a bilingual reviewer check the demo sentences for meaning.

**1B: Muse Spark**
- Call it through the OpenAI-compatible endpoint. Translate five demo utterances with context and have the same reviewer check them. It is a US-only public preview as announced, so confirm access for the whole team.
- Read the data-use terms for the tier you use.

---

## 9. Plan B (if the speech-to-speech model fails)

1B swaps Branch B for a text chain: Muse Voice Transcribe partials → Muse Spark translation → a text-to-speech service (Meta has no speech output, so this needs another provider). It has higher latency and one more failure point, so build it only if the spike tests fail. Captions-only is the last fallback, and it must be described accurately as captions, not spoken translation.

---

## 10. What we are deliberately not doing

- Automatic language detection on our side (hardcode English in, Portuguese out for the demo).
- Reverse-language speech in the MVP (edge case 5 stays a stretch goal, and the demo must not imply it works unless it does).
- Any report or dashboard work in Person 1.

---

## Sources (vendor announcements, read September 19, 2026)

- Muse Voice Transcribe launch: https://developer.meta.com/ai/resources/blog/meet-muse-voice-transcribe-streaming-speech-to-text/
- Muse Spark on Meta Model API: https://developer.meta.com/ai/resources/blog/build-with-muse-spark/
- OpenAI Realtime Translation guide: https://developers.openai.com/cookbook/examples/voice_solutions/realtime_translation_guide
