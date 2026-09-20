# CommonThread — current system architecture

Status: integrated A1 + A2 prototype, September 20, 2026. This document describes implemented behavior; future work is explicitly identified.

## Components and deployment

```mermaid
flowchart TD
    H[Host browser: Google login and room microphone] -->|Supabase session| AUTH[Supabase Auth / Google]
    H -->|24 kHz mono PCM16 over WSS| API[FastAPI engine: one Render service]
    L[Attendee browser: email, code, listening language] -->|Join token and WSS| API
    API --> REC[A1 RecordSession: WAV + turn assembler + speaker book]
    REC <-->|Streaming transcription and voice labels| META[Meta Muse Voice Transcribe]
    API --> BR[Python A2 adapter]
    BR -->|Private stdin/stdout JSON| NODE[A2 Node relay: process per room/language]
    NODE <-->|Realtime audio translation| OA[OpenAI gpt-realtime-translate]
    NODE --> BR
    BR -->|PCM output through engine listen socket| L
    REC -->|Partial/final captions| API
    API -->|Caption translation and finalization| SPARK[Muse Spark]
    SPARK --> INTEL[Post-meeting intelligence and evidence validation]
    INTEL --> DB[Supabase Postgres and private recording storage]
    INTEL --> UI[Summary / downloadable reports]
    DB -. Configured later .-> MAIL[Resend email delivery]
```

The root multi-stage Dockerfile builds Vite assets and bundles Python plus the A2 Node runtime. FastAPI serves `web/dist` and `/api/*` from the same HTTPS origin. The frontend fetches `/api/config` in this deployment; that endpoint returns only the engine URL, Supabase URL and a validated publishable/anon key. Local development uses separate Vite and engine ports.

## Session lifecycle

1. The role chooser routes the user into host Google sign-in or attendee email/code/QR entry.
2. A verified host creates a room with a random meeting ID and six-character join code. Each room owns its own audio source, speaker map, listeners, event subscriptions and transcript.
3. Starting requires recording consent and browser microphone capture. The server enforces the per-account live-room cap under a lock. Default: six; configurable with `MAX_ACTIVE_PER_OWNER`. Lobby creation does not consume live-room capacity.
4. Host audio is 24 kHz mono PCM16, sent in 80 ms frames. The backend records WAV and fans the same source out to Meta transcription and A2 translation.
5. Meta turn events become incremental captions and final utterances. Voice labels are scoped to the provider session. An unlabeled partial is shown immediately; delayed labels update attribution and the speaking ring. Overlapping voices can still be ambiguous.
6. The A2 bridge runs a private Node child process per requested listening language in each room. Listeners in the same room/language share a provider stream. Timestamping uses sample count. Backpressure is bounded; failures produce listener status events without intentionally stopping recording.
7. Final utterances supply text for language detection, introduction-based names and Spark caption translation. A2 streaming captions are not assigned to guessed speakers.
8. Ending closes input, drains available output, finalizes the transcript, audits translations, builds intelligence/reports, and attempts database persistence and recording upload. UI fallback summaries explain failures.

## Identity and isolation

- Supabase Google authentication identifies hosts; it does not identify every voice in the room.
- The host voice is linked only after a matching explicit self-introduction, not merely because it speaks first.
- Names extracted from speech are best-effort. Host-only rename commands provide correction. Speaker identity is not biometric authentication.
- Attendees receive room-specific join tokens. WebSockets authenticate using their first message instead of URL query credentials.
- Host controls and audio input are restricted to the room owner. Attendees subscribe to their room's events and translated audio.
- Attendee-to-speaker matching uses name/email hints and, in limited cases, a unique non-primary-language candidate. These are heuristics requiring further real-world validation.
- Multiple rooms and owners are supported in one process. There is no shared session coordinator across replicas.

## Main interfaces

| Interface | Purpose |
|---|---|
| `POST /api/sessions` | Authenticated host creates a room |
| `POST /api/join` | Email, meeting code and listening language → join token |
| `WS /api/sessions/{id}/events` | Snapshots, captions, participants, status and host commands |
| `WS /api/sessions/{id}/audio` | Authenticated host PCM input |
| `WS /api/sessions/{id}/listen` | Attendee translated PCM and audio status |
| `POST /api/sessions/{id}/email` | Authorized report delivery; requires Resend configuration |
| `GET /api/config` | Browser-safe hosted runtime configuration |
| `GET /health` | Process health and presence of provider configuration |

## Data and external services

`supabase/migrations/0001_init.sql` defines profiles, templates, sessions, session members, reports, email deliveries, row-level security and private recording storage. The deployed backend uses a server-side Supabase secret. Live meeting state is in memory; durable writes occur during finalization. Recording upload is attempted after the pipeline output is saved. A database/storage error can leave only the local copy, which free Render loses on restart.

Meta handles source speech transcription and Spark text processing. OpenAI handles translated speech through A2. Deepgram is an optional standalone A2 experiment, not a dependency of the integrated capture path. Resend has code support but is not configured in the live deployment. SAM/SAM Audio is not used.

## Limits and next design steps

- Physical microphone access, overlapping voices, six-speaker accuracy, translation latency and multi-room resource usage need real device/load tests.
- Default room duration is 30 minutes. The six-room per-owner cap limits simultaneous work but is not a server-wide resource admission policy.
- Free Render provides a small single instance; do not increase replica count without shared state, routing and durable audio/session design.
- Restart/deployment loses active rooms and unpersisted audio. Reconnecting after a restart cannot restore that room.
- Live shared-plan suggestions are currently demo UI only. A future analyzer must emit the typed plan events with transcript evidence and require explicit confirmation before treating a plan as agreed.
- Complete Resend setup and verify report persistence/delivery before presenting email as operational.
