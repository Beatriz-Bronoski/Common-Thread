# CommonThread

An AI assistant for in-person multilingual team conversations. One shared device listens to the room. Teammates who prefer another
language hear live translated speech in their headphones and read live captions. Afterwards everyone gets a report, with the
decisions, tasks and open questions, each traceable to what was actually said.

```
web/        React app (host and attendee screens, summary)
backend/
  engine/   The server: meetings, WebSockets, spoken translation relay, captions, Person 2 pipeline, summary, email
  record/   Person 1A: capture, Muse Voice Transcribe client, speaker labels, recording, finalize
  spark/    Muse Spark client and the post-meeting translation audit
  ctplatform/  Supabase store and Resend mailer
  contracts/   JSON Schemas and examples that the parts agree on
  tests/    ~100 tests, all against fakes of the outside services
supabase/migrations/0001_init.sql   tables, row-level security, private recordings bucket
scripts/crossstack.sh               web service <-> engine agreement test
docs/       product brief, architecture, handoff notes
```

## Try it in 30 seconds (no keys)
```
cd web && npm install && npm run dev      # scripted demo
```

## Run it for real
1. **Supabase**: create a project. SQL editor: run `supabase/migrations/0001_init.sql`. Authentication > Providers > Google: paste a Google OAuth client ID and secret
   (Google Cloud Console > OAuth client, type Web; its authorized redirect URI is `https://<project>.supabase.co/auth/v1/callback`).
   Authentication > URL configuration: add your app URL (e.g. `http://localhost:5173/`) to the redirect allow-list.
2. **Keys**: copy `.env.example` to `backend/.env` and fill it in (Meta `MODEL_API_KEY` from a plan that does not train on your data,
   `OPENAI_API_KEY`, Supabase URL and **secret** key, `RESEND_API_KEY`). Resend only delivers to your own address until you verify a domain.
3. **Check them**: `cd backend && pip install -r requirements.txt && python -m engine.doctor`
4. **Engine**: `python -m engine` (port 8000).
5. **Web**: in `web/.env.local` set `VITE_ENGINE_URL=http://localhost:8000`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`; `npm run dev`.
6. Host: sign in with Google, tick the consent box, Start. Attendees: open the join link or scan the QR, enter email and language, put headphones on.

Local shortcut without Google: `DEV_AUTH=1` in `backend/.env` accepts `Bearer dev:you@example.com` (development only, never in production).

## Tests
```
cd backend && pip install -r requirements-dev.txt && pytest -q     # engine, recorder, spark, platform (real Postgres for the security rules)
cd web && npm test                                                   # UI, real service, microphone worklet, audio player
scripts/crossstack.sh                                                # the web service against the real engine
```

## Deploy
The engine needs WebSockets and long-lived connections (Fly.io, Railway, Render, a VM): the root `Dockerfile` (build context: repository root). Put it behind HTTPS/WSS,
set `APP_URL` and `ALLOWED_ORIGINS` to your web origin, and mount `DATA_DIR` if you want recordings to survive a restart (they are also uploaded to Supabase).
Serve `web/dist` from any static host (`npm run build` with the three `VITE_` variables set). Run **one engine instance**: live meetings are held in memory.

## What is and is not verified
Verified by tests: everything in this repo against faithful fakes of Meta, OpenAI, Supabase (real Postgres for RLS) and Resend, including a whole meeting
from the host's first click to emailed reports, and the web service against the engine. Mutation checks confirmed that the security and safety rules
(consent, host-only actions, join tokens, safe attendee matching, no invented owners, deadlines, numbers or evidence) are actually enforced.

**Not verified: the real services.** The sandbox could not reach Meta, OpenAI, Supabase, Google or Resend. Vendor request shapes come from their docs.
Run `python -m engine.doctor` with your keys first, then do one real two-person test before a demo. Also untested: a real browser microphone and speakers
(the worklet and player are tested with fakes), Docker build, and real-world speaker separation and language detection quality on short utterances.

## Known limits (by design, for now)
- One host device. Speakers are separated by voice, so two people talking at once, or a very quiet room mic, hurt accuracy.
- Names come from people introducing themselves ("Hi, I'm Lily"). Attendees are matched to speakers only when safe (name match, or the only speaker of a non-main language); otherwise they still get the shared report by email and no wrong person is ever mailed.
- The host's own voice is assumed to be the first speaker who does not name someone else.
- 30-minute sessions. Reports are AI-written; each section cites transcript lines and is checked, but people should still check anything important.
- Custom report templates are supported by the engine (`IntelPipeline`) but there is no template-upload screen yet.

## UI status
What is mocked vs connected, and how the shared plan will be fed by Muse Spark: [docs/UI_STATUS.md](docs/UI_STATUS.md). Change summary: [CHANGES_UI.md](CHANGES_UI.md).

## Person 1B integration

The default `TRANSLATION_BACKEND=a2` runs `a2/src/engine-bridge.js` as a private Node child process per listening language. Install with `npm ci --prefix a2`; Node 22 is recommended. Set `OPENAI_API_KEY` in `backend/.env`. No relay admin token or extra public port is needed for this mode. Listener authentication remains in the Python engine. The standalone A2 HTTP relay remains available for independent testing.

A1 sends continuous 24 kHz PCM16 with a sample-count clock. A2 speech returns through the existing authenticated `/listen` socket. Muse Spark retains utterance-aligned captions, translation auditing, and reports; A2 stream captions are not assigned to guessed speakers. The adapter drains output on stop, shares one provider session per language, and reports relay failure without stopping A1. `TRANSLATION_BACKEND=python` selects the legacy relay.

Deepgram is optional and only used by A2's standalone transcription test. Put `DEEPGRAM_API_KEY` in `a2/.env` to run it. Email setup is deferred until after team integration.
