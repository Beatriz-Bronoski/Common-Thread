# Handoff to the next developer / Claude Code

Read `README.md` and `ARCHITECTURE.md` first. The canonical integrated code is now on `main`. A1 and the fetched tip of `a2-listening-experience` are included. Do not assume future teammate changes or Person 2 work are included without comparing remote history.

## Deployment

Live app: https://common-thread.onrender.com

Render service: `Common-Thread` (`srv-danphcajnfac739dukdg`), Docker, free plan, one instance. The last deployed application change is `aa43144` (multi-room fix); subsequent documentation commits do not change application behavior. Render now tracks `main`. The report-choice workflow was subsequently merged and deployed from Person2. Resend is configured for the confirmed account-owner test recipient; the user opted not to send a test email. No paid plan has been enabled.

Supabase project: `jqpdkltuxwhycfhtuajf`. Google sign-in worked previously. The user was instructed to allow the deployed URL in Supabase URL Configuration; confirm settings if sign-in redirects incorrectly.

## Local files and credentials

User project: `/Users/assolabasova/Desktop/Common-Thread`. Runtime/integration work was also done in `/private/tmp/commonthread-integration` and `/private/tmp/commonthread-updated/project` because Desktop access was slow. GitHub `main` is the handoff source of truth; compare the Desktop checkout before switching branches or pulling. Preserve any independent local edits.

Private configuration is in Desktop `backend/.env`, `web/.env.local`, and optional `a2/.env`, and in Render's environment settings. Never print or commit values. Cloning does not transfer them. For Claude Code cloud sessions, configure secrets through the environment's secret settings; local files are not automatically available there.

## Prioritized remaining work

1. Test microphone capture directly in Safari/Chrome on the laptop and phone. Permissions must be granted by the user. More specific browser errors were deployed; the actual reported device issue is not proven resolved.
2. Test two real independent rooms, including the same host account on two devices. Mock tests cover isolation and six live rooms per owner. Free-tier capacity has not been load-tested.
3. Test six people taking turns introducing themselves, captions, speaker rings and translated speech. Do not claim guaranteed diarization or infer identities from Google login.
4. Verify Supabase report rows and private recording uploads after a real completed meeting.
5. Configure Resend/domain and test authorized email delivery. Production health now reports `email: true`; delivery remains unverified.
6. Integrate the next teammate's work after inspecting their current branch. Live shared-plan analysis is still demo-only; `docs/UI_STATUS.md` describes the event contract.

Use local mocks first to conserve credits. Provider doctor/smoke commands and live meetings can use paid API credits. Do not run them repeatedly without a concrete reason. Never force-push team history or overwrite private configuration.

## Suggested first prompt

> Read README.md, ARCHITECTURE.md and docs/CONTINUING_DEVELOPMENT.md. Inspect git status and remote branches without changing my local work. Continue the remaining integration and real-device debugging. Start with microphone capture and independent concurrent meetings; use mock tests before paid APIs. Explain any unresolved limitations honestly. Keep secrets out of output and Git.
