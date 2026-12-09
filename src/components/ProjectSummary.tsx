import { useClock } from '../lib/clock'
import { fmtDate, fmtDateTime, peso, projectScheduleInfo, projectStatusMeta } from '../lib/format'
import { computeProjectMilestones, mapsLink, verdictMeta } from '../lib/projectChecklist'
import type { Project, ProjectFile, ProjectVerificationRow } from '../lib/types'
import { Pill } from './ui'
import { ReportCountChip, VerificationBadge } from './ProjectBits'

export function ProjectSummary({ project: p, reports, publicText = false }: { project: Project; reports?: { open: number; total: number }; publicText?: boolean }) {
  const { now } = useClock()
  const over = p.contract_amount != null && p.budget > 0 && p.contract_amount > p.budget
  const sched = projectScheduleInfo(p, now)
  return (
    <div className="panel">
      {p.image_url && <img src={p.image_url} alt={p.title} className="project-hero" loading="lazy" decoding="async" />}
      <div className="d-flex flex-wrap gap-2 align-items-center mb-2">
        <Pill tone={projectStatusMeta[p.status].tone}>{projectStatusMeta[p.status].label}</Pill>
        <VerificationBadge status={p.verification_status} publicText={publicText} />
        {sched && <Pill tone={sched.tone}>{sched.label}</Pill>}
        {reports && <ReportCountChip open={reports.open} total={reports.total} />}
      </div>
      <h1 className="h3 mb-1">{p.title}</h1>
      <p className="text-muted mb-3">{p.description}</p>

      {p.verification_remarks && (p.verification_status === 'needs_revision' || p.verification_status === 'flagged' || p.verification_status === 'verified') && (
        <div className={`note ${p.verification_status === 'flagged' ? 'note-bad' : p.verification_status === 'verified' ? 'note-ok' : 'note-warn'} mb-3`}>
          <i className="bi bi-chat-left-text"></i>
          <span><b>DPWH remarks:</b> {p.verification_remarks}</span>
        </div>
      )}

      <dl className="kv">
        <dt>Location</dt>
        <dd>
          {p.location || '—'}
          {p.latitude != null && p.longitude != null && (
            <> · <a href={mapsLink(p.latitude, p.longitude)} target="_blank" rel="noreferrer"><i className="bi bi-geo-alt"></i> Map</a></>
          )}
        </dd>
        {p.project_code && <><dt>Project code</dt><dd className="mono">{p.project_code}</dd></>}
        {p.category && <><dt>Category</dt><dd>{p.category}</dd></>}
        <dt>Approved budget (ABC)</dt><dd>{peso(p.budget)}</dd>
        <dt>Contract amount</dt>
        <dd>
          {p.contract_amount != null ? peso(p.contract_amount) : '—'}
          {over && <span className="text-danger small"> · exceeds the approved budget</span>}
        </dd>
        <dt>Source of fund</dt><dd>{p.fund_source || '—'}</dd>
        <dt>Procurement</dt><dd>{p.procurement_mode || '—'}{p.philgeps_ref && <span className="text-muted"> · PhilGEPS {p.philgeps_ref}</span>}</dd>
        <dt>Contractor</dt>
        <dd>
          {p.contractor || 'For bidding'}
          {p.contractor_license && <div className="small text-muted">PCAB license {p.contractor_license}</div>}
          {p.contractor_address && <div className="small text-muted">{p.contractor_address}</div>}
        </dd>
        <dt>Duration</dt><dd>{fmtDate(p.start_date)} – {fmtDate(p.end_date)}</dd>
        <dt>Progress</dt>
        <dd>
          <div className="d-flex align-items-center gap-2">
            <div className="progress-thin flex-grow-1"><span style={{ width: `${p.progress}%` }}></span></div>
            <span className="small">{p.progress}%</span>
          </div>
        </dd>
        {p.verified_at && <><dt>Last DPWH review</dt><dd>{fmtDateTime(p.verified_at)}</dd></>}
      </dl>
    </div>
  )
}

export function ProjectMilestonesCard({ files }: { files: ProjectFile[] }) {
  const m = computeProjectMilestones(files)
  return (
    <div className="panel">
      <div className="panel-head">
        <h2>Milestone progress</h2>
        <span className="small fw-semibold mono">{m.progress}%</span>
      </div>
      <div className="progress-thin mb-2" style={{ height: 8 }}>
        <span style={{ width: `${m.progress}%` }}></span>
      </div>
      <p className="small text-muted mb-3">
        Fixed progress calculated from {m.completedItems}/{m.totalItems} required PDFs and geotagged photos.
      </p>
      <div className="d-flex flex-column gap-2">
        {m.phases.map((ph, idx) => {
          const pct = ph.weight > 0 ? Math.round((ph.earned / ph.weight) * 100) : 0
          return (
            <div key={ph.phase} className="small">
              <div className="d-flex justify-content-between align-items-baseline gap-2 mb-1">
                <span className="fw-medium">
                  <i
                    className={`bi ${ph.complete ? 'bi-check-circle-fill' : ph.done > 0 ? 'bi-record-circle' : 'bi-circle'} me-1`}
                    style={{ color: ph.complete ? 'var(--ok, #198754)' : ph.done > 0 ? 'var(--accent, #1d4ed8)' : 'var(--muted)' }}
                  ></i>
                  {idx + 1}. {ph.shortLabel}
                </span>
                <span className="text-muted mono" style={{ fontSize: '0.78rem' }}>
                  {ph.earned}% / {ph.weight}% ({ph.done}/{ph.total})
                </span>
              </div>
              <div className="progress-thin" style={{ height: 5 }}>
                <span style={{ width: `${pct}%` }}></span>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

export function VerificationHistory({ rows }: { rows: ProjectVerificationRow[] }) {
  return (
    <div className="panel">
      <div className="panel-head"><h2>DPWH verification history</h2></div>
      {rows.length === 0 ? (
        <p className="text-muted small mb-0">No DPWH review yet.</p>
      ) : (
        <ul className="vhist">
          {rows.map((v) => (
            <li key={v.id}>
              <Pill tone={verdictMeta[v.verdict].tone}>{v.verdict === 'verified' ? 'Verified' : verdictMeta[v.verdict].label}</Pill>
              <div className="small text-muted mt-1">
                {fmtDateTime(v.created_at)}
                {v.site_inspected && <> · site inspected {fmtDate(v.inspection_date)}</>}
                {' · '}{Object.values(v.checklist ?? {}).filter(Boolean).length} items checked
              </div>
              {v.remarks && <div className="small mt-1">{v.remarks}</div>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
