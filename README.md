# CommonThread

**Different languages. Different skills. One shared conversation.**

CommonThread is a prototype for multilingual teams working together in person. One shared device captures the room conversation. A teammate who is more comfortable in another language can follow translated speech through headphones on their own device. With the group's permission, the meeting can also be recorded, reviewed, and turned into documents shaped by each participant's own template.

The first demo focuses on a small hackathon team speaking mainly English while one teammate listens in Portuguese. That is the target scenario, not a claim of support for every language or simultaneous interpretation.

## Goal

People can sit at the same table and still have different access to the conversation. Following a fast discussion in a less familiar language takes effort, and ideas, decisions, or next steps can be missed. CommonThread aims to help a teammate stay engaged during the discussion and help the whole team carry an accurate shared record into its work afterward.

## Intended experience

1. The host starts an in-person session on one shared capture device. Participants know when recording and translation are active.
2. A listener joins the session on their own device, selects Portuguese for the initial demo, and uses headphones. Their device receives translation; it does not record the room again.
3. The room audio feeds two paths: an original-language meeting record and a live listening service. Translated speech and captions reach the listener after a processing delay.
4. After the meeting, participants review the transcript and correct speaker names before generating reports.
5. Each participant can provide a template or instructions for a document, such as a product brief or pitch outline. Reports should preserve the same decisions, cite the original discussion, and leave missing facts unresolved.

The first demo supports **English speech to Portuguese listening**. Translating the listener's speech back to the room is a future capability.

## Architecture

```mermaid
flowchart LR
    Mic[Shared room microphone] --> Tap[Timed room audio]
    Tap --> Record[Original recording and transcript<br/>Person 1A]
    Tap --> Relay[Session relay<br/>Person 1B / A2]
    Relay --> Translate[OpenAI Realtime Translation<br/>one session per target language]
    Translate --> Relay
    Relay --> Listener[Translated captions and audio<br/>Person 3 listener device]
    Record --> Review[Speaker review and finalized record<br/>Person 1A]
    Review --> Reports[Template-based reports and validation<br/>Person 2]
```

The host's audio clock is the reference for the live paths. The recording path preserves original speech and speaker information. The listening path sends room audio to a translation session and relays its translated text and speech to listeners. A translation failure should not change the original meeting record.

The live OpenAI path consumes audio directly; it does not wait for a Deepgram transcript. A2 also contains a separate Deepgram Flux experiment for transcribing and detecting the language of recorded test audio. That experiment helps validate provider behavior without making Deepgram a dependency of live translation.

| Area | Responsibility |
| --- | --- |
| Person 1A: capture and record | Capture one room audio stream, preserve the original recording and transcript, support speaker correction, and finalize the meeting record. The Muse Spark finalization prototype lives in the [`a1-recording-pipeline` branch](https://github.com/Beatriz-Bronoski/Common-Thread/tree/a1-recording-pipeline/ct_spark). |
| Person 1B / A2: translate and deliver | Manage sessions and provider keys on a Node.js relay; stream room audio to OpenAI Realtime Translation; relay translated captions, audio, status, and timing data. See the [A2 implementation and protocol](a2/README.md). |
| Person 3: listener experience | Provide the session join flow, captions, audio decoding and playback, headphone guidance, and visible recording and translation status. |
| Person 2: reports | Generate and validate documents from the finalized record and each user's template, with source references and consistent facts. |

## Project status

This repository is an evolving prototype. The complete in-person flow has not yet been integrated.

- **Available in A2:** recorded WAV test tools, a Node.js session relay, per-language translation pipelines, WebSocket events for captions and translated audio, and simulated automated tests. The real OpenAI translation endpoint has not yet been validated with an API key in this environment.
- **Available in the 1A branch:** a Muse Spark meeting-finalization prototype. Shared microphone capture and live `room_audio` integration are still needed for the full demo.
- **Integration still needed:** connect the capture device to the relay, agree on the listener event contract, play translated audio on a listener device, and measure delay and quality in a real room.

To run the free A2 checks with Node.js 20 or later:

```bash
git checkout a2-listening-experience
cd a2
npm ci
npm run check
npm test
```

These commands do not call paid providers. The [A2 README](a2/README.md) explains the recorded-audio and relay tests that require API keys. Keep provider keys on the server or in local environment variables; do not commit them or send them to listener devices.

## Accuracy and privacy principles

- Record only with participants' permission and make recording and translation status visible.
- Keep original speech and transcripts separate from live captions and later cleaned translations. A correction after the meeting cannot change audio already heard.
- Allow speaker names to be corrected before attributing decisions or commitments.
- Preserve source evidence in reports; do not invent owners, deadlines, budgets, or statements to fill a template.
- Report measured translation delay and failures honestly. Headphones reduce feedback but do not erase the original voices in the room.

## Prototype boundaries

The first prototype targets an in-person, one-direction listening experience with one shared microphone and one Portuguese listener. Online meeting bots, reverse-direction spoken translation, voice replication, and arbitrary document-layout imports are outside the initial demo. The working headphone experience, bilingual meaning review, and consistent evidence-based reports are the key validation milestones.

**One conversation. Every contribution carried forward.**

