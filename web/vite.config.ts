import { defineConfig } from 'vitest/config'
import { loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { viteSingleFile } from 'vite-plugin-singlefile'

// SINGLE_FILE=1 inlines everything into one index.html (used to publish the clickable prototype).
// When VITE_ENGINE_URL is not set, the real service (and Supabase's client with it) is left out of the build.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  return {
    base: './',
    define: { __HAS_ENGINE__: JSON.stringify(Boolean(env.VITE_ENGINE_URL)) },
    plugins: [react(), tailwindcss(), ...(process.env.SINGLE_FILE ? [viteSingleFile()] : [])],
    test: { environment: 'jsdom', globals: true, setupFiles: ['./tests/setup.ts'], css: false },
  }
})
