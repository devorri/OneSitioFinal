import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../supabaseClient'
import { usePageTitle } from '../../usePageTitle'
import { useClock } from '../../lib/clock'
import { concernCategoryMeta, concernPriorityMeta, concernStatusMeta } from '../../lib/concerns'
import { sendEmailNotification } from '../../lib/emailjs'
import { PUROKS, errMsg, fmtDateTime, fullName, relativeTime } from '../../lib/format'
import { mapsLink } from '../../lib/projectChecklist'
import { useRealtimeTables } from '../../lib/realtime'
import type { CommunityConcern, ConcernStatus } from '../../lib/types'
import { EmptyState, Modal, PageLoader, Pill } from '../../components/ui'
import { Pagination, usePagination } from '../../components/Pagination'
import { SinglePinMap } from '../../components/ProjectMap'

export default function StaffConcerns() {
  usePageTitle('Community concerns • Admin • OneSitio')
  const { now } = useClock()
  const [rows, setRows] = useState<CommunityConcern[] | null>(null)
  const [dbError, setDbError] = useState('')
  const [filter, setFilter] = useState<'active' | 'resolved' | 'all'>('active')
  const [purok, setPurok] = useState('all')
  const [q, setQ] = useState('')
  const [open, setOpen] = useState<CommunityConcern | null>(null)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    let cancelled = false
    supabase
      .from('community_concerns')
      .select('*, profiles:reporter_id(first_name, last_name, resident_code, email, mobile, purok)')
      .order('created_at', { ascending: false })
      .then(({ data, error }) => {
        if (cancelled) return
        if (error) {
          setDbError(errMsg(error))
          setRows([])
        } else {
          setDbError('')
          setRows((data as CommunityConcern[]) ?? [])
        }
      })
    return () => {
      cancelled = true
    }
  }, [reload])

  useRealtimeTables(['community_concerns'], () => setReload((n) => n + 1))

  const shown = useMemo(() => {
    const term = q.trim().toLowerCase()
    return (rows ?? []).filter((c) => {
      if (filter === 'active' && !['open', 'in_progress'].includes(c.status)) return false
      if (filter === 'resolved' && !['resolved', 'closed'].includes(c.status)) return false
      if (purok !== 'all' && c.purok !== purok) return false
      if (!term) return true
      const reporter = c.profiles ? fullName(c.profiles) : ''
      return `${c.ticket_code} ${c.title} ${c.description} ${c.purok ?? ''} ${c.location_detail ?? ''} ${reporter}`.toLowerCase().includes(term)
    })
  }, [rows, filter, purok, q])

  const pager = usePagination(shown, 10)

  if (rows === null) return <PageLoader />

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Community concerns</h1>
          <p className="page-sub">Track and respond to resident-reported neighborhood issues (streetlights, drainage, garbage, roads, safety).</p>
        </div>
      </div>

      {dbError && (
        <div className="note note-warn mb-4">
          <i className="bi bi-exclamation-triangle"></i>
          <span>Run <code>supabase/community_and_settings.sql</code> in Supabase SQL Editor to enable community concerns. ({dbError})</span>
        </div>
      )}

      <div className="panel">
        <div className="panel-head flex-wrap gap-2">
          <div className="seg">
            <button type="button" className={filter === 'active' ? 'active' : ''} onClick={() => setFilter('active')}>
              Open ({rows.filter((r) => ['open', 'in_progress'].includes(r.status)).length})
            </button>
            <button type="button" className={filter === 'resolved' ? 'active' : ''} onClick={() => setFilter('resolved')}>
              Resolved ({rows.filter((r) => ['resolved', 'closed'].includes(r.status)).length})
            </button>
            <button type="button" className={filter === 'all' ? 'active' : ''} onClick={() => setFilter('all')}>All</button>
          </div>
          <div className="d-flex flex-wrap gap-2">
            <select className="form-select form-select-sm" style={{ width: 'auto' }} value={purok} onChange={(e) => setPurok(e.target.value)} aria-label="Filter by purok">
              <option value="all">All Puroks</option>
              {PUROKS.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
            <input className="form-control form-control-sm" style={{ minWidth: 220 }} placeholder="Search ticket, issue, resident…" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
        </div>

        {shown.length === 0 ? (
          <EmptyState icon="bi-life-preserver" title="No concerns to show" text="No tickets match this filter." />
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Ticket</th><th>Concern</th><th>Resident &amp; location</th><th>Filed</th><th className="text-end">Status</th></tr></thead>
              <tbody>
                {pager.slice.map((c) => {
                  const cat = concernCategoryMeta[c.category] ?? concernCategoryMeta.other
                  const st = concernStatusMeta[c.status] ?? concernStatusMeta.open
                  const pr = concernPriorityMeta[c.priority] ?? concernPriorityMeta.normal
                  return (
                    <tr key={c.id} className="clickable" onClick={() => setOpen(c)}>
                      <td className="mono">{c.ticket_code}</td>
                      <td>
                        <div className="fw-medium d-flex align-items-center gap-2 flex-wrap">
                          <span>{c.title}</span>
                          {c.priority === 'urgent' && <Pill tone={pr.tone}>{pr.label}</Pill>}
                        </div>
                        <div className="small text-muted"><i className={`bi ${cat.icon} me-1`}></i>{cat.label}</div>
                      </td>
                      <td className="small">
                        <div>{c.profiles ? fullName(c.profiles) : 'Resident'}</div>
                        <div className="text-muted">{[c.purok, c.location_detail].filter(Boolean).join(' · ') || '—'}</div>
                      </td>
                      <td className="small text-muted">{relativeTime(c.created_at, now)}</td>
                      <td className="text-end"><Pill tone={st.tone}>{st.label}</Pill></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            <Pagination page={pager.page} totalPages={pager.totalPages} total={pager.total} onChange={pager.setPage} />
          </div>
        )}
      </div>

      {open && (
        <HandleConcernModal
          concern={open}
          onClose={() => setOpen(null)}
          onSaved={() => {
            setOpen(null)
            setReload((n) => n + 1)
          }}
        />
      )}
    </>
  )
}

function HandleConcernModal({ concern, onClose, onSaved }: { concern: CommunityConcern; onClose: () => void; onSaved: () => void }) {
  const [status, setStatus] = useState<ConcernStatus>(concern.status === 'open' ? 'in_progress' : concern.status)
  const [response, setResponse] = useState(concern.staff_response ?? '')
  const [photoUrl, setPhotoUrl] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!concern.photo_path) return
    supabase.storage.from('concern-photos').createSignedUrl(concern.photo_path, 600).then(({ data }) => setPhotoUrl(data?.signedUrl ?? null))
  }, [concern.photo_path])

  const save = async () => {
    if ((status === 'resolved' || status === 'closed') && response.trim().length < 8) {
      return setError('Write a brief update for the resident explaining what action was taken.')
    }
    setBusy(true)
    setError('')
    const { error: dbErr } = await supabase
      .from('community_concerns')
      .update({ status, staff_response: response.trim() || null })
      .eq('id', concern.id)
    setBusy(false)
    if (dbErr) return setError(errMsg(dbErr))
    if (concern.profiles?.email) {
      void sendEmailNotification({
        toEmail: concern.profiles.email,
        toName: fullName(concern.profiles) || concern.profiles.email,
        subject: `[OneSitio] ${concern.ticket_code} Updated · ${concernStatusMeta[status].label}`,
        title: `Update on your concern: ${concern.title}`,
        message: response.trim() || `Your concern status was updated to ${concernStatusMeta[status].label}.`,
        referenceCode: concern.ticket_code,
        status: concernStatusMeta[status].label,
        actionPath: '/app/concerns',
      })
    }
    onSaved()
  }

  const cat = concernCategoryMeta[concern.category] ?? concernCategoryMeta.other
  const pr = concernPriorityMeta[concern.priority] ?? concernPriorityMeta.normal

  return (
    <Modal
      open
      wide
      onClose={onClose}
      title={`${concern.ticket_code} · ${concern.title}`}
      footer={
        <>
          <Link to={`/admin/residents/${concern.reporter_id}`} className="btn btn-line me-auto" onClick={onClose}>
            Resident record
          </Link>
          <button type="button" className="btn btn-line" onClick={onClose}>Close</button>
          <button type="button" className="btn btn-ink" onClick={save} disabled={busy}>
            {busy && <span className="spinner-border spinner-border-sm" aria-hidden="true"></span>} Save update
          </button>
        </>
      }
    >
      <div className="d-flex flex-wrap gap-2 mb-3">
        <Pill tone={pr.tone}>{pr.label} priority</Pill>
        <Pill tone="gray">{cat.label}</Pill>
      </div>
      <dl className="kv mb-3">
        <dt>Reported by</dt><dd>{concern.profiles ? `${fullName(concern.profiles)} (${concern.profiles.mobile || concern.profiles.email || ''})` : 'Resident'}</dd>
        <dt>Location</dt><dd>{[concern.purok, concern.location_detail].filter(Boolean).join(' · ') || '—'}</dd>
        <dt>Filed</dt><dd>{fmtDateTime(concern.created_at)}</dd>
        <dt>Details</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{concern.description}</dd>
      </dl>

      {photoUrl && <a href={photoUrl} target="_blank" rel="noreferrer"><img src={photoUrl} alt="Concern photo" className="upload-preview mb-3" /></a>}

      {concern.latitude != null && concern.longitude != null && (
        <div className="mb-3">
          <div className="d-flex justify-content-between align-items-center mb-1">
            <span className="form-label mb-0">GPS location</span>
            <a className="small" href={mapsLink(concern.latitude, concern.longitude)} target="_blank" rel="noreferrer">Open in Google Maps</a>
          </div>
          <SinglePinMap lat={concern.latitude} lng={concern.longitude} label={concern.title} height={200} />
        </div>
      )}

      <div className="row g-2 pt-3 border-top">
        <div className="col-md-4">
          <label className="form-label">Status</label>
          <select className="form-select" value={status} onChange={(e) => setStatus(e.target.value as ConcernStatus)}>
            {(Object.keys(concernStatusMeta) as ConcernStatus[]).map((s) => (
              <option key={s} value={s}>{concernStatusMeta[s].label}</option>
            ))}
          </select>
        </div>
        <div className="col-md-8">
          <label className="form-label">Official response to resident</label>
          <textarea className="form-control" rows={3} value={response} onChange={(e) => setResponse(e.target.value)} placeholder="e.g. Barangay tanods & maintenance team scheduled repair for tomorrow morning." />
        </div>
        {error && <div className="col-12"><div className="field-error">{error}</div></div>}
      </div>
    </Modal>
  )
}
