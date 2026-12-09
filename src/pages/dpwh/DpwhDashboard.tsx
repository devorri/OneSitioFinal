import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../../supabaseClient'
import { usePageTitle } from '../../usePageTitle'
import { useAuth } from '../../auth/context'
import { useClock } from '../../lib/clock'
import { fmtDateTime, peso, projectScheduleInfo, projectStatusMeta } from '../../lib/format'
import { loadReportCounts } from '../../lib/useProject'
import { useRealtimeTables } from '../../lib/realtime'
import type { Project, ProjectVerification } from '../../lib/types'
import { EmptyState, Pill, SkeletonRows, SkeletonStats } from '../../components/ui'
import { Pagination, usePagination } from '../../components/Pagination'
import { ReportCountChip, VerificationBadge } from '../../components/ProjectBits'
import { ProjectsOverviewMap } from '../../components/ProjectMap'

type Filter = 'queue' | ProjectVerification | 'all'

export default function DpwhDashboard() {
  usePageTitle('DPWH verification • OneSitio')
  const { profile } = useAuth()
  const { now } = useClock()
  const navigate = useNavigate()
  const [rows, setRows] = useState<Project[] | null>(null)
  const [counts, setCounts] = useState<Map<string, { open: number; total: number }>>(new Map())
  const [filter, setFilter] = useState<Filter>('queue')
  const [reload, setReload] = useState(0)

  useEffect(() => {
    let cancelled = false
    Promise.all([supabase.from('projects').select('*').order('submitted_at', { ascending: true, nullsFirst: false }), loadReportCounts()]).then(([p, c]) => {
      if (cancelled) return
      setRows((p.data as Project[]) ?? [])
      setCounts(c)
    })
    return () => {
      cancelled = true
    }
  }, [reload])

  useRealtimeTables(['projects', 'project_reports'], () => setReload((n) => n + 1))

  const stat = (s: ProjectVerification) => rows?.filter((r) => r.verification_status === s).length ?? 0
  const reported = rows?.filter((r) => (counts.get(r.id)?.open ?? 0) > 0).length ?? 0

  const shown = useMemo(() => {
    if (!rows) return null
    if (filter === 'all') return rows
    if (filter === 'queue') {
      // awaiting review, plus any project residents have reported
      return rows
        .filter((r) => r.verification_status === 'submitted' || (counts.get(r.id)?.open ?? 0) > 0)
        .sort((a, b) => (counts.get(b.id)?.open ?? 0) - (counts.get(a.id)?.open ?? 0))
    }
    return rows.filter((r) => r.verification_status === filter)
  }, [rows, filter, counts])

  const pager = usePagination(shown ?? [], 10)

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Project verification</h1>
          <p className="page-sub">Logged in as {profile?.first_name} · DPWH verifier for Barangay Talampas projects</p>
        </div>
      </div>

      {rows === null ? <SkeletonStats count={4} /> : (
        <div className="row g-3 mb-4">
          {[
            ['Awaiting review', stat('submitted'), 'bi-inbox'],
            ['With citizen reports', reported, 'bi-flag'],
            ['Verified', stat('verified'), 'bi-patch-check'],
            ['Flagged', stat('flagged'), 'bi-exclamation-octagon'],
          ].map(([label, n, icon]) => (
            <div className="col-6 col-lg-3" key={label as string}>
              <div className="panel stat">
                <span className="stat-label"><i className={`bi ${icon}`}></i> {label}</span>
                <span className="stat-value">{n}</span>
              </div>
            </div>
          ))}
        </div>
      )}

      {rows && rows.length > 0 && (
        <div className="mb-4">
          <ProjectsOverviewMap projects={rows} linkBase="/dpwh/projects" height={300} />
        </div>
      )}

      <div className="panel">
        <div className="panel-head">
          <h2>Projects</h2>
          <div className="seg">
            {([['queue', 'To review'], ['needs_revision', 'Returned'], ['verified', 'Verified'], ['flagged', 'Flagged'], ['all', 'All']] as [Filter, string][]).map(([k, l]) => (
              <button type="button" key={k} className={filter === k ? 'active' : ''} onClick={() => setFilter(k)}>{l}</button>
            ))}
          </div>
        </div>
        {shown && shown.length === 0 ? (
          <EmptyState icon="bi-check2-all" title="Nothing here" text={filter === 'queue' ? 'No projects are waiting for review and none have open reports.' : undefined} />
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Project</th><th>Budget</th><th>Contractor</th><th>Submitted</th><th>Verification</th><th className="text-end">Status</th></tr></thead>
              <tbody>
                {shown === null && <SkeletonRows rows={5} cols={6} />}
                {pager.slice.map((p) => {
                  const c = counts.get(p.id)
                  const sched = projectScheduleInfo(p, now)
                  return (
                    <tr key={p.id} className="clickable" onClick={() => navigate(`/dpwh/projects/${p.id}`)}>
                      <td>
                        <div className="fw-medium">{p.title}</div>
                        <div className="small text-muted">{p.location}</div>
                      </td>
                      <td className="small">{peso(p.contract_amount ?? p.budget)}</td>
                      <td className="small">{p.contractor || '—'}</td>
                      <td className="small text-muted">{fmtDateTime(p.submitted_at)}</td>
                      <td>
                        <div className="d-flex flex-column align-items-start gap-1">
                          <VerificationBadge status={p.verification_status} />
                          {sched && <Pill tone={sched.tone}>{sched.label}</Pill>}
                          {c && <ReportCountChip open={c.open} total={c.total} />}
                        </div>
                      </td>
                      <td className="text-end"><Pill tone={projectStatusMeta[p.status].tone}>{projectStatusMeta[p.status].label}</Pill></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            {shown !== null && <Pagination page={pager.page} totalPages={pager.totalPages} total={pager.total} onChange={pager.setPage} />}
          </div>
        )}
      </div>
    </>
  )
}
