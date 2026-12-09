import { useCallback, useEffect, useState } from 'react'

const PREFIX = 'onesitio_cd:'

function readUntil(key: string): number {
  try {
    const raw = localStorage.getItem(PREFIX + key)
    const n = raw ? Number(raw) : 0
    return Number.isFinite(n) ? n : 0
  } catch {
    return 0
  }
}

function writeUntil(key: string, untilMs: number) {
  try {
    localStorage.setItem(PREFIX + key, String(untilMs))
  } catch {
    // ignore private browsing quota errors
  }
}

export function formatCooldown(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  const rem = s % 60
  return rem > 0 ? `${m}m ${rem}s` : `${m}m`
}

/**
 * Persistent client-side cooldown timer (survives page refreshes) to stop
 * spam clicking on auth emails, OTPs, form submissions, AI checks, and payments.
 */
export function useCooldown(key: string, durationSeconds: number) {
  const [until, setUntil] = useState<number>(() => readUntil(key))
  const [nowMs, setNowMs] = useState<number>(() => Date.now())

  const remainingMs = Math.max(0, until - nowMs)
  const remainingSec = Math.ceil(remainingMs / 1000)
  const active = remainingSec > 0

  useEffect(() => {
    if (!active) return
    const id = window.setInterval(() => setNowMs(Date.now()), 500)
    return () => window.clearInterval(id)
  }, [active])

  const trigger = useCallback(
    (overrideSeconds?: number) => {
      const secs = overrideSeconds ?? durationSeconds
      const nextUntil = Date.now() + secs * 1000
      writeUntil(key, nextUntil)
      setNowMs(Date.now())
      setUntil(nextUntil)
    },
    [key, durationSeconds],
  )

  return {
    active,
    remainingSec,
    label: formatCooldown(remainingSec),
    trigger,
  }
}

const STRIKE_PREFIX = 'onesitio_strikes:'

function readStrikes(key: string): number {
  try {
    const raw = localStorage.getItem(STRIKE_PREFIX + key)
    const n = raw ? Number(raw) : 0
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
  } catch {
    return 0
  }
}

function writeStrikes(key: string, count: number) {
  try {
    if (count <= 0) localStorage.removeItem(STRIKE_PREFIX + key)
    else localStorage.setItem(STRIKE_PREFIX + key, String(count))
  } catch {
    // ignore storage errors
  }
}

/**
 * Tracks consecutive failures (e.g. wrong password) in localStorage and locks
 * the action for `lockoutSeconds` after `maxStrikes` consecutive failures.
 */
export function useStrikeLockout(key: string, maxStrikes = 3, lockoutSeconds = 60) {
  const cd = useCooldown(`lock:${key}`, lockoutSeconds)
  const [strikes, setStrikes] = useState<number>(() => readStrikes(key))

  const recordFailure = useCallback(() => {
    const next = readStrikes(key) + 1
    if (next >= maxStrikes) {
      writeStrikes(key, 0)
      setStrikes(0)
      cd.trigger(lockoutSeconds)
      return { locked: true, attemptsLeft: 0 }
    }
    writeStrikes(key, next)
    setStrikes(next)
    return { locked: false, attemptsLeft: maxStrikes - next }
  }, [cd, key, lockoutSeconds, maxStrikes])

  const reset = useCallback(() => {
    writeStrikes(key, 0)
    setStrikes(0)
  }, [key])

  return {
    locked: cd.active,
    remainingSec: cd.remainingSec,
    label: cd.label,
    strikes,
    attemptsLeft: Math.max(0, maxStrikes - strikes),
    recordFailure,
    reset,
  }
}
