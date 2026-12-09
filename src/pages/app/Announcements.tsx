import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../../supabaseClient'
import { usePageTitle } from '../../usePageTitle'
import { useClock } from '../../lib/clock'
import { fmtDate, fmtDateTime, relativeTime } from '../../lib/format'
import { announcementCategoryMeta } from '../../lib/settings'
import { useRealtimeTables } from '../../lib/realtime'
import type { Announcement, AnnouncementCategory } from '../../lib/types'
import { Pagination, usePagination } from '../../components/Pagination'
import { EmptyState, PageLoader, Pill } from '../../components/ui'

export default function ResidentAnnouncements() {
  usePageTitle('Announcements • OneSitio')
  const { now } = useClock()
  const [rows, setRows] = useState<Announcement[] | null>(null)
  const [cat, setCat] = useState<AnnouncementCategory | 'all'>('all')
  const [q, setQ] = useState('')
  const [reload, setReload] = useState(0)

  useEffect(() => {
    let cancelled = false
    supabase
      .from('announcements')
      .select('*')
      .eq('published', true)
      .order('pinned', { ascending: false })
      .order('created_at', { ascending: false })
      .then(({ data }) => {
        if (!cancelled) setRows((data as Announcement[]) ?? [])
      })
    return () => {
      cancelled = true
    }
  }, [reload])

  useRealtimeTables(['announcements'], () => setReload((n) => n + 1))

  const active = useMemo(() => {
    const term = q.trim().toLowerCase()
    return (rows ?? []).filter((a) => {
      if (a.expires_at && new Date(a.expires_at).getTime() < now.getTime()) return false
      if (cat !== 'all' && a.category !== cat) return false
      if (!term) return true
      return `${a.title} ${a.body} ${a.category}`.toLowerCase().includes(term)
    })
  }, [rows, now, cat, q])

  const pager = usePagination(active, 10)

  if (rows === null) return <PageLoader />

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Announcements</h1>
          <p className="page-sub">Official advisories, schedules, medical missions, and updates from Barangay Talampas.</p>
        </div>
      </div>

      <div className="panel">
        <div className="panel-head flex-wrap gap-2">
          <div className="seg">
            <button type="button" className={cat === 'all' ? 'active' : ''} onClick={() => setCat('all')}>All</button>
            {(Object.keys(announcementCategoryMeta) as AnnouncementCategory[]).map((k) => (
              <button key={k} type="button" className={cat === k ? 'active' : ''} onClick={() => setCat(k)}>
                {announcementCategoryMeta[k].label}
              </button>
            ))}
          </div>
          <input
            className="form-control form-control-sm"
            style={{ maxWidth: 240 }}
            placeholder="Search announcements…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>

        {active.length === 0 ? (
          <EmptyState
            icon="bi-megaphone"
            title="No announcements yet"
            text="Official barangay advisories, ayuda schedules, and flood alerts posted by the Barangay Admin will appear here in real time."
          />
        ) : (
          <div className="d-grid gap-3">
            {pager.slice.map((a) => {
              const meta = announcementCategoryMeta[a.category] ?? announcementCategoryMeta.general
              return (
                <article
                  key={a.id}
                  className={`border rounded-3 p-3 ${a.category === 'emergency' ? 'border-danger-subtle bg-danger-subtle bg-opacity-10' : ''}`}
                >
                  <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-2">
                    <div className="d-flex flex-wrap align-items-center gap-2">
                      <Pill tone={meta.tone}><i className={`bi ${meta.icon} me-1`}></i>{meta.label}</Pill>
                      {a.pinned && (
                        <span className="small text-primary fw-medium">
                          <i className="bi bi-pin-angle-fill me-1"></i>Pinned
                        </span>
                      )}
                    </div>
                    <span className="small text-muted" title={fmtDateTime(a.created_at)}>
                      Posted {relativeTime(a.created_at, now)} · {fmtDate(a.created_at)}
                    </span>
                  </div>
                  <h2 className="h6 mb-1">{a.title}</h2>
                  <p className="small text-muted mb-0" style={{ whiteSpace: 'pre-line' }}>{a.body}</p>
                  {a.expires_at && (
                    <div className="small text-muted mt-2">
                      <i className="bi bi-calendar-event me-1"></i>Valid until {fmtDate(a.expires_at)}
                    </div>
                  )}
                </article>
              )
            })}
            <Pagination page={pager.page} totalPages={pager.totalPages} total={pager.total} onChange={pager.setPage} />
          </div>
        )}
      </div>
    </>
  )
}
