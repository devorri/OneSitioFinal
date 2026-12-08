import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { supabase } from '../supabaseClient'
import type { BarangaySettings, FaqItem } from './types'
import { DEFAULT_FAQS, DEFAULT_SETTINGS, SettingsContext } from './settings'

function normalizeRow(row: Record<string, unknown> | null | undefined): BarangaySettings {
  if (!row) return DEFAULT_SETTINGS
  const rawFaqs = Array.isArray(row.faqs)
    ? (row.faqs as FaqItem[]).filter((x) => x && typeof x.q === 'string' && typeof x.a === 'string')
    : DEFAULT_FAQS
  return {
    barangay_name: typeof row.barangay_name === 'string' && row.barangay_name.trim() ? row.barangay_name : DEFAULT_SETTINGS.barangay_name,
    hall_address: typeof row.hall_address === 'string' && row.hall_address.trim() ? row.hall_address : DEFAULT_SETTINGS.hall_address,
    office_hours_label:
      typeof row.office_hours_label === 'string' && row.office_hours_label.trim() ? row.office_hours_label : DEFAULT_SETTINGS.office_hours_label,
    open_hour: typeof row.open_hour === 'number' ? row.open_hour : DEFAULT_SETTINGS.open_hour,
    close_hour: typeof row.close_hour === 'number' ? row.close_hour : DEFAULT_SETTINGS.close_hour,
    contact_phone: typeof row.contact_phone === 'string' ? row.contact_phone : null,
    contact_email: typeof row.contact_email === 'string' ? row.contact_email : null,
    captain_name: typeof row.captain_name === 'string' && row.captain_name.trim() ? row.captain_name : DEFAULT_SETTINGS.captain_name,
    secretary_name: typeof row.secretary_name === 'string' && row.secretary_name.trim() ? row.secretary_name : DEFAULT_SETTINGS.secretary_name,
    treasurer_name: typeof row.treasurer_name === 'string' && row.treasurer_name.trim() ? row.treasurer_name : DEFAULT_SETTINGS.treasurer_name,
    faqs: rawFaqs.length ? rawFaqs : DEFAULT_FAQS,
  }
}

export default function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<BarangaySettings>(DEFAULT_SETTINGS)
  const [dbReady, setDbReady] = useState(false)

  const refresh = useCallback(async () => {
    const { data, error } = await supabase.from('app_settings').select('*').eq('id', 1).maybeSingle()
    if (!error && data) {
      const hasSettingsCols = 'barangay_name' in data
      setDbReady(hasSettingsCols)
      setSettings(normalizeRow(data as Record<string, unknown>))
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    Promise.resolve().then(() => {
      if (!cancelled) refresh()
    })

    const channel = supabase
      .channel('onesitio-settings-sync')
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'app_settings', filter: 'id=eq.1' },
        (payload) => {
          const row = payload.new as Record<string, unknown>
          if ('barangay_name' in row) {
            setDbReady(true)
            setSettings(normalizeRow(row))
          }
        },
      )
      .subscribe()

    return () => {
      cancelled = true
      supabase.removeChannel(channel)
    }
  }, [refresh])

  const value = useMemo(() => ({ settings, dbReady, refresh }), [settings, dbReady, refresh])
  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>
}
