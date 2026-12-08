import { createContext, useContext } from 'react'

const STORAGE_KEY = 'onesitio-sim-offset-sec'
const MAX_OFFSET_SEC = 10 * 365 * 24 * 3600 // ±10 years

let currentOffsetSeconds = loadStoredOffset()
const listeners = new Set<() => void>()

function loadStoredOffset(): number {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    const n = raw ? Number(raw) : 0
    return Number.isFinite(n) ? clampOffset(n) : 0
  } catch {
    return 0
  }
}

export function clampOffset(seconds: number): number {
  if (!Number.isFinite(seconds)) return 0
  return Math.max(-MAX_OFFSET_SEC, Math.min(MAX_OFFSET_SEC, Math.round(seconds)))
}

export function getClockOffsetSeconds(): number {
  return currentOffsetSeconds
}

export function setMemoryClockOffset(seconds: number, persistLocal = true) {
  currentOffsetSeconds = clampOffset(seconds)
  if (persistLocal) {
    try {
      if (currentOffsetSeconds === 0) localStorage.removeItem(STORAGE_KEY)
      else localStorage.setItem(STORAGE_KEY, String(currentOffsetSeconds))
    } catch {
      /* ignore */
    }
  }
  listeners.forEach((fn) => fn())
}

export function subscribeClock(fn: () => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

/** Effective current Date (real time + active simulation offset). */
export function appNow(): Date {
  return new Date(Date.now() + currentOffsetSeconds * 1000)
}

/** Effective today's date in YYYY-MM-DD (Manila timezone). */
export function appTodayIso(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(appNow())
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? ''
  return `${get('year')}-${get('month')}-${get('day')}`
}

/** Formats an offset in seconds as a human-readable jump delta, e.g. "+3d 2h" or "-5d". */
export function formatOffset(seconds: number): string {
  if (seconds === 0) return 'Live'
  const sign = seconds > 0 ? '+' : '−'
  let rem = Math.abs(seconds)
  const years = Math.floor(rem / (365 * 86400))
  rem %= 365 * 86400
  const days = Math.floor(rem / 86400)
  rem %= 86400
  const hours = Math.floor(rem / 3600)
  rem %= 3600
  const mins = Math.floor(rem / 60)
  const parts: string[] = []
  if (years) parts.push(`${years}y`)
  if (days) parts.push(`${days}d`)
  if (hours && parts.length < 2) parts.push(`${hours}h`)
  if (mins && parts.length < 2) parts.push(`${mins}m`)
  return `${sign}${parts.join(' ') || `${rem}s`}`
}

export interface JumpDelta {
  minutes?: number
  hours?: number
  days?: number
  months?: number
  years?: number
}

export interface ClockState {
  now: Date
  offsetSeconds: number
  isSimulated: boolean
  /** 'global' = synced via Supabase app_settings; 'local' = browser-only preview */
  syncMode: 'global' | 'local'
  dbReady: boolean
  busy: boolean
  error: string | null
  setOffset: (seconds: number) => Promise<void>
  jumpBy: (delta: JumpDelta) => Promise<void>
  jumpTo: (target: Date) => Promise<void>
  reset: () => Promise<void>
}

export const ClockContext = createContext<ClockState | null>(null)

export function useClock(): ClockState {
  const ctx = useContext(ClockContext)
  if (!ctx) throw new Error('useClock must be used inside <ClockProvider>')
  return ctx
}
