# Post-meeting reports — Person2 branch

The summary screen offers JSON source export, Markdown summary + transcript (transcript-only while AI is unavailable), and a host-only template report builder. Export fetches the complete in-memory transcript rather than the 500-line reconnect snapshot. Source context is written to DATA_DIR/<meeting>/source_context.json before AI finalization. Free Render storage is ephemeral; download before leaving. Exports exclude listener emails, authentication tokens, and recording paths.

## Sample and templates

Upload `web/public/templates/meeting-briefing.md` through **Upload / paste template**, choose a language, then Generate preview. Only 1–12 Markdown headings are used; body text is ignored. Built-ins: Meeting briefing, Project update, Action plan. The existing Muse Spark extractor/writer/verifier fills them; no Gemini dependency was added.

Review the Markdown preview, then download or explicitly send that exact report to your signed-in email. The existing separate Email reports button still sends the original participant reports, not the selected template. Template results are cached per language within the room; five generation attempts per room limit API spending. Transcript reference IDs accompany sections. Model verification is not a guarantee; compare against the source JSON.

Generated reports are saved locally in the meeting reports directory, not yet as custom report rows in Supabase. All room state and cached report access are lost on server restart. Failures leave original transcripts intact. Template generation and sending require the room owner; exports allow authenticated room attendees.

## Resend setup

Put these privately in backend/.env locally, and in Render Environment when deploying:

```dotenv
RESEND_API_KEY=YOUR_PRIVATE_RESEND_KEY
EMAIL_FROM=CommonThread <onboarding@resend.dev>
RESEND_SANDBOX_TO=YOUR_RESEND_ACCOUNT_EMAIL
```

The test sender is restricted to your Resend account recipient. To send to teammates, verify a domain in Resend and set EMAIL_FROM to an address on it. Restart/redeploy after environment changes. Do not put keys in VITE_ variables or commit them.

Template Send is disabled when Resend is missing. Generating never sends email. Sending uses the host's authenticated email, escaped HTML, a Markdown attachment and an idempotency key for retry protection. Success means provider acceptance, not confirmed inbox delivery.

## Deployment status

This feature is merged from Person2 into main and deployed at https://common-thread.onrender.com. Render now tracks main. Resend is configured with its test sender and the confirmed account recipient; production health reports email enabled. The user chose to skip the test email, so actual provider acceptance/inbox delivery is not verified. Mock tests cover the flow; real template generation remains to be tested with a completed meeting.
