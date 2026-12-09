import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { supabase } from '../../supabaseClient'
import { usePageTitle } from '../../usePageTitle'
import { errMsg } from '../../lib/format'
import { missingRequirements } from '../../lib/projectChecklist'
import { useProjectBundle } from '../../lib/useProject'
import ProjectFilesPanel from '../../components/ProjectFilesPanel'
import ProjectPhotoGallery from '../../components/ProjectPhotoGallery'
import { ProjectSiteMap } from '../../components/ProjectMap'
import { ProjectMilestonesCard, ProjectSummary, VerificationHistory } from '../../components/ProjectSummary'
import ReportsList from '../../components/ReportsList'
import { EmptyState, PageLoader } from '../../components/ui'
import { ProjectModal } from './Projects'

export default function ProjectWorkspace() {
  const { id } = useParams()
  const { data, notFound, reload } = useProjectBundle(id)
  const [editing, setEditing] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  usePageTitle(`${data?.project?.title ?? 'Project'} • Admin • OneSitio`)

  if (notFound) return <EmptyState icon="bi-cone-striped" title="Project not found" action={<Link to="/admin/projects" className="btn btn-ink">Back</Link>} />
  if (!data?.project) return <PageLoader />

  const p = data.project
  const missing = missingRequirements(p.status, data.files)
  const canSubmit = (p.verification_status === 'draft' || p.verification_status === 'needs_revision') && missing.length === 0

  const submit = async () => {
    if (!confirm('Submit this project to DPWH? Files can no longer be removed while DPWH is reviewing.')) return
    setSubmitting(true)
    setError('')
    const { error: e } = await supabase.rpc('submit_project_for_verification', { p_project_id: p.id })
    setSubmitting(false)
    if (e) return setError(errMsg(e))
    reload()
  }

  return (
    <>
      <div className="page-head">
        <div>
          <Link to="/admin/projects" className="small text-muted"><i className="bi bi-arrow-left"></i> Projects</Link>
          <h1 className="mt-1">{p.title}</h1>
          <p className="page-sub">Upload every required PDF and geotagged photo, then send it to DPWH.</p>
        </div>
        <div className="d-flex gap-2 flex-wrap">
          <Link to={`/projects/${p.id}`} className="btn btn-line" target="_blank"><i className="bi bi-box-arrow-up-right"></i> Public page</Link>
          <button type="button" className="btn btn-line" onClick={() => setEditing(true)}><i className="bi bi-pencil"></i> Edit details</button>
        </div>
      </div>

      <div className={`panel mb-4 submit-bar submit-${p.verification_status}`}>
        <div className="flex-grow-1">
          {p.verification_status === 'submitted' && <><b>With DPWH.</b> Waiting for the verifier’s review.</>}
          {p.verification_status === 'verified' && <><b>DPWH verified.</b> Keep adding progress photos and reports as work continues.</>}
          {p.verification_status === 'flagged' && <><b>Flagged by DPWH.</b> This is shown publicly. See the remarks and reports below.</>}
          {(p.verification_status === 'draft' || p.verification_status === 'needs_revision') && (
            missing.length === 0 ? (
              <><b>Ready to submit.</b> All required documents and geotagged photos are filed.</>
            ) : (
              <>
                <b>{missing.length} requirement{missing.length > 1 ? 's' : ''} missing</b> before you can submit:{' '}
                <span className="text-muted">{missing.map((m) => m.label).join(' · ')}</span>
              </>
            )
          )}
          {error && <div className="field-error">{error}</div>}
        </div>
        {(p.verification_status === 'draft' || p.verification_status === 'needs_revision') && (
          <button type="button" className="btn btn-ink" disabled={!canSubmit || submitting} onClick={submit}>
            {submitting ? <span className="spinner-border spinner-border-sm" aria-hidden="true"></span> : <i className="bi bi-send"></i>}
            {p.verification_status === 'needs_revision' ? 'Re-submit to DPWH' : 'Submit to DPWH'}
          </button>
        )}
      </div>

      <div className="row g-4">
        <div className="col-xl-8 d-flex flex-column gap-4">
          <ProjectPhotoGallery project={p} files={data.files} canUpload onChanged={reload} />
          <ProjectSiteMap project={p} files={data.files} />
          <ProjectFilesPanel project={p} files={data.files} mode="edit" onChanged={reload} />
          <ReportsList scope="staff" projectId={p.id} />
        </div>
        <div className="col-xl-4 d-flex flex-column gap-4">
          <ProjectSummary project={p} reports={data.reports} />
          <ProjectMilestonesCard files={data.files} />
          <VerificationHistory rows={data.verifications} />
        </div>
      </div>

      {editing && <ProjectModal project={p} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); reload() }} />}
    </>
  )
}
