# Integration and verification status

Audited September 20, 2026. Canonical source: GitHub `Beatriz-Bronoski/Common-Thread`, branch `main`. Application baseline deployed on Render: `b21516d3d808089f0594171958020b063f82b71f`. Documentation commits after that baseline do not change the running application.

## What is included

| Workstream | Integration evidence | Implemented scope |
|---|---|---|
| A1 host/capture | Main integration history | Google host auth, room lifecycle, capture, Meta transcription, speaker labels, captions, recording and UI |
| A2 listener/translation | Merge `c8eff39`; remote A2 tip `65df5a4` is an ancestor of main | Node speech translation bridge, shared room/language streams and headphone delivery |
| Person2 after-meeting adaptation | `e732fb7` and `b21516d`, present in main and Person2 | Full source exports, template-based Spark reports, uploaded PDF/DOCX/MD/TXT parsing, preview/download and Resend integration |
| Operational documentation | README, ARCHITECTURE, deployment and continuation guides | Current stack, interfaces, persistence, configuration, test results and explicit limits |

Person2's current app flow is the adapted implementation, not a wholesale import of every file in the contributor's original downloaded folder. The existing sequential fact extraction, writing and verification pipeline is used; no new autonomous multi-agent service, Gemini integration or SAM integration was added. The upload builder ends at preview/download; separate participant email controls remain.

## Verification evidence

At the application baseline:

- Frontend: 105 passing tests, one skipped; production TypeScript/Vite build passed.
- Python recording, engine and Spark suites: 87 passing tests.
- A2 relay: 12 passing tests.
- Updated report API and upload parser subset: 12 passing tests (included in backend coverage, not an additional 12 to the total).
- Total across the three suites: 204 passing tests, one skipped.
- Upload checks cover readable PDF, DOCX heading extraction, Markdown/TXT, unreadable/scanned files, invalid types, empty and oversized files.
- API checks cover host authorization, attendee source access, cache reuse, generation failure, source preservation and no automatic email.
- UI test checks attachment, language selection, preview readiness and absence of the template-send button.
- Render reported the application commit Live. Production `/health` returned OK and all configured integration flags true. The hosted landing page rendered.

Provider output in these regression tests is mocked to avoid paid API use. This does not validate the quality of a fresh real AI-generated template report. PostgreSQL/RLS platform tests were not rerun in this pass. Earlier live provider checks and Google login were exercised, but are not continuous availability guarantees. A synthetic Resend email was accepted; recipient inbox receipt is unconfirmed.

## Remaining validation and limitations

1. Complete a physical meeting and upload a real template; review evidence, omissions, translation and report accuracy.
2. Check microphone permissions on actual devices, six real voices, overlapping speech, names and translation latency.
3. Test independent concurrent rooms under real free-tier load; the six-room account limit is not a capacity guarantee.
4. Confirm final standard report rows and recording objects in Supabase after a real meeting.
5. Verify a Resend sender domain for team recipients and confirm inbox delivery.
6. Live shared-plan analysis is still demo-only.
7. Active room state and custom-preview cache are in memory. Custom reports/source snapshots on Render local disk are ephemeral and not restored after restart. Download them before leaving.

## What belongs on GitHub

Application source, schemas, migrations, sample template, tests, dependency files and documentation are versioned. API keys, private environment files, meeting audio, user transcripts and database contents are intentionally not committed. Those runtime records are not a repository backup. Preserve private configuration locally/in Render and verify Supabase persistence separately.

## Documentation map

- [README](../README.md): product behavior, team ownership, setup and test commands.
- [Current architecture](../ARCHITECTURE.md): system diagram, API, data flow, report design and limits.
- [Report workflow](REPORTS_AND_RESEND.md): accepted templates, generation behavior and email configuration.
- [Deployment](RENDER.md): single-service Render configuration.
- [UI status](UI_STATUS.md): real versus mocked behavior.
- [Developer handoff](CONTINUING_DEVELOPMENT.md): continuation steps and private configuration locations.

Older dated briefs and architecture proposals are explicitly marked historical; they are not promises about the deployed build.
