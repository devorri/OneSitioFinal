import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { useAuth } from '../auth/context'
import { errMsg, fmtDateTime } from '../lib/format'
import { mapsLink, reportReasonLabel, reportStatusMeta } from '../lib/projectChecklist'
import { useRealtimeTables } from '../lib/realtime'
import type { ProjectReport, ReportStatus } from '../lib/types'
import { EmptyState, Modal, Pill, SkeletonRows } from './ui'
import { Pagination, usePagination } from './Pagination'

type Scope = 'staff' | 'dpwh' | 'mine'

export default function ReportsList({ scope, projectId, title = 'Citizen reports' }: { scope: Scope; projectId?: string; title?: string }) {
  const [rows, setRows] = useState<ProjectReport[] | null>(null)
  const [filter, setFilter] = useState<'active' | 'all'>(scope === 'mine' ? 'all' : 'active')
  const [open, setOpen] = useState<ProjectReport | null>(null)
  const [reload, setReload] = useState(0)
  const { user } = useAuth()
  const uid = user?.id

  useEffect(() => {
    let cancelled = false
    // Never fetch reporter_id for staff/admin/DPWH views so citizen reporters stay anonymous even in network payloads
    const cols =
      scope === 'mine'
        ? '*, projects(title, location)'
        : 'id, project_id, reason, details, evidence_path, latitude, longitude, status, response, handled_by, handled_at, created_at, projects(title, location)'
    let q = supabase.from('project_reports').select(cols).order('created_at', { ascending: false })
    if (projectId) q = q.eq('project_id', projectId)
    if (scope === 'mine' && uid) q = q.eq('reporter_id', uid)
    if (filter === 'active') q = q.in('status', ['open', 'under_review'])
    q.then(({ data }) => {
      if (!cancelled) setRows((data as unknown as ProjectReport[]) ?? [])
    })
    return () => {
      cancelled = true
    }
  }, [projectId, filter, reload, scope, uid])

  useRealtimeTables(['project_reports'], () => setReload((n) => n + 1), { debounceMs: 400 })

  const pager = usePagination(rows ?? [], 10)
  const projectLink = (id: string) => (scope === 'dpwh' ? `/dpwh/projects/${id}` : scope === 'staff' ? `/admin/projects/${id}` : `/projects/${id}`)

  return (
    <div className="panel">
      <div className="panel-head">
        <h2>{title}</h2>
        {scope !== 'mine' && (
          <div className="seg">
            <button type="button" className={filter === 'active' ? 'active' : ''} onClick={() => setFilter('active')}>Open</button>
            <button type="button" className={filter === 'all' ? 'active' : ''} onClick={() => setFilter('all')}>All</button>
          </div>
        )}
      </div>
      {rows && rows.length === 0 ? (
        <EmptyState icon="bi-flag" title={filter === 'active' ? 'No open reports' : 'No reports yet'} />
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                {!projectId && <th>Project</th>}
                <th>Reason</th>
                <th>Filed</th>
                <th className="text-end">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows === null && <SkeletonRows rows={3} cols={projectId ? 3 : 4} />}
              {pager.slice.map((r) => (
                <tr key={r.id} className="clickable" onClick={() => setOpen(r)}>
                  {!projectId && (
                    <td>
                      <div className="fw-medium">{r.projects?.title ?? '—'}</div>
                      <div className="small text-muted">{r.projects?.location}</div>
                    </td>
                  )}
                  <td>
                    <div className="small fw-medium">{reportReasonLabel[r.reason]}</div>
                    <div className="small text-muted text-truncate" style={{ maxWidth: 360 }}>{r.details}</div>
                  </td>
                  <td className="small text-muted">{fmtDateTime(r.created_at)}</td>
                  <td className="text-end"><Pill tone={reportStatusMeta[r.status].tone}>{reportStatusMeta[r.status].label}</Pill></td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows !== null && <Pagination page={pager.page} totalPages={pager.totalPages} total={pager.total} onChange={pager.setPage} />}
        </div>
      )}

      {open && (
        <ReportModal
          report={open}
          canHandle={scope !== 'mine'}
          projectHref={projectLink(open.project_id)}
          onClose={() => setOpen(null)}
          onSaved={() => { setOpen(null); setReload((n) => n + 1) }}
        />
      )}
    </div>
  )
}

function ReportModal({ report, canHandle, projectHref, onClose, onSaved }: { report: ProjectReport; canHandle: boolean; projectHref: string; onClose: () => void; onSaved: () => void }) {
  const [status, setStatus] = useState<ReportStatus>(report.status === 'open' && canHandle ? 'under_review' : report.status)
  const [response, setResponse] = useState(report.response ?? '')
  const [photo, setPhoto] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!report.evidence_path) return
    supabase.storage.from('report-evidence').createSignedUrl(report.evidence_path, 600).then(({ data }) => setPhoto(data?.signedUrl ?? null))
  }, [report.evidence_path])

  const save = async () => {
    if ((status === 'resolved' || status === 'dismissed') && response.trim().length < 10) {
      return setError('Write a response the resident will see (at least 10 characters).')
    }
    setBusy(true)
    setError('')
    const { error: e } = await supabase.from('project_reports').update({ status, response: response.trim() || null }).eq('id', report.id)
    setBusy(false)
    if (e) return setError(errMsg(e))
    onSaved()
  }

  return (
    <Modal
      open
      wide
      onClose={onClose}
      title="Citizen report"
      footer={
        <>
          <Link to={projectHref} className="btn btn-line me-auto">Open project</Link>
          <button type="button" className="btn btn-line" onClick={onClose}>Close</button>
          {canHandle && <button type="button" className="btn btn-ink" onClick={save} disabled={busy}>Save</button>}
        </>
      }
    >
      <dl className="kv mb-3">
        <dt>Project</dt><dd>{report.projects?.title ?? '—'}</dd>
        <dt>Reason</dt><dd>{reportReasonLabel[report.reason]}</dd>
        <dt>Details</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{report.details}</dd>
        <dt>Filed</dt><dd>{fmtDateTime(report.created_at)}{canHandle && <span className="text-muted"> · reporter kept anonymous</span>}</dd>
        {report.latitude != null && report.longitude != null && (
          <>
            <dt>Site location</dt>
            <dd><a href={mapsLink(report.latitude, report.longitude)} target="_blank" rel="noreferrer"><i className="bi bi-geo-alt"></i> {report.latitude.toFixed(5)}, {report.longitude.toFixed(5)}</a></dd>
          </>
        )}
        <dt>Status</dt><dd><Pill tone={reportStatusMeta[report.status].tone}>{reportStatusMeta[report.status].label}</Pill></dd>
        {!canHandle && <><dt>Response</dt><dd>{report.response || <span className="text-muted">Wala pang sagot.</span>}</dd></>}
      </dl>
      {photo && (
        <div className="mb-3">
          <div className="form-label">Submitted project site photo <span className="text-muted">(anonymous)</span></div>
          <a href={photo} target="_blank" rel="noreferrer"><img src={photo} alt="Project site evidence" className="upload-preview" /></a>
        </div>
      )}

      {canHandle && (
        <div className="row g-2">
          <div className="col-md-4">
            <label className="form-label">Status</label>
            <select className="form-select" value={status} onChange={(e) => setStatus(e.target.value as ReportStatus)}>
              {(Object.keys(reportStatusMeta) as ReportStatus[]).map((s) => <option key={s} value={s}>{reportStatusMeta[s].label}</option>)}
            </select>
          </div>
          <div className="col-md-8">
            <label className="form-label">Response to resident</label>
            <textarea className="form-control" rows={3} value={response} onChange={(e) => setResponse(e.target.value)} placeholder="What was checked and what will be done. Resolved/dismissed responses go on the public ledger." />
          </div>
          {error && <div className="col-12"><div className="field-error">{error}</div></div>}
        </div>
      )}
    </Modal>
  )
}
