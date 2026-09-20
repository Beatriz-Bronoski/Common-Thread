# Post-meeting reports — Person2 branch

The summary screen offers JSON source export, Markdown summary + transcript (transcript-only while AI is unavailable), and a host-only template report builder. Export fetches the complete in-memory transcript rather than the 500-line reconnect snapshot. Source context is written to DATA_DIR/<meeting>/source_context.json before AI finalization. Free Render storage is ephemeral; download before leaving. Exports exclude listener emails, authentication tokens, and recording paths.

## Sample and templates

Choose **Build from your template**, attach a PDF, DOCX, Markdown or TXT file, select the output language, and click **Generate preview**. The UI ends with **Your preview is ready** and a Markdown download. No email is sent by this flow. A sample is available at `web/public/templates/meeting-briefing.md`.

Files must be nonempty and up to 2 MB. Templates contain 1–12 short section headings, at most 100 characters each. Markdown headings and Word Heading styles are preferred; plain-text/PDF lines are treated as section labels. PDFs must contain selectable text and have at most 20 pages. Scans require OCR outside the app; legacy DOC must be converted to DOCX. Template sections are preserved, not exact page layout. Output is Markdown, not a filled PDF or Word document.

The existing Muse Spark extractor/writer/verifier fills the sections from the finalized meeting. Missing facts are marked not discussed. Results are cached per language and section structure; five generation attempts per room limit spending. Transcript reference IDs accompany sections. Compare AI output against source JSON. The separate Email reports button retains its original participant-report behavior.

Generated reports are saved locally in the meeting reports directory, not yet as custom report rows in Supabase. All room state and cached report access are lost on server restart. Failures leave original transcripts intact. Template generation and sending require the room owner; exports allow authenticated room attendees.

## Resend setup

Put these privately in backend/.env locally, and in Render Environment when deploying:

```dotenv
RESEND_API_KEY=YOUR_PRIVATE_RESEND_KEY
EMAIL_FROM=CommonThread <onboarding@resend.dev>
RESEND_SANDBOX_TO=YOUR_RESEND_ACCOUNT_EMAIL
```

The test sender is restricted to your Resend account recipient. To send to teammates, verify a domain in Resend and set EMAIL_FROM to an address on it. Restart/redeploy after environment changes. Do not put keys in VITE_ variables or commit them.

Generating never sends email. Sending uses the host's authenticated email, escaped HTML, a Markdown attachment and an idempotency key for retry protection. Success means provider acceptance, not confirmed inbox delivery.

## Deployment status

This feature is merged from Person2 into main and deployed at https://common-thread.onrender.com. Render now tracks main. Resend is configured with its test sender and the confirmed account recipient; production health reports email enabled. A synthetic test email was accepted by Resend; inbox delivery has not been confirmed. Mock tests cover the flow; real template generation remains to be tested with a completed meeting.
