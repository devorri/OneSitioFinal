import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { supabase } from '../supabaseClient'
import { useAuth } from '../auth/context'
import { errMsg } from './format'
import {
  ClockContext,
  appNow,
  clampOffset,
  getClockOffsetSeconds,
  setMemoryClockOffset,
  subscribeClock,
  type JumpDelta,
} from './clock'

export default function ClockProvider({ children }: { children: ReactNode }) {
  const { isStaff, isDpwh } = useAuth()
  const canSyncGlobal = isStaff || isDpwh

  const [offsetSeconds, setOffsetSeconds] = useState<number>(getClockOffsetSeconds)
  const [now, setNow] = useState<Date>(appNow)
  const [dbReady, setDbReady] = useState(false)
  const [syncMode, setSyncMode] = useState<'global' | 'local'>('local')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Keep React state synced with module-level clock offset
  useEffect(() => {
    return subscribeClock(() => {
      setOffsetSeconds(getClockOffsetSeconds())
      setNow(appNow())
    })
  }, [])

  // Tick every second using the active offset
  useEffect(() => {
    const id = window.setInterval(() => setNow(appNow()), 1000)
    return () => window.clearInterval(id)
  }, [])

  // Sync with public.app_settings if the migration has been applied
  useEffect(() => {
    let cancelled = false
    supabase
      .from('app_settings')
      .select('time_offset_seconds')
      .eq('id', 1)
      .maybeSingle()
      .then(({ data, error: qErr }) => {
        if (cancelled) return
        if (!qErr && data) {
          setDbReady(true)
          const dbOffset = Number(data.time_offset_seconds ?? 0)
          // If DB has an active offset (or local is 0), adopt DB value
          if (dbOffset !== 0 || getClockOffsetSeconds() === 0) {
            setMemoryClockOffset(dbOffset, true)
            setSyncMode('global')
          }
        }
      })

    const channel = supabase
      .channel('onesitio-clock-sync')
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'app_settings', filter: 'id=eq.1' },
        (payload) => {
          const next = Number((payload.new as { time_offset_seconds?: number }).time_offset_seconds ?? 0)
          setDbReady(true)
          setSyncMode('global')
          setMemoryClockOffset(next, true)
        },
      )
      .subscribe()

    return () => {
      cancelled = true
      supabase.removeChannel(channel)
    }
  }, [])

  const setOffset = useCallback(
    async (seconds: number) => {
      const clamped = clampOffset(seconds)
      setError(null)
      if (canSyncGlobal && dbReady) {
        setBusy(true)
        const { error: rpcErr } = await supabase.rpc('set_time_offset', { p_offset_seconds: clamped })
        setBusy(false)
        if (rpcErr) {
          // Fall back to local preview so testing never blocks
          setError(`Synced locally only (${errMsg(rpcErr)})`)
          setSyncMode('local')
          setMemoryClockOffset(clamped, true)
          return
        }
        setSyncMode('global')
        setMemoryClockOffset(clamped, true)
      } else {
        setSyncMode('local')
        setMemoryClockOffset(clamped, true)
      }
    },
    [canSyncGlobal, dbReady],
  )

  const jumpTo = useCallback(
    async (target: Date) => {
      if (Number.isNaN(target.getTime())) return
      const secs = Math.round((target.getTime() - Date.now()) / 1000)
      await setOffset(secs)
    },
    [setOffset],
  )

  const jumpBy = useCallback(
    async (delta: JumpDelta) => {
      const base = appNow()
      const next = new Date(base.getTime())
      if (delta.years) next.setFullYear(next.getFullYear() + delta.years)
      if (delta.months) next.setMonth(next.getMonth() + delta.months)
      if (delta.days) next.setDate(next.getDate() + delta.days)
      if (delta.hours) next.setHours(next.getHours() + delta.hours)
      if (delta.minutes) next.setMinutes(next.getMinutes() + delta.minutes)
      await jumpTo(next)
    },
    [jumpTo],
  )

  const reset = useCallback(async () => {
    await setOffset(0)
  }, [setOffset])

  const value = useMemo(
    () => ({
      now,
      offsetSeconds,
      isSimulated: offsetSeconds !== 0,
      syncMode,
      dbReady,
      busy,
      error,
      setOffset,
      jumpBy,
      jumpTo,
      reset,
    }),
    [now, offsetSeconds, syncMode, dbReady, busy, error, setOffset, jumpBy, jumpTo, reset],
  )

  return <ClockContext.Provider value={value}>{children}</ClockContext.Provider>
}
