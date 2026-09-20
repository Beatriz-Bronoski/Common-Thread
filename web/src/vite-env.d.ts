/// <reference types="vite/client" />
interface ImportMetaEnv {
  readonly VITE_ENGINE_URL?: string
  readonly VITE_SUPABASE_URL?: string
  readonly VITE_SUPABASE_PUBLISHABLE_KEY?: string
  readonly VITE_DEMO?: string
}
declare const __HAS_ENGINE__: boolean
