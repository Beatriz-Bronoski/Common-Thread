import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const walk = (dir: string): string[] => readdirSync(dir).flatMap((f) => { const p = `${dir}/${f}`; return statSync(p).isDirectory() ? walk(p) : [p] })
const root = process.cwd()

describe('secrets stay on the server', () => {
  it('has no server keys, key-shaped strings or Meta credentials anywhere in the frontend source', () => {
    for (const file of walk(`${root}/src`)) {
      const src = readFileSync(file, 'utf8')
      expect(src, file).not.toMatch(/MODEL_API_KEY|META_API|META_KEY|OPENAI_API_KEY|RESEND_API_KEY|SERVICE_ROLE|api\.llama|graph\.facebook/i)
      expect(src, file).not.toMatch(/\bsk-[A-Za-z0-9_-]{20,}|Bearer [A-Za-z0-9._-]{30,}|eyJ[A-Za-z0-9_-]{30,}\./)
    }
  })
  it('only reads public VITE_ variables, and none of them holds a server or Meta key', () => {
    const names = new Set(walk(`${root}/src`).flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/VITE_[A-Z0-9_]+/g)].map((m) => m[0])))
    for (const n of names) expect(n, n).toMatch(/^VITE_(ENGINE_URL|SUPABASE_URL|SUPABASE_PUBLISHABLE_KEY|SUPABASE_ANON_KEY|DEMO)$/)   // Supabase's publishable/anon key is public by design
  })
  it('does not ship an .env file with values in it', () => {
    for (const f of ['.env', '.env.local', '.env.production']) expect(existsSync(`${root}/${f}`), f).toBe(false)
  })
})
