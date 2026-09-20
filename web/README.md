# CommonThread web app

React 19 + TypeScript + Tailwind v4 + Vite.

- `npm install`, then `npm run dev`. With no `.env.local` it runs a **scripted demo** (no backend, no accounts).
- With `VITE_ENGINE_URL`, `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` set it talks to the real engine and Supabase.
- `npm test` runs the unit and flow tests. `../scripts/crossstack.sh` runs the real service against the real engine.
- `npm run build:single` makes one `index.html` (demo mode) for sharing.

Colors: Graphite `#212121`, Deep blue `#00447c`, Teal `#0b7b9e`, plus tints and white. Dark is the default. Tokens are at the top of `src/index.css`.

Join links use `?join=CODE` (not `?code=`, which Supabase's Google sign-in uses).
The microphone needs HTTPS (or localhost). Microphone capture uses an AudioWorklet loaded from a blob URL, so a strict Content-Security-Policy must allow `worker-src blob:` / `script-src blob:`.
