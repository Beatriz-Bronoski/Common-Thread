import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './index.css'
import { createMockService } from './services/mock'
import { createRealService } from './services/real'
import { AppProvider } from './state/app'

// With VITE_ENGINE_URL set the app talks to the real engine and Supabase. Without it, it runs the scripted demo.
const env = import.meta.env
const service = __HAS_ENGINE__ && env.VITE_ENGINE_URL
  ? createRealService({ engineUrl: env.VITE_ENGINE_URL, supabaseUrl: env.VITE_SUPABASE_URL ?? '', supabasePublishableKey: env.VITE_SUPABASE_PUBLISHABLE_KEY ?? '' })
  : createMockService({ scenario: 'dinner' }) // the demo shows the shared plan; switch in Demo controls

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppProvider service={service}>
      <App />
    </AppProvider>
  </StrictMode>,
)
