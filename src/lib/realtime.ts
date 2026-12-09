import { useEffect, useRef } from 'react'
import { supabase } from '../supabaseClient'

interface Options {
  /** Turn subscription on/off (default true) */
  enabled?: boolean
  /** Coalesce bursts of DB changes from multi-table triggers (default 350ms) */
  debounceMs?: number
  /** Optional Postgres filter, e.g. `id=eq.${userId}` (applied when subscribing to 1 table) */
  filter?: string
}

let channelSeq = 0

/**
 * Subscribes to Supabase Realtime `postgres_changes` on one or more `public` tables
 * and invokes `onChange` (debounced) whenever rows are inserted, updated, or deleted.
 *
 * Uses a ref for `onChange` so component re-renders never tear down the WebSocket.
 */
export function useRealtimeTables(tables: readonly string[], onChange: () => void, opts: Options = {}) {
  const { enabled = true, debounceMs = 350, filter } = opts
  const onChangeRef = useRef(onChange)

  useEffect(() => {
    onChangeRef.current = onChange
  }, [onChange])

  const key = tables.join(',')

  useEffect(() => {
    if (!enabled || !key) return
    const list = key.split(',').filter(Boolean)
    if (list.length === 0) return

    let timer: number | null = null
    const trigger = () => {
      if (timer !== null) window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        timer = null
        onChangeRef.current()
      }, debounceMs)
    }

    const chName = `os-rt-${++channelSeq}-${key.replace(/,/g, '_')}`
    let ch = supabase.channel(chName)
    for (const table of list) {
      ch = ch.on(
        'postgres_changes',
        filter && list.length === 1
          ? { event: '*', schema: 'public', table, filter }
          : { event: '*', schema: 'public', table },
        trigger,
      )
    }
    ch.subscribe()

    return () => {
      if (timer !== null) window.clearTimeout(timer)
      supabase.removeChannel(ch)
    }
  }, [enabled, key, debounceMs, filter])
}
