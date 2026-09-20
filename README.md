# CommonThread

CommonThread helps people participate in an in-person meeting across languages. A host device captures the room; attendees join by email and meeting code or QR link, read captions, and hear translated speech through headphones. After the meeting, the backend prepares a shared summary and participant reports grounded in the transcript.

**Live prototype:** https://common-thread.onrender.com

**Current architecture:** [ARCHITECTURE.md](ARCHITECTURE.md)

**Continue development:** [docs/CONTINUING_DEVELOPMENT.md](docs/CONTINUING_DEVELOPMENT.md)

## Person2 report workflow

The integrated Person2 workflow preserves full-context JSON and Markdown exports and adds **Attach a file → Generate preview → Your preview is ready**. Hosts upload PDF, DOCX, Markdown or TXT templates, select a language, and download a Markdown report grounded in the meeting. The upload flow sends no email automatically. A separate participant-report email action uses Resend. See [report workflow and Resend setup](docs/REPORTS_AND_RESEND.md). These changes are merged into main and deployed.

## Integrated team work

**Assol Abasova (`lily1c`)** — A1, application integration and Person2 reporting integration.
**Beatriz Bronoski (`Beatriz-Bronoski`)** — A2 listening/translation.
See [commit-based credits](docs/CONTRIBUTORS.md) and [judge-ready architecture graphics](docs/visuals/README.md).

| Workstream | Included implementation | Main locations |
|---|---|---|
| Person 1A / A1 — host and recording side | Host microphone capture, Meta transcription, speaker labels, recordings, captions, meeting orchestration, updated UI and platform integration | `web/`, `backend/record/`, `backend/engine/`, `backend/spark/`, `backend/ctplatform/` |
| Person 1B / A2 — listening side | OpenAI real-time spoken translation, per-language relay, listener audio delivery, standalone relay tools and optional Deepgram transcription test | `a2/` |
| Person 2 — after-meeting integration | Transcript/source exports, template file extraction, report preview/download, evidence references and Resend delivery support | `backend/engine/report_options.py`, `backend/engine/template_upload.py`, `backend/engine/intel.py`, `web/src/components/ReportOptions.tsx` |
| Integration | Python engine passes continuous PCM audio to the A2 Node bridge; listeners receive translated audio through authenticated engine WebSockets | `backend/engine/a2_bridge.py`, `a2/src/engine-bridge.js` |

The `a2-listening-experience` branch is merged into the A1 integration history; both workstreams are included in `main`. The Person2 reporting integration is also included in `main` through `b21516d`. This is the adapted report workflow built on the existing sequential Spark extraction/writing/verification pipeline, not a claim that every file or proposed feature from the teammate’s original folder was imported. See [integration and verification status](docs/INTEGRATION_STATUS.md).

## Current behavior

- Landing page first asks **Are you the host?** and displays only the selected host or attendee flow.
- Hosts sign in with Google through Supabase. Attendees join with email and a code/QR link.
- One host microphone captures each room. Multiple attendees speaking into that microphone can receive separate model-generated voice labels.
- Partial captions appear before speaker identification is available; a speaker's ring lights up once its label is known.
- Self-introductions can supply names. Hosts can correct names through **Speaker names**. Voice labels are not verified identities.
- Speech detection is not biased by attendees' listening-language choices. Listening language controls translation output.
- Separate rooms have independent codes, audio, participants and transcripts. Each account can start up to six live meetings by default; unstarted rooms and failed microphone attempts do not consume that limit.
- Post-meeting processing generates summaries, decisions, actions and open questions. Successful persistence writes reports and uploads recordings to Supabase.

## Repository map

```text
web/                      React + TypeScript + Vite interface and browser audio
backend/engine/           FastAPI HTTP/WebSocket API, meetings, A2 bridge, intelligence
backend/record/           Meta transcription, speaker mapping, WAV recording, finalization
backend/spark/            Muse Spark integration and translation audit
backend/ctplatform/       Supabase persistence and Resend delivery
backend/contracts/        Shared JSON schemas and examples
a2/                       Person 1B Node relay and provider tools
supabase/migrations/      Database, row-level security and storage setup
scripts/                  Cross-stack verification helpers
docs/                     Design references, deployment and handoff notes
Dockerfile                Builds UI + Python engine + Node relay in one service
render.yaml               Free Render deployment template
ct_spark/                 Earlier prototype; not the deployed entry point
```

## Local setup

Use Python 3.12+ and Node 22. The deployment uses Python 3.12 and Node 22.

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r backend/requirements.txt
npm ci --prefix a2
npm ci --prefix web
```

For a UI-only scripted demo, leave `VITE_ENGINE_URL` unset and run `npm run dev --prefix web`.

For the connected app:

1. Copy `.env.example` to `backend/.env`. Supply `MODEL_API_KEY`, `OPENAI_API_KEY`, `SUPABASE_URL`, and `SUPABASE_SECRET_KEY`. Keep `DEV_AUTH=0` for real authentication. Resend is optional until email is configured.
2. Configure Supabase with `supabase/migrations/0001_init.sql`, Google authentication, and an allowed redirect URL for the frontend. Do not rerun the migration blindly against an existing database.
3. Create `web/.env.local` with the three browser settings:

```dotenv
VITE_ENGINE_URL=http://localhost:8000
VITE_SUPABASE_URL=https://YOUR-PROJECT.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=YOUR-BROWSER-SAFE-KEY
```

4. Start the backend from its directory: `cd backend && ../.venv/bin/python -m engine`.
5. In another terminal at the repository root, run `npm run dev --prefix web`.

`TRANSLATION_BACKEND=a2` is the default. `python` selects the older direct relay. Deepgram is optional for the standalone A2 transcription tool; the integrated room transcription uses Meta. Only `a2/.env` needs `DEEPGRAM_API_KEY` for that optional tool.

## Verification

```bash
# Backend unit/integration tests use provider fakes, without paid API calls.
cd backend
../.venv/bin/pip install -r requirements-dev.txt
../.venv/bin/python -m pytest tests/record tests/engine tests/spark -q
# Full backend suite also includes platform/RLS tests requiring local Postgres tooling.
../.venv/bin/python -m pytest -q
```

From the repository root:

```bash
npm test --prefix a2
npm test --prefix web
npm run build --prefix web
bash scripts/crossstack.sh
```

The frontend secret-packaging test expects no local `.env` files in its test checkout. Run the full suite from a clean checkout or keep private environment files outside the test checkout; do not delete your credentials to satisfy that test.

Latest application checks (September 20, `b21516d`): **105 frontend tests passed, one skipped; 87 recording/engine/Spark tests passed; 12 A2 relay tests passed; production frontend build passed**. The updated report API/parser subset also passed all 12 tests. AI report tests use mocks; platform/Postgres tests were not rerun in this verification. Provider smoke tests previously succeeded for Meta transcription/Spark and OpenAI translated audio. Google login and Render deployment were exercised. These checks do not establish six-person real-world recognition accuracy or free-tier concurrent-meeting capacity.

## Deployment and remaining work

Render currently serves the UI, API and WebSockets at one HTTPS origin. See [docs/RENDER.md](docs/RENDER.md). Runtime configuration exposes only the browser-safe Supabase key; provider and Supabase secret keys remain server-side. The health endpoint reports configuration presence, not provider availability.

- **Microphone:** physical-device testing remains necessary. Use Safari/Chrome, allow microphone access, and check system input settings. The UI distinguishes blocked access, missing device and device-in-use errors.
- **Six speakers:** software tests cover six distinct labels/names; real voices, overlap, distance and name recognition need a room test.
- **Live shared-plan analysis:** demo-only; no live engine plan events are connected yet.
- **Email:** implementation exists, but Resend is configured for the account-owner test recipient; Resend accepted one synthetic test email; inbox receipt has not been confirmed. A verified sender domain is still needed for unrestricted team delivery.
- **Persistence:** finalization attempts Supabase saving/upload; verify actual artifacts after a real meeting. Failed saves are surfaced in the UI.
- **Hosting:** free Render can sleep and its local files are ephemeral. Live rooms are held in one process and disappear on restart/deploy. This is not a horizontally scaled production service; six meetings is an application limit, not a load-test guarantee.
- **Costs:** real recording/translation/report generation consumes provider credits. Use mock tests first.

Never commit `.env`, keys, private recordings, or user transcripts. Existing keys remain local and in Render; a fresh clone needs its own private configuration.
