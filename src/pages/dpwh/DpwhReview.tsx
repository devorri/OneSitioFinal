import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { supabase } from '../../supabaseClient'
import { usePageTitle } from '../../usePageTitle'
import { appTodayIso } from '../../lib/clock'
import { errMsg } from '../../lib/format'
import { ALL_REQUIREMENTS, isRequired, missingRequirements, verdictMeta } from '../../lib/projectChecklist'
import { useProjectBundle } from '../../lib/useProject'
import type { ProjectReport, Verdict } from '../../lib/types'
import ProjectFilesPanel from '../../components/ProjectFilesPanel'
import ProjectPhotoGallery from '../../components/ProjectPhotoGallery'
import { ProjectSiteMap } from '../../components/ProjectMap'
import { ProjectMilestonesCard, ProjectSummary, VerificationHistory } from '../../components/ProjectSummary'
import ReportsList from '../../components/ReportsList'
import { EmptyState, PageLoader } from '../../components/ui'

const today = () => appTodayIso()

export default function DpwhReview() {
  const { id } = useParams()
  const { data, notFound, reload } = useProjectBundle(id)
  const [checks, setChecks] = useState<Record<string, boolean>>({})
  const [verdict, setVerdict] = useState<Verdict | ''>('')
  const [remarks, setRemarks] = useState('')
  const [inspected, setInspected] = useState(false)
  const [inspectionDate, setInspectionDate] = useState(today())
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)
  const [geoReports, setGeoReports] = useState<ProjectReport[]>([])
  usePageTitle(`Review: ${data?.project?.title ?? 'Project'} • DPWH`)

  useEffect(() => {
    if (!id) return
    let cancelled = false
    supabase
      .from('project_reports')
      .select('*')
      .eq('project_id', id)
      .not('latitude', 'is', null)
      .then(({ data: r }) => {
        if (!cancelled) setGeoReports((r as ProjectReport[]) ?? [])
      })
    return () => {
      cancelled = true
    }
  }, [id])

  if (notFound) return <EmptyState icon="bi-cone-striped" title="Project not found" action={<Link to="/dpwh" className="btn btn-ink">Back</Link>} />
  if (!data?.project) return <PageLoader />

  const p = data.project
  const missing = missingRequirements(p.status, data.files)
  const requiredKinds = ALL_REQUIREMENTS.filter((r) => isRequired(r, p.status)).map((r) => r.kind)
  const checkedRequired = requiredKinds.filter((k) => checks[k]).length
  const allChecked = checkedRequired === requiredKinds.length

  const submit = async () => {
    setError('')
    if (!verdict) return setError('Choose a verdict.')
    if (verdict === 'verified') {
      if (missing.length) return setError('Cannot verify while required items are missing.')
      if (!allChecked) return setError(`Tick every required item after checking it (${checkedRequired}/${requiredKinds.length}).`)
    }
    if (verdict !== 'verified' && remarks.trim().length < 10) return setError('Explain what is wrong so the barangay (and the public) know what to fix.')
    setSaving(true)
    const { error: e } = await supabase.rpc('verify_project', {
      p_project_id: p.id,
      p_verdict: verdict,
      p_remarks: remarks.trim(),
      p_site_inspected: inspected,
      p_inspection_date: inspected ? inspectionDate : null,
      p_checklist: checks,
    })
    setSaving(false)
    if (e) return setError(errMsg(e))
    setDone(true)
    setVerdict('')
    setRemarks('')
    setChecks({})
    reload()
  }

  return (
    <>
      <div className="page-head">
        <div>
          <Link to="/dpwh" className="small text-muted"><i className="bi bi-arrow-left"></i> Verification queue</Link>
          <h1 className="mt-1">{p.title}</h1>
          <p className="page-sub">Open each PDF and photo, tick it once checked, then record your verdict. Every verdict goes on the public ledger.</p>
        </div>
        <Link to={`/projects/${p.id}`} className="btn btn-line" target="_blank"><i className="bi bi-box-arrow-up-right"></i> Public page</Link>
      </div>

      <div className="row g-4">
        <div className="col-xl-8 d-flex flex-column gap-4">
          <ProjectSiteMap project={p} files={data.files} reports={geoReports} height={360} />
          <ProjectPhotoGallery project={p} files={data.files} />
          <ProjectFilesPanel
            project={p}
            files={data.files}
            mode="review"
            checks={checks}
            onCheck={(k, ok) => setChecks((c) => ({ ...c, [k]: ok }))}
          />
          <ReportsList scope="dpwh" projectId={p.id} />
        </div>

        <div className="col-xl-4 d-flex flex-column gap-4">
          <ProjectMilestonesCard files={data.files} />
          <div className="panel verdict-panel">
            <h2 className="h6">Your verdict</h2>
            {done && <div className="note note-ok mb-3"><i className="bi bi-check-circle"></i><span>Verdict saved and recorded on the ledger.</span></div>}
            {missing.length > 0 && (
              <div className="note note-warn mb-3">
                <i className="bi bi-exclamation-triangle"></i>
                <span className="small"><b>{missing.length} required item(s) missing:</b> {missing.map((m) => m.label).join(' · ')}</span>
              </div>
            )}
            <div className="small text-muted mb-2">Required items checked: {checkedRequired}/{requiredKinds.length}</div>

            <div className="d-flex flex-column gap-2 mb-3">
              {(Object.keys(verdictMeta) as Verdict[]).map((v) => (
                <label key={v} className={`verdict-opt verdict-${verdictMeta[v].tone} ${verdict === v ? 'active' : ''}`}>
                  <input type="radio" name="verdict" checked={verdict === v} onChange={() => setVerdict(v)} />
                  <span>
                    <span className="fw-semibold d-block">{verdictMeta[v].label}</span>
                    <span className="small text-muted">{verdictMeta[v].help}</span>
                  </span>
                </label>
              ))}
            </div>

            <label className="form-label">Remarks {verdict && verdict !== 'verified' && <span className="text-danger">*</span>}</label>
            <textarea
              className="form-control mb-3"
              rows={4}
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder="e.g. BOM lists 450 bags cement but POW only 380. Photo during construction taken 2.1 km from site."
            />

            <label className="form-check d-flex gap-2 align-items-center mb-2">
              <input type="checkbox" className="form-check-input mt-0" checked={inspected} onChange={(e) => setInspected(e.target.checked)} />
              <span>I inspected the site in person</span>
            </label>
            {inspected && (
              <input type="date" className="form-control mb-3" value={inspectionDate} max={today()} onChange={(e) => setInspectionDate(e.target.value)} />
            )}

            {error && <div className="field-error mb-2">{error}</div>}
            <button type="button" className="btn btn-ink w-100" onClick={submit} disabled={saving}>
              {saving && <span className="spinner-border spinner-border-sm" aria-hidden="true"></span>} Save verdict
            </button>
          </div>

          <ProjectSummary project={p} reports={data.reports} />
          <VerificationHistory rows={data.verifications} />
        </div>
      </div>
    </>
  )
}
