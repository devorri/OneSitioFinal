import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { usePageTitle } from '../usePageTitle'
import { useProjectBundle } from '../lib/useProject'
import { missingRequirements } from '../lib/projectChecklist'
import { checkFileIntegrity } from '../lib/projectFiles'
import ProjectFilesPanel from '../components/ProjectFilesPanel'
import ProjectPhotoGallery from '../components/ProjectPhotoGallery'
import { ProjectSiteMap } from '../components/ProjectMap'
import { ProjectMilestonesCard, ProjectSummary, VerificationHistory } from '../components/ProjectSummary'
import ReportProjectModal from '../components/ReportProjectModal'
import { EmptyState, PageLoader } from '../components/ui'

export default function ProjectDetail() {
  const { id } = useParams()
  const { data, notFound, reload } = useProjectBundle(id)
  const [reporting, setReporting] = useState(false)
  const [integrity, setIntegrity] = useState<{ ok: number; bad: number } | null>(null)
  const [checking, setChecking] = useState(false)
  usePageTitle(`${data?.project?.title ?? 'Project'} • OneSitio`)

  if (notFound) {
    return (
      <div className="container py-5">
        <EmptyState icon="bi-cone-striped" title="Project not found" action={<Link to="/#projects" className="btn btn-ink">Back to projects</Link>} />
      </div>
    )
  }
  if (!data?.project) return <div className="container py-5"><PageLoader /></div>

  const p = data.project
  const missing = missingRequirements(p.status, data.files)

  const checkAll = async () => {
    setChecking(true)
    const results = await Promise.all(data.files.map((f) => checkFileIntegrity(f).catch(() => false)))
    setIntegrity({ ok: results.filter(Boolean).length, bad: results.filter((x) => !x).length })
    setChecking(false)
  }

  return (
    <div className="container py-5">
      <Link to="/#projects" className="small text-muted d-inline-block mb-3"><i className="bi bi-arrow-left"></i> Lahat ng proyekto</Link>

      <div className="row g-4">
        <div className="col-lg-8 d-flex flex-column gap-4">
          <ProjectSummary project={p} reports={data.reports} publicText />
          <ProjectPhotoGallery project={p} files={data.files} />
          <ProjectSiteMap project={p} files={data.files} />
          <ProjectFilesPanel project={p} files={data.files} mode="view" />
        </div>

        <div className="col-lg-4 d-flex flex-column gap-4">
          <ProjectMilestonesCard files={data.files} />
          <div className="panel">
            <h2 className="h6">May mali ba sa proyektong ito?</h2>
            <p className="small text-muted">
              Kung wala sa lugar ang proyekto, hindi tugma ang litrato, o sobrang mahal — i-report ito. Makikita ito ng DPWH at hindi ipapakita ang pangalan mo.
            </p>
            <button type="button" className="btn btn-report w-100" onClick={() => setReporting(true)}>
              <i className="bi bi-flag"></i> I-report ang proyekto
            </button>
            {data.reports.total > 0 && (
              <div className="small text-muted mt-2">
                {data.reports.open} bukas na report · {data.reports.total} kabuuan
              </div>
            )}
          </div>

          <div className="panel">
            <h2 className="h6">Kumpleto ba ang dokumento?</h2>
            {missing.length === 0 ? (
              <div className="small" style={{ color: 'var(--ok)' }}><i className="bi bi-check-circle"></i> Lahat ng kailangang dokumento at litrato ay naka-upload.</div>
            ) : (
              <>
                <div className="small text-muted mb-1">Kulang pa ang {missing.length}:</div>
                <ul className="small mb-0 ps-3">
                  {missing.map((m) => <li key={m.kind}>{m.label}</li>)}
                </ul>
              </>
            )}
            {data.files.length > 0 && (
              <>
                <hr />
                <button type="button" className="btn btn-line btn-sm w-100" onClick={checkAll} disabled={checking}>
                  {checking ? <span className="spinner-border spinner-border-sm" aria-hidden="true"></span> : <i className="bi bi-shield-check"></i>}
                  I-check kung binago ang mga file
                </button>
                {integrity && (
                  <div className={`small mt-2 ${integrity.bad ? 'text-danger' : ''}`} style={integrity.bad ? undefined : { color: 'var(--ok)' }}>
                    {integrity.bad
                      ? `${integrity.bad} file ang hindi na tugma sa SHA-256 na nakatala sa ledger.`
                      : `Lahat ng ${integrity.ok} file ay tugma sa ledger.`}
                  </div>
                )}
              </>
            )}
          </div>

          <VerificationHistory rows={data.verifications} />
        </div>
      </div>

      {reporting && <ReportProjectModal project={p} onClose={() => setReporting(false)} onSent={reload} />}
    </div>
  )
}
