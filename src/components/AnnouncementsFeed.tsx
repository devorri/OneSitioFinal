import { useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'
import { useClock } from '../lib/clock'
import { fmtDate, relativeTime } from '../lib/format'
import { announcementCategoryMeta } from '../lib/settings'
import type { Announcement } from '../lib/types'
import { Pill } from './ui'

export default function AnnouncementsFeed({
  limit = 3,
  compact = false,
  showEmpty = false,
}: {
  limit?: number
  compact?: boolean
  showEmpty?: boolean
}) {
  const { now } = useClock()
  const [rows, setRows] = useState<Announcement[]>([])
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    let cancelled = false
    const load = () => {
      supabase
        .from('announcements')
        .select('*')
        .eq('published', true)
        .order('pinned', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(12)
        .then(({ data, error }) => {
          if (cancelled) return
          if (!error) setRows((data as Announcement[]) ?? [])
          setLoaded(true)
        })
    }
    load()

    const ch = supabase
      .channel('onesitio-announcements-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'announcements' }, load)
      .subscribe()

    return () => {
      cancelled = true
      supabase.removeChannel(ch)
    }
  }, [])

  // Hide announcements whose expiry date has passed (respects simulated clock!)
  const active = rows.filter((a) => !a.expires_at || new Date(a.expires_at).getTime() >= now.getTime()).slice(0, limit)

  if (!loaded) return null
  if (active.length === 0) {
    if (!showEmpty) return null
    return (
      <div className={compact ? 'small text-muted py-2' : 'panel text-center py-4 text-muted small'}>
        <i className="bi bi-megaphone me-2"></i>
        No active barangay announcements right now. Official advisories will appear here in real time.
      </div>
    )
  }

  return (
    <div className={compact ? 'd-grid gap-2 mb-4' : 'row g-3'}>
      {active.map((a) => {
        const meta = announcementCategoryMeta[a.category] ?? announcementCategoryMeta.general
        if (compact) {
          return (
            <div key={a.id} className={`note ${a.category === 'emergency' ? 'note-bad' : a.category === 'advisory' ? 'note-warn' : ''}`}>
              <i className={`bi ${meta.icon}`}></i>
              <div className="flex-grow-1">
                <div className="d-flex flex-wrap align-items-center gap-2 mb-1">
                  <span className="fw-semibold">{a.title}</span>
                  <Pill tone={meta.tone}>{meta.label}</Pill>
                  {a.pinned && <span className="small text-muted"><i className="bi bi-pin-angle-fill"></i> Pinned</span>}
                </div>
                <div className="small">{a.body}</div>
                <div className="small text-muted mt-1">
                  Posted {relativeTime(a.created_at, now)}
                  {a.expires_at ? ` · Until ${fmtDate(a.expires_at)}` : ''}
                </div>
              </div>
            </div>
          )
        }
        return (
          <div className="col-md-6 col-lg-4" key={a.id}>
            <div className="panel h-100 d-flex flex-column gap-2">
              <div className="d-flex align-items-center justify-content-between gap-2">
                <Pill tone={meta.tone}>{meta.label}</Pill>
                <span className="small text-muted">
                  {a.pinned && <i className="bi bi-pin-angle-fill me-1 text-primary" title="Pinned"></i>}
                  {fmtDate(a.created_at)}
                </span>
              </div>
              <h3 className="h6 mb-0">{a.title}</h3>
              <p className="small text-muted mb-0 flex-grow-1" style={{ whiteSpace: 'pre-line' }}>{a.body}</p>
              {a.expires_at && <div className="small text-muted">Valid until {fmtDate(a.expires_at)}</div>}
            </div>
          </div>
        )
      })}
    </div>
  )
}
