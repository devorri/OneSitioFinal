import { useState } from 'react'
import { errMsg, fmtDateTime } from '../lib/format'
import {
  DOCUMENTS,
  MILESTONE_PHASES,
  PHOTOS,
  distanceM,
  fmtBytes,
  isRequired,
  kindLabel,
  mapsLink,
  phaseLabel,
  type Phase,
  type Requirement,
} from '../lib/projectChecklist'
import { checkFileIntegrity, currentPosition, deleteProjectFile, readPhotoMeta, uploadProjectFile } from '../lib/projectFiles'
import type { GeoSource, Project, ProjectFile } from '../lib/types'

type Mode = 'edit' | 'view' | 'review'

interface Props {
  project: Project
  files: ProjectFile[]
  mode: Mode
  onChanged?: () => void
  /** review mode: DPWH ticks each requirement it has checked */
  checks?: Record<string, boolean>
  onCheck?: (kind: string, ok: boolean) => void
}

export default function ProjectFilesPanel({ project, files, mode, onChanged, checks, onCheck }: Props) {
  const [tab, setTab] = useState<'document' | 'photo'>('document')
  const list = tab === 'document' ? DOCUMENTS : PHOTOS
  const phases = [...new Set(list.map((r) => r.phase))] as Phase[]
  const canDelete = mode === 'edit' && (project.verification_status === 'draft' || project.verification_status === 'needs_revision')

  const countFor = (reqs: Requirement[]) => {
    const req = reqs.filter((r) => isRequired(r, project.status))
    const done = req.filter((r) => files.some((f) => f.kind === r.kind && (f.category === 'document' || f.latitude != null)))
    return `${done.length}/${req.length}`
  }

  return (
    <div className="panel">
      <div className="panel-head">
        <h2>Documents & photos</h2>
        <div className="seg">
          <button type="button" className={tab === 'document' ? 'active' : ''} onClick={() => setTab('document')}>
            PDF documents · {countFor(DOCUMENTS)}
          </button>
          <button type="button" className={tab === 'photo' ? 'active' : ''} onClick={() => setTab('photo')}>
            Geotagged photos · {countFor(PHOTOS)}
          </button>
        </div>
      </div>

      {phases.map((ph) => {
        const meta = MILESTONE_PHASES.find((m) => m.phase === ph)
        return (
          <div key={ph} className="req-phase">
            <div className="req-phase-label">
              {phaseLabel[ph]}
              {meta && <span className="text-muted fw-normal"> · {meta.weight}% milestone weight</span>}
            </div>
            {list.filter((r) => r.phase === ph).map((r) => (
              <RequirementRow
                key={r.kind}
                req={r}
                project={project}
                files={files.filter((f) => f.kind === r.kind)}
                mode={mode}
                canDelete={canDelete}
                onChanged={onChanged}
                checked={checks?.[r.kind]}
                onCheck={onCheck}
              />
            ))}
          </div>
        )
      })}
    </div>
  )
}

function RequirementRow({
  req,
  project,
  files,
  mode,
  canDelete,
  onChanged,
  checked,
  onCheck,
}: {
  req: Requirement
  project: Project
  files: ProjectFile[]
  mode: Mode
  canDelete: boolean
  onChanged?: () => void
  checked?: boolean
  onCheck?: (kind: string, ok: boolean) => void
}) {
  const [open, setOpen] = useState(false)
  const [adding, setAdding] = useState(false)
  const required = isRequired(req, project.status)
  const done = files.some((f) => f.category === 'document' || f.latitude != null)
  const state = done ? 'done' : required ? 'missing' : 'optional'

  return (
    <div className={`req-row req-${state}`}>
      <div className="req-main">
        <i className={`bi ${done ? 'bi-check-circle-fill' : required ? 'bi-circle' : 'bi-dash-circle'} req-icon`}></i>
        <div className="flex-grow-1" style={{ minWidth: 0 }}>
          <div className="d-flex flex-wrap align-items-center gap-2">
            <span className="fw-medium">{req.label}</span>
            {required ? <span className="req-tag">Required</span> : <span className="req-tag req-tag-opt">Optional</span>}
            {req.weight > 0 && (
              <span
                className={`req-tag ${done ? '' : 'req-tag-opt'}`}
                style={done ? { background: '#ecfdf5', color: '#047857', borderColor: '#a7f3d0' } : undefined}
                title={`Uploading this ${req.category === 'photo' ? 'geotagged photo' : 'document'} adds ${req.weight}% to project progress`}
              >
                {done ? `✓ +${req.weight}%` : `+${req.weight}%`}
              </span>
            )}
          </div>
          <button type="button" className="linkish small" onClick={() => setOpen((x) => !x)}>
            {open ? 'Hide' : 'What must be in it'} <i className={`bi bi-chevron-${open ? 'up' : 'down'}`}></i>
          </button>
          {open && (
            <ul className="req-must">
              {req.mustShow.map((m) => <li key={m}>{m}</li>)}
            </ul>
          )}
        </div>
        <div className="d-flex align-items-center gap-2 flex-shrink-0">
          {mode === 'review' && onCheck && (
            <label className="req-check" title="Checked by DPWH">
              <input type="checkbox" checked={!!checked} disabled={!files.length} onChange={(e) => onCheck(req.kind, e.target.checked)} />
              Checked
            </label>
          )}
          {mode === 'edit' && !adding && (
            <button type="button" className="btn btn-line btn-sm" onClick={() => setAdding(true)}>
              <i className="bi bi-upload"></i> {files.length ? 'Add another' : 'Upload'}
            </button>
          )}
        </div>
      </div>

      {files.length > 0 && (
        <div className={req.category === 'photo' ? 'file-grid' : 'file-list'}>
          {files.map((f) => (
            <FileItem key={f.id} f={f} project={project} canDelete={canDelete} onChanged={onChanged} />
          ))}
        </div>
      )}

      {adding && (
        <UploadForm
          req={req}
          project={project}
          onCancel={() => setAdding(false)}
          onDone={() => {
            setAdding(false)
            onChanged?.()
          }}
        />
      )}
    </div>
  )
}

function FileItem({ f, project, canDelete, onChanged }: { f: ProjectFile; project: Project; canDelete: boolean; onChanged?: () => void }) {
  const [integrity, setIntegrity] = useState<'idle' | 'checking' | 'ok' | 'bad'>('idle')
  const [busy, setBusy] = useState(false)

  const check = async () => {
    setIntegrity('checking')
    setIntegrity((await checkFileIntegrity(f).catch(() => false)) ? 'ok' : 'bad')
  }

  const remove = async () => {
    if (!confirm('Remove this file? Its upload stays recorded on the ledger.')) return
    setBusy(true)
    try {
      await deleteProjectFile(f)
      onChanged?.()
    } catch (e) {
      alert(errMsg(e))
    } finally {
      setBusy(false)
    }
  }

  const away =
    f.latitude != null && f.longitude != null && project.latitude != null && project.longitude != null
      ? Math.round(distanceM(f.latitude, f.longitude, project.latitude, project.longitude))
      : null

  const meta = (
    <div className="file-meta">
      {f.title && f.title !== kindLabel(f.kind) && <div className="fw-medium text-truncate">{f.title}</div>}
      {f.caption && <div className="small">{f.caption}</div>}
      <div className="small text-muted">
        {f.category === 'document' ? fmtBytes(f.size_bytes) + ' · ' : ''}
        {f.taken_at ? `Taken ${fmtDateTime(f.taken_at)}` : `Filed ${fmtDateTime(f.created_at)}`}
      </div>
      {f.category === 'photo' && (
        f.latitude != null && f.longitude != null ? (
          <div className="small">
            <a href={mapsLink(f.latitude, f.longitude)} target="_blank" rel="noreferrer">
              <i className="bi bi-geo-alt"></i> {f.latitude.toFixed(5)}, {f.longitude.toFixed(5)}
            </a>
            <span className="text-muted"> · {f.geo_source === 'exif' ? 'from photo' : f.geo_source === 'device' ? 'device GPS' : 'typed in'}</span>
            {away != null && (
              <span className={away > 300 ? 'text-danger' : 'text-muted'}> · {away < 1000 ? `${away} m` : `${(away / 1000).toFixed(1)} km`} from site</span>
            )}
          </div>
        ) : (
          <div className="small text-danger"><i className="bi bi-geo"></i> No geotag — does not count</div>
        )
      )}
      <div className="d-flex align-items-center gap-2 mt-1 flex-wrap">
        <span className="hash" title={`SHA-256 ${f.sha256}`}>{f.sha256.slice(0, 12)}…</span>
        <button type="button" className="linkish small" onClick={check} disabled={integrity === 'checking'}>
          {integrity === 'idle' && 'Check integrity'}
          {integrity === 'checking' && 'Checking…'}
          {integrity === 'ok' && <span className="text-success"><i className="bi bi-shield-check"></i> Unchanged</span>}
          {integrity === 'bad' && <span className="text-danger"><i className="bi bi-shield-x"></i> File changed!</span>}
        </button>
        {canDelete && (
          <button type="button" className="linkish small text-danger" onClick={remove} disabled={busy}>Remove</button>
        )}
      </div>
    </div>
  )

  if (f.category === 'photo') {
    return (
      <div className="file-photo">
        <a href={f.file_url} target="_blank" rel="noreferrer"><img src={f.file_url} alt={f.caption ?? f.kind} loading="lazy" /></a>
        {meta}
      </div>
    )
  }
  return (
    <div className="file-doc">
      <a href={f.file_url} target="_blank" rel="noreferrer" className="file-doc-icon" title="Open PDF"><i className="bi bi-file-earmark-pdf"></i></a>
      <div className="flex-grow-1" style={{ minWidth: 0 }}>
        <a href={f.file_url} target="_blank" rel="noreferrer" className="small fw-medium text-truncate d-block">{f.file_name}</a>
        {meta}
      </div>
    </div>
  )
}

function UploadForm({ req, project, onCancel, onDone }: { req: Requirement; project: Project; onCancel: () => void; onDone: () => void }) {
  const isPhoto = req.category === 'photo'
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [title, setTitle] = useState('')
  const [caption, setCaption] = useState('')
  const [lat, setLat] = useState('')
  const [lng, setLng] = useState('')
  const [geoSource, setGeoSource] = useState<GeoSource | null>(null)
  const [takenAt, setTakenAt] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const pick = async (f: File | null) => {
    setError('')
    setNote('')
    setFile(f)
    setPreview((old) => {
      if (old) URL.revokeObjectURL(old)
      return f && isPhoto ? URL.createObjectURL(f) : null
    })
    if (!f) return
    if (!isPhoto) {
      if (f.type !== 'application/pdf' && !f.name.toLowerCase().endsWith('.pdf')) {
        setError('Please upload a PDF (scan the signed document).')
        setFile(null)
        return
      }
      if (f.size > 25 * 1024 * 1024) {
        setError('PDF is larger than 25 MB. Compress it first.')
        setFile(null)
      }
      return
    }
    const meta = await readPhotoMeta(f)
    setTakenAt(meta.takenAt)
    if (meta.latitude != null && meta.longitude != null) {
      setLat(meta.latitude.toFixed(6))
      setLng(meta.longitude.toFixed(6))
      setGeoSource('exif')
      setNote('Location and time were read from the photo.')
    } else {
      setLat('')
      setLng('')
      setGeoSource(null)
      setNote('This photo has no GPS data. If you are on site now, use your current location; otherwise type the coordinates.')
    }
  }

  const useDevice = async () => {
    setError('')
    try {
      const p = await currentPosition()
      setLat(p.latitude.toFixed(6))
      setLng(p.longitude.toFixed(6))
      setGeoSource('device')
      setNote('Using this device’s current location.')
    } catch (e) {
      setError(errMsg(e))
    }
  }

  const submit = async () => {
    if (!file) return setError(isPhoto ? 'Choose a photo.' : 'Choose a PDF.')
    const la = lat.trim() ? Number(lat) : null
    const lo = lng.trim() ? Number(lng) : null
    if (isPhoto) {
      if (la == null || lo == null || Number.isNaN(la) || Number.isNaN(lo) || Math.abs(la) > 90 || Math.abs(lo) > 180) {
        return setError('Photos must have a valid location (latitude and longitude).')
      }
    }
    setBusy(true)
    setError('')
    try {
      await uploadProjectFile({
        projectId: project.id,
        category: req.category,
        kind: req.kind,
        file,
        title: title || req.label,
        caption,
        latitude: isPhoto ? la : null,
        longitude: isPhoto ? lo : null,
        geoSource: isPhoto ? geoSource ?? 'manual' : null,
        takenAt,
      })
      onDone()
    } catch (e) {
      setError(errMsg(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="upload-box">
      <div className="row g-2">
        <div className="col-12">
          <input
            type="file"
            className="form-control"
            accept={isPhoto ? 'image/jpeg,image/*' : 'application/pdf'}
            onChange={(e) => pick(e.target.files?.[0] ?? null)}
          />
          <div className="form-text">
            {isPhoto
              ? 'Take the photo on site with the phone camera’s location turned ON. Original JPEG keeps the GPS — don’t send it through Messenger first.'
              : 'Scanned, signed copy as PDF (max 25 MB). A SHA-256 fingerprint is saved on the ledger.'}
          </div>
        </div>
        {preview && (
          <div className="col-12">
            <img src={preview} alt="" className="upload-preview" />
          </div>
        )}
        <div className="col-md-6">
          <input className="form-control" placeholder={isPhoto ? 'Title (optional)' : `Document title (e.g. ${req.label.split('/')[0].trim()} no. 2026-01)`} value={title} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div className="col-md-6">
          <input className="form-control" placeholder={isPhoto ? 'Caption: what is shown, angle, billing no.' : 'Notes (optional)'} value={caption} onChange={(e) => setCaption(e.target.value)} />
        </div>
        {isPhoto && (
          <>
            <div className="col-6 col-md-4">
              <input className="form-control" inputMode="decimal" placeholder="Latitude" value={lat} onChange={(e) => { setLat(e.target.value); setGeoSource('manual') }} />
            </div>
            <div className="col-6 col-md-4">
              <input className="form-control" inputMode="decimal" placeholder="Longitude" value={lng} onChange={(e) => { setLng(e.target.value); setGeoSource('manual') }} />
            </div>
            <div className="col-md-4">
              <button type="button" className="btn btn-line w-100" onClick={useDevice}><i className="bi bi-crosshair"></i> Use my location</button>
            </div>
            {note && <div className="col-12 form-text">{note}</div>}
          </>
        )}
        {error && <div className="col-12"><div className="field-error">{error}</div></div>}
        <div className="col-12 d-flex gap-2 justify-content-end">
          <button type="button" className="btn btn-line btn-sm" onClick={onCancel} disabled={busy}>Cancel</button>
          <button type="button" className="btn btn-ink btn-sm" onClick={submit} disabled={busy || !file}>
            {busy && <span className="spinner-border spinner-border-sm" aria-hidden="true"></span>} Upload
          </button>
        </div>
      </div>
    </div>
  )
}
