/**
 * Scripted demo meetings for the mock service. This is DATA: the UI never mentions any of these people or times.
 * Plan events sit next to the line that justifies them, and their evidence points at real line ids in the same script.
 * They stand in for what Muse Spark will send later through the same typed events (see docs/UI_STATUS.md).
 * Rule the script follows and the real analyzer must follow too: a plan item becomes "confirmed" only after people
 * explicitly said yes. Silence never confirms anything, and a conflict raises a "check" card instead of changing the plan.
 */
import type { Lang } from '../lib/lang'
import type { MeetingState, PlanEvent, Summary } from '../types'

export interface Say {
  id: string
  at: number // ms after the meeting starts (at speed 1)
  who: string
  text: string
  lang: Lang
  name?: string // the name they give when introducing themselves
  tr?: Partial<Record<Lang, string>>
  plan?: { afterMs?: number; event: PlanEvent }[] // emitted after this line is final
}
export interface Scenario {
  id: 'standup' | 'dinner'
  title: string
  cast: Record<string, { label: string; lang: Lang }>
  script: Say[]
  signIn: { who: string; at: number } // the non-primary-language speaker who joins with the code
  summary(s: MeetingState): Summary
}

const nameOf = (s: MeetingState, id: string) => s.participants.find((p) => p.id === id)?.name ?? s.participants.find((p) => p.id === id)?.label ?? 'Someone'
const base = (s: MeetingState, title: string) => {
  const people = s.participants.filter((p) => p.id !== 'me' && (p.talkMs > 0 || p.isHost))
  return {
    title, startedAt: s.startedAt ?? Date.now(), durationMs: Math.max(0, Date.now() - (s.startedAt ?? Date.now())),
    participants: people.map((p) => ({
      id: p.id, name: p.isHost ? (p.name ?? 'Host') : p.name ?? p.label, language: p.language, talkMs: p.talkMs,
      contributions: s.lines.filter((l) => l.participantId === p.id).length, points: s.lines.filter((l) => l.participantId === p.id).map((l) => l.text) })),
  }
}

// ---------------------------------------------------------------------------------------------------------------- team sync
const standup: Scenario = {
  id: 'standup', title: 'Team sync',
  cast: { p1: { label: 'P1', lang: 'en' }, p2: { label: 'P2', lang: 'en' }, p3: { label: 'P3', lang: 'en' }, p4: { label: 'P4', lang: 'es' } },
  script: [
    { id: 's1', at: 1500, who: 'p1', name: 'Lily', lang: 'en', text: "Hey, I'm Lily. I can take the captions UI.", tr: { es: 'Hola, soy Lily. Puedo encargarme de la interfaz de subtítulos.' } },
    { id: 's2', at: 5200, who: 'p2', name: 'Emily', lang: 'en', text: "Hi, I'm Emily. I'll write the demo script.", tr: { es: 'Hola, soy Emily. Escribiré el guion de la demo.' } },
    { id: 's3', at: 8900, who: 'p3', name: 'Sam', lang: 'en', text: "I'm Sam. I'll handle the audio capture.", tr: { es: 'Soy Sam. Me encargaré de la captura de audio.' } },
    { id: 's4', at: 12200, who: 'p4', name: 'Carlos', lang: 'es', text: 'Hola, soy Carlos. Puedo probar la traducción.', tr: { en: "Hi, I'm Carlos. I can test the translation." } },
    { id: 's5', at: 16500, who: 'host', lang: 'en', text: "Great. We ship the dashboard first. The deadline isn't decided yet.", tr: { es: 'Genial. Lanzamos primero el panel. Aún no se ha decidido la fecha límite.' } },
    { id: 's6', at: 21000, who: 'p4', lang: 'es', text: 'Me preocupa el retraso de la traducción para la demo.', tr: { en: "I'm worried about the translation delay for the demo." } },
    { id: 's7', at: 25000, who: 'p1', lang: 'en', text: "Let's measure it tonight.", tr: { es: 'Midámoslo esta noche.' } },
  ],
  signIn: { who: 'p4', at: 18500 },
  summary: (s) => ({
    ...base(s, 'Team sync'),
    decisions: [{ text: 'Ship the dashboard first.', by: nameOf(s, 'host'), evidence: ['s5'] }],
    actions: [
      { text: 'Build the captions UI', owner: 'Lily', deadline: null, evidence: ['s1'] },
      { text: 'Write the demo script', owner: 'Emily', deadline: null, evidence: ['s2'] },
      { text: 'Handle the audio capture', owner: 'Sam', deadline: null, evidence: ['s3'] },
      { text: 'Test the translation', owner: 'Carlos', deadline: null, evidence: ['s4'] },
    ],
    openQuestions: [{ text: 'What is the deadline? Not discussed.', evidence: ['s5'] }],
    flagged: [{ text: 'The translation delay may be too high for the demo.', note: 'Carlos raised this as a concern, not a confirmed problem.', evidence: ['s6'] }],
  }),
}

// ------------------------------------------------------------------------------------------------------------- dinner plan
const plan = (event: PlanEvent, afterMs?: number) => ({ afterMs, event })
const dinner: Scenario = {
  id: 'dinner', title: 'Dinner plan',
  cast: { p1: { label: 'P1', lang: 'pt' }, p2: { label: 'P2', lang: 'en' }, p3: { label: 'P3', lang: 'en' } },
  script: [
    { id: 'd1', at: 1500, who: 'host', lang: 'en', text: "Let's plan dinner for tonight. Any ideas?", tr: { es: 'Vamos a planear la cena de esta noche. ¿Alguna idea?', pt: 'Vamos planejar o jantar de hoje. Alguma ideia?' } },
    { id: 'd2', at: 5000, who: 'p1', name: 'Ana', lang: 'pt', text: 'Oi, eu sou a Ana. Eu só consigo chegar depois das 19h.', tr: { es: 'Hola, soy Ana. Solo puedo llegar después de las 7 PM.', en: "Hi, I'm Ana. I can only arrive after 7 PM." },
      plan: [plan({ type: 'plan.constraint', source: 'demo', constraint: { id: 'c-ana', participantId: 'p1', text: 'Ana can only arrive after 7 PM', evidence: [{ lineId: 'd2', quote: 'depois das 19h' }] } })] },
    { id: 'd3', at: 10500, who: 'p2', name: 'Ben', lang: 'en', text: "I'm Ben. How about dinner at 6 PM?", tr: { es: 'Soy Ben. ¿Qué tal si cenamos a las 6 PM?', pt: 'Sou o Ben. Que tal jantar às 18h?' },
      plan: [
        plan({ type: 'plan.upsert', source: 'demo', item: { id: 'dinner-time', kind: 'time', title: 'Dinner at 6 PM', status: 'proposed', evidence: [{ lineId: 'd3', quote: 'dinner at 6 PM' }] } }),
        plan({ type: 'plan.upsert', source: 'demo', item: { id: 'dinner-time', kind: 'time', title: 'Dinner at 6 PM', status: 'check',
          detail: 'Does 6 PM work for everyone? Ana mentioned she can only arrive after 7.',
          evidence: [{ lineId: 'd3', quote: 'dinner at 6 PM' }, { lineId: 'd2', quote: 'depois das 19h' }], relatedConstraintIds: ['c-ana'] } }, 1500)] },
    { id: 'd4', at: 17000, who: 'host', lang: 'en', text: "Hmm, Ana can't make 6. Would 7:30 work for everyone?", tr: { es: 'Hmm, Ana no puede a las 6. ¿Les parece bien a las 7:30?', pt: 'Hmm, a Ana não consegue às 18h. 19h30 funciona para todos?' } },
    { id: 'd5', at: 21500, who: 'p3', name: 'Maya', lang: 'en', text: "I'm Maya. 7:30 works for me.", tr: { es: 'Soy Maya. Las 7:30 me funciona.', pt: 'Sou a Maya. 19h30 funciona para mim.' } },
    { id: 'd6', at: 25000, who: 'p1', lang: 'pt', text: 'Sim, 19h30 é perfeito para mim.', tr: { es: 'Sí, las 7:30 PM me parece perfecto.', en: 'Yes, 7:30 PM is perfect for me.' } },
    { id: 'd7', at: 28500, who: 'p2', lang: 'en', text: '7:30 is fine by me too.', tr: { es: 'Las 7:30 también me parece bien.', pt: '19h30 também está bom para mim.' } },
    // Everyone present said yes out loud (Maya, Ana, Ben, and the host asked). Only now does the plan change.
    { id: 'd8', at: 32000, who: 'host', lang: 'en', text: 'Great. Dinner is at 7:30.', tr: { es: 'Genial. La cena es a las 7:30.', pt: 'Ótimo. O jantar é às 19h30.' },
      plan: [plan({ type: 'plan.upsert', source: 'demo', item: { id: 'dinner-time', kind: 'time', title: 'Dinner at 7:30', status: 'confirmed',
        evidence: [{ lineId: 'd5', quote: '7:30 works for me' }, { lineId: 'd6', quote: '19h30 é perfeito' }, { lineId: 'd7', quote: '7:30 is fine' }, { lineId: 'd8', quote: 'Dinner is at 7:30' }] } })] },
  ],
  signIn: { who: 'p1', at: 14000 },
  summary: (s) => ({
    ...base(s, 'Dinner plan'),
    decisions: [{ text: 'Dinner is at 7:30 PM.', by: 'Everyone who spoke', evidence: ['d5', 'd6', 'd7', 'd8'] }],
    actions: [], openQuestions: [], flagged: [],
  }),
}

export const SCENARIOS: Record<Scenario['id'], Scenario> = { standup, dinner }
