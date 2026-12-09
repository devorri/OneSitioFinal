import { useEffect, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../../supabaseClient'
import { usePageTitle } from '../../usePageTitle'
import { useClock } from '../../lib/clock'
import { errMsg, fmtDate, peso, projectScheduleInfo, projectStatusMeta } from '../../lib/format'
import { compressImage } from '../../lib/imageOpt'
import { FUND_SOURCES, PROCUREMENT_MODES } from '../../lib/projectChecklist'
import { currentPosition } from '../../lib/projectFiles'
import { loadReportCounts } from '../../lib/useProject'
import { useRealtimeTables } from '../../lib/realtime'
import type { FundSummary, Project, ProjectStatus } from '../../lib/types'
import { EmptyState, Modal, PageLoader, Pill } from '../../components/ui'
import { Pagination, usePagination } from '../../components/Pagination'
import { ReportCountChip, VerificationBadge } from '../../components/ProjectBits'
import { ProjectsOverviewMap } from '../../components/ProjectMap'

export default function Projects() {
  usePageTitle('Projects • OneSitio')
  const { now } = useClock()
  const navigate = useNavigate()
  const [rows, setRows] = useState<Project[] | null>(null)
  const [counts, setCounts] = useState<Map<string, { open: number; total: number }>>(new Map())
  const [creating, setCreating] = useState(false)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    let cancelled = false
    Promise.all([supabase.from('projects').select('*').order('created_at', { ascending: false }), loadReportCounts()]).then(([p, c]) => {
      if (cancelled) return
      setRows((p.data as Project[]) ?? [])
      setCounts(c)
    })
    return () => {
      cancelled = true
    }
  }, [reload])

  useRealtimeTables(['projects', 'project_reports'], () => setReload((n) => n + 1))

  const pager = usePagination(rows ?? [], 10)

  if (rows === null) return <PageLoader />

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Projects</h1>
          <p className="page-sub">Shown publicly. Upload the PDFs and geotagged photos, then submit each project to DPWH for verification.</p>
        </div>
        <button type="button" className="btn btn-ink" onClick={() => setCreating(true)}>
          <i className="bi bi-plus-lg"></i> New project
        </button>
      </div>

      <div className="mb-4">
        <ProjectsOverviewMap projects={rows} linkBase="/admin/projects" height={300} />
      </div>

      <div className="panel">
        {rows.length === 0 ? (
          <EmptyState icon="bi-cone-striped" title="No projects yet" />
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Project</th><th>Budget</th><th>Contractor</th><th>Progress</th><th>DPWH</th><th className="text-end">Status</th></tr></thead>
              <tbody>
                {pager.slice.map((p) => {
                  const c = counts.get(p.id)
                  const sched = projectScheduleInfo(p, now)
                  return (
                    <tr key={p.id} className="clickable" onClick={() => navigate(`/admin/projects/${p.id}`)}>
                      <td>
                        <div className="fw-medium">{p.title}</div>
                        <div className="small text-muted">{p.location} · {fmtDate(p.start_date)}</div>
                      </td>
                      <td className="small">{peso(p.budget)}</td>
                      <td className="small">{p.contractor || '—'}</td>
                      <td style={{ minWidth: 110 }}>
                        <div className="small mb-1">{p.progress}%</div>
                        <div className="progress-thin"><span style={{ width: `${p.progress}%` }}></span></div>
                      </td>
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
            <Pagination page={pager.page} totalPages={pager.totalPages} total={pager.total} onChange={pager.setPage} />
          </div>
        )}
      </div>

      {creating && (
        <ProjectModal
          project={null}
          onClose={() => setCreating(false)}
          onSaved={(id) => navigate(`/admin/projects/${id}`)}
        />
      )}
    </>
  )
}

export function ProjectModal({ project, onClose, onSaved }: { project: Project | null; onClose: () => void; onSaved: (id: string) => void }) {
  const [f, setF] = useState({
    title: project?.title ?? '',
    project_code: project?.project_code ?? '',
    category: project?.category ?? '',
    location: project?.location ?? '',
    latitude: project?.latitude != null ? String(project.latitude) : '',
    longitude: project?.longitude != null ? String(project.longitude) : '',
    description: project?.description ?? '',
    budget: String(project?.budget ?? ''),
    contract_amount: project?.contract_amount != null ? String(project.contract_amount) : '',
    fund_source: project?.fund_source ?? '20% Development Fund',
    procurement_mode: project?.procurement_mode ?? '',
    philgeps_ref: project?.philgeps_ref ?? '',
    contractor: project?.contractor ?? '',
    contractor_license: project?.contractor_license ?? '',
    contractor_address: project?.contractor_address ?? '',
    status: (project?.status ?? 'proposed') as ProjectStatus,
    image_url: project?.image_url ?? '',
    start_date: project?.start_date ?? '',
    end_date: project?.end_date ?? '',
  })
  const [image, setImage] = useState<File | null>(null)
  const [funds, setFunds] = useState<FundSummary[] | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    supabase
      .from('fund_summary')
      .select('*')
      .then(({ data }) => {
        if (!cancelled) setFunds((data as FundSummary[]) ?? [])
      })
    return () => {
      cancelled = true
    }
  }, [])

  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }))
  const locked = project && (project.verification_status === 'verified' || project.verification_status === 'submitted')

  // Compute maximum usable budget from the live ledger fund balance
  const devBal = Math.max(0, Number(funds?.find((x) => x.fund === 'development')?.balance ?? 0))
  const genBal = Math.max(0, Number(funds?.find((x) => x.fund === 'general')?.balance ?? 0))
  const totalBal = Math.max(0, (funds ?? []).reduce((s, x) => s + Number(x.balance ?? 0), 0))
  const srcLower = f.fund_source.trim().toLowerCase()
  const activePool = srcLower.includes('development')
    ? { label: '20% Development Fund', max: devBal }
    : srcLower.includes('general')
      ? { label: 'General Fund', max: genBal }
      : { label: 'Available Barangay Funds', max: totalBal }

  const budgetVal = Number(f.budget) || 0
  const contractVal = f.contract_amount.trim() === '' ? null : Number(f.contract_amount)
  const overFund = funds !== null && budgetVal > activePool.max
  const overBudget = contractVal != null && budgetVal > 0 && contractVal > budgetVal
  const remainingAfter = activePool.max - budgetVal

  const useHere = async () => {
    try {
      const p = await currentPosition()
      setF((x) => ({ ...x, latitude: p.latitude.toFixed(6), longitude: p.longitude.toFixed(6) }))
    } catch (e) {
      setError(errMsg(e))
    }
  }

  const save = async (e?: FormEvent) => {
    e?.preventDefault()
    if (!f.title.trim()) return setError('Title is required.')
    const num = (s: string) => (s.trim() === '' ? null : Number(s))
    const budget = Number(f.budget) || 0
    if (budget <= 0) {
      return setError('Approved budget (ABC) must be greater than ₱0.')
    }
    if (funds !== null && budget > activePool.max) {
      return setError(`Approved budget (${peso(budget)}) cannot exceed the available ${activePool.label} balance (${peso(activePool.max)}).`)
    }
    const contract = num(f.contract_amount)
    if (contract != null && budget > 0 && contract > budget) {
      return setError('Contract amount cannot be higher than the approved budget (ABC).')
    }
    setSaving(true)
    setError('')
    try {
      let imageUrl = f.image_url.trim() || null
      if (image) {
        const opt = await compressImage(image, { maxSide: 1200, quality: 0.8 })
        const safeBase = image.name.replace(/\.[^.]+$/, '').replace(/[^a-z0-9]+/gi, '-').slice(0, 40)
        const path = `projects/${Date.now()}-${safeBase || 'cover'}.${opt.ext}`
        const { error: upErr } = await supabase.storage.from('project-images').upload(path, opt.blob, {
          upsert: true,
          contentType: opt.mimeType,
        })
        if (upErr) throw upErr
        imageUrl = supabase.storage.from('project-images').getPublicUrl(path).data.publicUrl
      }
      const row = {
        title: f.title.trim(),
        project_code: f.project_code.trim() || null,
        category: f.category.trim() || null,
        location: f.location.trim() || null,
        latitude: num(f.latitude),
        longitude: num(f.longitude),
        description: f.description.trim() || null,
        budget: Number(f.budget) || 0,
        contract_amount: contract,
        fund_source: f.fund_source.trim() || null,
        procurement_mode: f.procurement_mode.trim() || null,
        philgeps_ref: f.philgeps_ref.trim() || null,
        contractor: f.contractor.trim() || null,
        contractor_license: f.contractor_license.trim() || null,
        contractor_address: f.contractor_address.trim() || null,
        // New projects always begin at Proposed · 0% until milestone documents & geotagged photos are uploaded
        status: project ? (f.status === 'completed' && (project.progress ?? 0) < 100 ? project.status : f.status) : ('proposed' as ProjectStatus),
        progress: project ? project.progress : 0,
        image_url: imageUrl,
        start_date: f.start_date || null,
        end_date: f.end_date || null,
      }
      const { data, error: dbErr } = project
        ? await supabase.from('projects').update(row).eq('id', project.id).select('id').single()
        : await supabase.from('projects').insert(row).select('id').single()
      if (dbErr) throw dbErr
      onSaved((data as { id: string }).id)
    } catch (err) {
      setError(errMsg(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open
      wide
      onClose={onClose}
      title={project ? 'Edit project' : 'New project'}
      footer={
        <>
          <button type="button" className="btn btn-line" onClick={onClose}>Cancel</button>
          <button type="button" className="btn btn-ink" onClick={() => save()} disabled={saving || overFund || overBudget}>Save project</button>
        </>
      }
    >
      {locked && (
        <div className="note note-warn mb-3">
          <i className="bi bi-exclamation-triangle"></i>
          <span>This project is {project.verification_status === 'verified' ? 'DPWH-verified' : 'with DPWH'}. Changing the title, location, budget, contract amount or contractor will send it back to <b>Needs revision</b> and log the change on the ledger.</span>
        </div>
      )}
      <form className="row g-3" onSubmit={save}>
        <div className="col-12 form-section">Project</div>
        <div className="col-md-8">
          <label className="form-label">Title</label>
          <input className="form-control" value={f.title} onChange={(e) => set('title', e.target.value)} placeholder="e.g. Concreting of Purok 3 Farm-to-Market Road" />
        </div>
        <div className="col-md-4">
          <label className="form-label">Project code</label>
          <input className="form-control" value={f.project_code} onChange={(e) => set('project_code', e.target.value)} placeholder="TAL-2026-INF-001" />
        </div>
        <div className="col-12">
          <label className="form-label">Description / scope of work</label>
          <textarea className="form-control" rows={3} value={f.description} onChange={(e) => set('description', e.target.value)} placeholder="e.g. 120 l.m. × 4 m × 0.15 m PCCP road with drainage canal" />
        </div>
        <div className="col-md-4">
          <label className="form-label">Category</label>
          <input className="form-control" list="cat-list" value={f.category} onChange={(e) => set('category', e.target.value)} />
          <datalist id="cat-list">
            {['Road / Concreting', 'Drainage / Flood control', 'Building / Facility', 'Water system', 'Lighting / Electrical', 'Health', 'Other'].map((c) => <option key={c} value={c} />)}
          </datalist>
        </div>
        <div className="col-md-8">
          <label className="form-label">Location</label>
          <input className="form-control" value={f.location} onChange={(e) => set('location', e.target.value)} placeholder="Purok / street, Barangay Talampas" />
        </div>
        <div className="col-6 col-md-4">
          <label className="form-label">Site latitude</label>
          <input className="form-control" inputMode="decimal" value={f.latitude} onChange={(e) => set('latitude', e.target.value)} placeholder="14.9571" />
        </div>
        <div className="col-6 col-md-4">
          <label className="form-label">Site longitude</label>
          <input className="form-control" inputMode="decimal" value={f.longitude} onChange={(e) => set('longitude', e.target.value)} placeholder="120.9183" />
        </div>
        <div className="col-md-4 d-flex align-items-end">
          <button type="button" className="btn btn-line w-100" onClick={useHere}><i className="bi bi-crosshair"></i> I’m at the site</button>
        </div>
        <div className="col-12 form-text mt-0">Site coordinates let DPWH see how far each photo was taken from the project.</div>

        <div className="col-12 form-section">Budget & procurement</div>
        {funds !== null && (
          <div className="col-12">
            <div className={`note ${overFund ? 'note-bad' : ''} py-2`}>
              <i className={`bi ${overFund ? 'bi-exclamation-octagon-fill' : 'bi-wallet2'}`}></i>
              <div className="small">
                <div>
                  <strong>Max usable ({activePool.label}):</strong> <strong className="mono">{peso(activePool.max)}</strong>
                  {' · '}
                  <span className="text-muted">20% Dev Fund: {peso(devBal)} · General Fund: {peso(genBal)}</span>
                </div>
                {budgetVal > 0 && (
                  <div className={overFund ? 'text-danger fw-semibold mt-1' : 'text-muted mt-1'}>
                    {overFund
                      ? `Exceeds available ${activePool.label} by ${peso(budgetVal - activePool.max)} — lower the budget or post a fund allocation on the Ledger first.`
                      : `Remaining ${activePool.label} after this project: ${peso(remainingAfter)}`}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
        <div className="col-md-4">
          <label className="form-label">Approved budget / ABC (₱)</label>
          <input
            type="number"
            min="0"
            max={funds !== null ? activePool.max : undefined}
            className={`form-control ${overFund ? 'is-invalid' : ''}`}
            value={f.budget}
            onChange={(e) => set('budget', e.target.value)}
            placeholder={funds !== null ? `Max ${peso(activePool.max)}` : '0'}
          />
          {funds !== null && (
            <div className="form-text">Up to {peso(activePool.max)}</div>
          )}
        </div>
        <div className="col-md-4">
          <label className="form-label">Contract amount (₱)</label>
          <input
            type="number"
            min="0"
            max={budgetVal > 0 ? budgetVal : undefined}
            className={`form-control ${overBudget ? 'is-invalid' : ''}`}
            value={f.contract_amount}
            onChange={(e) => set('contract_amount', e.target.value)}
            placeholder="After award"
          />
          {budgetVal > 0 && (
            <div className={`form-text ${overBudget ? 'text-danger' : ''}`}>
              {overBudget ? `Exceeds ABC by ${peso((contractVal ?? 0) - budgetVal)}` : `Cannot exceed ${peso(budgetVal)}`}
            </div>
          )}
        </div>
        <div className="col-md-4">
          <label className="form-label">Source of fund</label>
          <input className="form-control" list="fund-list" value={f.fund_source} onChange={(e) => set('fund_source', e.target.value)} />
          <datalist id="fund-list">{FUND_SOURCES.map((s) => <option key={s} value={s} />)}</datalist>
        </div>
        <div className="col-md-6">
          <label className="form-label">Mode of procurement</label>
          <select className="form-select" value={f.procurement_mode} onChange={(e) => set('procurement_mode', e.target.value)}>
            <option value="">—</option>
            {PROCUREMENT_MODES.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
        </div>
        <div className="col-md-6">
          <label className="form-label">PhilGEPS reference no.</label>
          <input className="form-control" value={f.philgeps_ref} onChange={(e) => set('philgeps_ref', e.target.value)} />
        </div>

        <div className="col-12 form-section">Contractor</div>
        <div className="col-md-6">
          <label className="form-label">Contractor name</label>
          <input className="form-control" value={f.contractor} onChange={(e) => set('contractor', e.target.value)} placeholder="Leave blank if for bidding" />
        </div>
        <div className="col-md-6">
          <label className="form-label">PCAB license no.</label>
          <input className="form-control" value={f.contractor_license} onChange={(e) => set('contractor_license', e.target.value)} />
        </div>
        <div className="col-12">
          <label className="form-label">Contractor business address</label>
          <input className="form-control" value={f.contractor_address} onChange={(e) => set('contractor_address', e.target.value)} />
        </div>

        <div className="col-12 form-section">Status &amp; milestones</div>
        {project ? (
          <>
            <div className="col-md-5">
              <label className="form-label">Phase status</label>
              <select className="form-select" value={f.status} onChange={(e) => set('status', e.target.value as ProjectStatus)}>
                <option value="proposed">{projectStatusMeta.proposed.label}</option>
                <option value="ongoing">{projectStatusMeta.ongoing.label}</option>
                <option value="completed" disabled={project.progress < 100}>
                  {projectStatusMeta.completed.label}{project.progress < 100 ? ' (requires 100% milestone proofs)' : ''}
                </option>
              </select>
            </div>
            <div className="col-md-7">
              <label className="form-label">Milestone progress: <strong>{project.progress}%</strong> (auto-calculated)</label>
              <div className="progress-thin mt-2" style={{ height: 10 }}>
                <span style={{ width: `${project.progress}%` }}></span>
              </div>
              <div className="form-text">
                Scales automatically from uploaded milestone PDFs &amp; geotagged photos — manual editing is disabled to prevent fake progress.
              </div>
            </div>
          </>
        ) : (
          <div className="col-12">
            <div className="note">
              <i className="bi bi-flag"></i>
              <span className="small">
                New projects start at <strong>Proposed · 0%</strong>. Progress scales automatically across 5 fixed milestones as you upload required documents &amp; geotagged photos:
                {' '}<strong>Planning (20%)</strong> → <strong>Procurement (15%)</strong> → <strong>Award (20%)</strong> → <strong>Implementation (25%)</strong> → <strong>Completion (20%)</strong>.
              </span>
            </div>
          </div>
        )}
        <div className="col-md-6">
          <label className="form-label">Start date</label>
          <input type="date" className="form-control" value={f.start_date} onChange={(e) => set('start_date', e.target.value)} />
        </div>
        <div className="col-md-6">
          <label className="form-label">Target completion</label>
          <input type="date" className="form-control" value={f.end_date} onChange={(e) => set('end_date', e.target.value)} />
        </div>
        <div className="col-12">
          <label className="form-label">Cover photo (feed card)</label>
          <input type="file" accept="image/*" className="form-control" onChange={(e) => setImage(e.target.files?.[0] ?? null)} />
          {f.image_url && !image && <div className="form-text">Current: {f.image_url}</div>}
        </div>
        {error && <div className="col-12"><div className="field-error">{error}</div></div>}
      </form>
    </Modal>
  )
}
