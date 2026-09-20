# UI status: what is mocked and what is connected

The UI asks `service.capabilities` what is real, so it never claims more than the service does.

| Feature | Demo (mock service) | Real service (`VITE_ENGINE_URL` set) |
|---|---|---|
| Host sign-in | **Demo.** No Google account. Labelled "Demo" on the landing page | Supabase Google sign-in (`capabilities.auth = 'google'`) |
| Meetings, join by code/QR, participants, captions, translations | **Scripted** (`services/scenarios.ts`) | Engine WebSocket. Mock integration tests and limited live provider checks; full physical-device validation remains |
| Translated audio | **Simulated.** Nothing plays; the mute switch says it only changes a label (`capabilities.audio = 'simulated'`) | Engine `/listen` audio. Mute really mutes (`setListenMuted`) |
| Shared plan | **Scripted mock events** (`capabilities.plan = 'demo'`). Panel says "Demo data. No AI analysis is running" | **Not connected.** No engine emits plan events yet (`capabilities.plan = 'none'`) |
| Summary + evidence links | Scripted, with real line ids from the script | Engine summary. Evidence ids are validated transcript line ids |
| Email report | Simulated (`simulated: true`): UI says nothing was sent | Engine `/email`. "Everyone" is claimed only if the engine skipped nobody |
| Source JSON / Markdown export | Not exposed by the mock service | Complete ended-room transcript; available without successful AI summary |
| Uploaded template preview | Not exposed by the mock service | Host uploads PDF/DOCX/MD/TXT, generates via Spark, previews and downloads Markdown; no automatic email |
| Connection state | "Simulate disconnect" in Demo controls | Reported by the WebSocket links (reconnecting / lost) |

## Plugging in Muse Spark for the shared plan (later)
Server side only. The engine sends these typed events over the existing events socket (types in `web/src/types.ts`):
`plan.constraint`, `plan.upsert` (status `proposed` | `check` | `confirmed`), `plan.remove`, each with `source: 'ai'` and `evidence: [{lineId, quote?}]`.
Rules the analyzer must follow (the mock follows them, and tests check it):
- Evidence must point at real transcript line ids, and any `quote` must be a word-for-word excerpt of that line.
- A conflict raises a `check` card. It never edits the plan.
- `confirmed` only after people explicitly said yes. Silence is never agreement.
- Scope for now: times and availability.
The UI already renders `source: 'ai'` as "AI-suggested. Check each one against what was said."

## Secrets
Meta/OpenAI/Resend keys live only in `backend/.env` (server). The frontend reads only `VITE_ENGINE_URL`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` (public by design) and `VITE_DEMO`. `web/tests/noSecrets.test.ts` fails if a server key name, key-shaped string, or other `VITE_*` variable appears in `web/src`, or if an `.env` file exists in `web/`.

## Known limitations
- Drag was tested with simulated pointer events (jsdom) and in headless Chromium at desktop and 390 px widths, not on a physical touch device or with a screen reader.
- The real engine has no summary-failure event: "Try again" reconnects and refetches. The failure path is exercised by the mock.
- Limited live checks succeeded for Meta, OpenAI, Supabase and Google, and the Docker app is deployed on Render. Resend is configured for the account-owner test recipient and accepted a synthetic test; inbox receipt and general team delivery remain unverified. See the root README for current limitations.
