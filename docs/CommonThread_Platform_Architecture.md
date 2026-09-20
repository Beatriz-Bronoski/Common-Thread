# CommonThread: platform architecture (sign-in, data, email)

> Historical design reference, retained for context. It may describe planned or superseded behavior. For implemented architecture, current UI, integration scope and verification, use [the current architecture](../ARCHITECTURE.md), [README](../README.md) and [integration status](INTEGRATION_STATUS.md).


Written September 19, 2026. Decision: **Supabase** (Postgres + Google sign-in + private file storage), **Resend** for email.

## 1. Why Supabase and not MongoDB

- **Google sign-in is built in.** With MongoDB you would add a separate auth layer (Auth.js, Auth0, Firebase) and wire it to your data yourself.
- **Access control lives in the database.** The rule "a person sees only their own meetings and only their own report" is enforced by row-level security, so a bug in the web app cannot leak someone's transcript. I tested these rules on a real Postgres (13 tests, and I broke four rules on purpose to confirm the tests catch it).
- **Our data is relational.** Users → meetings → members → reports → email log. Our JSON contracts fit in `jsonb` columns without losing that structure.
- **Recordings need private file storage.** Supabase has it, with the same per-user rules. MongoDB would need a second service.
- **Cost of the choice:** you depend on one vendor. Check Supabase's current free-tier limits and whether idle free projects get paused before demo day. I did not verify either.

## 2. The whole system

```text
 BROWSER (Person 3: Next.js)
   │  Google sign-in, list/read my meetings ......... Supabase JS, publishable key, RLS protects the data
   │  host page: mic audio (24 kHz PCM16) ──WebSocket + access token──┐
   │  listener page: translated audio + captions ◄────────────────────┤
   ▼                                                                   ▼
 SUPABASE                                              ENGINE (Python server, runs your code)
   Auth (Google)                                         verify_user(token) → owner id
   Postgres + RLS  ◄──────── service key ──────────────  1A record (Meta Muse Voice Transcribe)
   Storage (private recordings)                          1B deliver (OpenAI translation)
                                                         Muse Spark finalize, Person 2 pipeline
                                                         ctplatform.store, ctplatform.mailer
                                                                     │
                                                                     ▼
                                                                  RESEND → each participant's inbox
```

**One change this forces on Person 1A.** A hosted web app cannot use a server-side microphone. The host's browser captures the mic and streams 24 kHz mono PCM16 frames to the engine, which feeds them into the same `AudioBus` that `MicSource` feeds today. That means a small `WsSource` in 1A and an audio worklet in the UI. The WebSocket must carry the user's access token and the engine must check it before accepting audio.

## 3. Who can see what (enforced in the database)

| Data | Owner (host) | Member (teammate) | Other users |
|---|---|---|---|
| Session, transcript, project state | read, edit, delete | read only | nothing |
| Member rows (names, emails) | all | only their own row | nothing |
| Reports | all | only reports addressed to them; may edit `content` | nothing |
| Email log | read | nothing | nothing |
| Recording file | read, write (own folder only) | nothing | nothing |
| Templates | own only | nothing | nothing |

Rules worth knowing:
- A member gets access only after signing in with a **verified** email that matches the address the host entered. Access is by user id, never by comparing emails inside a policy, so signing up with someone else's address gets you nothing. Google-verified emails work.
- Clients cannot change their own `email` or `email_verified` (column-level grants, tested).
- Per-person reports are stored in `reports`, and the shared `intelligence` column has them **stripped out**. Otherwise a teammate could read everyone's reports from the shared blob.
- Only the backend writes to the email log.

## 4. Google sign-in setup (about 20 minutes)

1. Supabase: create a project. Run `supabase/migrations/0001_init.sql` in the SQL editor.
2. Google Cloud Console → Google Auth Platform → create an **OAuth client ID, type Web application**.
   - Authorized JavaScript origins: your site URL, plus `http://localhost:3000` while developing.
   - Authorized redirect URI: the **callback URL shown on Supabase's Google provider page** (Authentication → Sign In / Providers → Google). It ends in `/auth/v1/callback`.
3. Paste the client ID and secret into that Supabase Google provider page and enable it.
4. Supabase → Authentication → URL Configuration: set the Site URL and add every `redirectTo` you use to the **Redirect URLs allow list** (production and localhost).
5. In the app: `supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: `${origin}/auth/callback` } })`, and in `/auth/callback` exchange the `code` for a session (`exchangeCodeForSession`).
6. While the Google consent screen is in **Testing** mode, only accounts you add as test users can sign in. Publish it, or add your teammates and judges as test users.

Common errors: `redirect_uri_mismatch` means the Google redirect URI is not character-for-character the Supabase callback URL. "This app isn't verified" is normal in development.

Keys: the browser gets the **publishable** key (`sb_publishable_...`). The **secret/service key** (`sb_secret_...`, or `service_role` on older projects) bypasses RLS and lives only on the engine. If it ever reaches the browser or a repo, rotate it.

## 5. Email reports with Resend

Flow: the host (or the participant) clicks "Email me this report" → engine checks who is asking → checks the recipient is a member of that meeting → logs a `queued` delivery → sends → marks it `sent` or `failed` (the host sees failures).

**Start this now, because DNS takes time:**
- Until you verify a **domain you own**, Resend only lets you send from `onboarding@resend.dev` and only to **your own Resend account email**. To email teammates you must verify a domain (add SPF and DKIM DNS records) and use an address on it. The code refuses to send to anyone else while the sender is still the test address, with a message saying so.
- Free plan limits reported by Resend's docs and integration guides: 100 emails/day, 3,000/month. One third-party guide claims free plans can only deliver to the account owner regardless of domain, so read Resend's pricing page before relying on it.
- No domain? Options: (a) buy a cheap one, (b) demo by sending to your own inbox and show the "sent" log, (c) fall back to an in-app download plus a `mailto:` link.
- Test safely with `delivered@resend.dev`, `bounced@resend.dev`, `complained@resend.dev`.

What the code does for you: one email per person with only their report, in the report's language (English and Portuguese templates included), HTML escaped (transcript text can contain anything), a Markdown copy attached, an idempotency key so a double click sends once (an edited report can be sent again), and a cap of 20 emails per meeting per hour so the feature cannot be used to spam addresses a host typed in.

## 6. Privacy and consent (this is a recording app)

- Record consent per meeting (`consent_recorded_at`) and per person (`consented_at`). Show the recording banner in the UI.
- Transcripts leave your system: audio goes to Meta for transcription, transcript text goes to OpenAI and Meta for translation and reports. Say so in your privacy text and check each provider's data-use terms. The Muse Spark `-contributor` tier is refused by default because it allows training on your prompts.
- Recordings sit in a **private** bucket under `<user id>/<session id>/`.
- **Gap you must close:** deleting a user or session removes database rows, but **not the files** in Storage. The backend has to delete the recording through the Storage API when a session or account is deleted, and the retention job (`purge_expired_sessions()`) only removes rows.
- Set `retain_days` when saving. Deleting a user removes their profile, meetings, members, reports, and email log (tested).

## 7. Environment variables

| Variable | Where | Purpose |
|---|---|---|
| `SUPABASE_URL` | browser + engine | project URL |
| `SUPABASE_PUBLISHABLE_KEY` | browser | safe to ship; RLS protects the data |
| `SUPABASE_SECRET_KEY` | engine only | bypasses RLS |
| `RESEND_API_KEY` | engine only | `re_...` |
| `EMAIL_FROM` | engine | `CommonThread <reports@yourdomain.com>` once the domain is verified |
| `RESEND_SANDBOX_TO` | engine | your Resend account email, while unverified |
| `APP_URL` | engine | links inside emails |
| `MODEL_API_KEY` | engine only | Meta (transcription + Muse Spark) |
| `OPENAI_API_KEY` | engine only | live translation |

## 8. Proposed engine API (for Person 3)

| Endpoint | Auth | Does |
|---|---|---|
| `POST /api/sessions` | user token | create a meeting for the caller; returns the session id and audio WebSocket URL |
| `WS /api/sessions/:id/audio` | user token (owner) | receive host mic frames |
| `WS /api/sessions/:id/events` | user token | live events (transcript, status), commands (enroll, correct, stop, finalize) |
| `POST /api/sessions/:id/finalize` | user token (owner) | Spark finalize → Person 2 → `save_pipeline_output` |
| `POST /api/reports/:id/email` | user token | `deliver_report` (owner or the recipient) |

Everything else (listing meetings, opening a report, editing a template) the browser does directly with Supabase, and RLS enforces the rules.

## 9. Build order

1. **Today, in parallel:** create the Supabase project and run the migration; start Resend domain verification (DNS delay); set up the Google OAuth client.
2. Web: Google sign-in page, "my meetings" list, one meeting page (reads directly, RLS-protected).
3. Engine: token check, `POST /api/sessions`, `WsSource` for browser audio, save output with `save_pipeline_output`.
4. "Email me this report" button.
5. Deletion of recording files, retention job, consent screen.

## 10. What is and is not tested

- **Tested (27 tests):** the SQL migration and every access rule on a real Postgres with stand-ins for Supabase's roles, `auth.uid()` and storage; the mailer (escaping, sandbox guard, permissions, idempotency, retries, rate cap); the store's exact PostgREST and Storage requests, against fakes.
- **Not tested:** a real Supabase project, real Google sign-in, real Resend. The build environment could not reach them. On first run, check: sign in, see the `profiles` row appear, save the example session, read it back as a second user, send yourself one email.
- The Auth check (`GET /auth/v1/user` with the user's token) and the Storage upload conventions follow Supabase's documented behavior but were not exercised live.
