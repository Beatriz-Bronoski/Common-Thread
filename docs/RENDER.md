# Free online test deployment

1. Sign into Render with GitHub. Create a Blueprint from this repository and select `a1-recording-pipeline`. The checked-in `render.yaml` chooses the free plan.
2. Supply MODEL_API_KEY, OPENAI_API_KEY, SUPABASE_SECRET_KEY privately from backend/.env. Copy the browser-safe VITE_SUPABASE_PUBLISHABLE_KEY from web/.env.local into SUPABASE_PUBLISHABLE_KEY. Never use a service-role/secret key for that field.
3. Deploy. The one HTTPS URL serves the UI, API and audio WebSockets. APP_URL automatically uses RENDER_EXTERNAL_URL. Keep one server instance because live meetings are held in memory.
4. In Supabase Authentication > URL Configuration, add the deployed HTTPS URL to redirect URLs and set it as Site URL. Google’s authorized callback stays the Supabase callback.
5. Open /health, sign in as host, start a new meeting and join from a phone on cellular data. Test six people taking turns introducing themselves, then switching speakers. Verify captions, highlighted bubbles, translations and end-of-meeting summary.

No paid AI calls happen at build time. Live meetings do consume AI credits. Free Render sleeps after 15 idle minutes and loses local recordings on restart; download reports before leaving. Long-term recording storage needs a storage service. Email remains unavailable until Resend is configured.
