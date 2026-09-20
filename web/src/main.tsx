import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './index.css'
import { createMockService } from './services/mock'
import { createRealService } from './services/real'
import { AppProvider } from './state/app'

// With VITE_ENGINE_URL set the app talks to the real engine and Supabase. Without it, it runs the scripted demo.
const env = import.meta.env
async function boot() {
const config = env.VITE_ENGINE_URL === '/'
  ? await fetch('/api/config').then(r => { if (!r.ok) throw new Error('Server configuration unavailable'); return r.json() })
  : { engineUrl: env.VITE_ENGINE_URL, supabaseUrl: env.VITE_SUPABASE_URL ?? '', supabasePublishableKey: env.VITE_SUPABASE_PUBLISHABLE_KEY ?? '' }
const service = __HAS_ENGINE__ && env.VITE_ENGINE_URL
  ? createRealService(config)
  : createMockService({ scenario: 'dinner' })

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppProvider service={service}>
      <App />
    </AppProvider>
  </StrictMode>,
)

}
void boot().catch(() => {
  const root = document.getElementById('root')!
  root.textContent = 'CommonThread could not connect. Please refresh in a moment.'
})
