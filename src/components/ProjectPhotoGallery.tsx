import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { errMsg, fmtDateTime } from '../lib/format'
import { PHOTOS, distanceM, kindLabel, mapsLink } from '../lib/projectChecklist'
import { currentPosition, deleteProjectFile, readPhotoMeta, uploadProjectFile } from '../lib/projectFiles'
import type { GeoSource, Project, ProjectFile } from '../lib/types'
import { EmptyState, Modal, Pill } from './ui'

const SHORT_LABEL: Record<string, string> = {
  photo_before: 'Before',
  photo_billboard: 'Billboard',
  photo_materials: 'Materials',
  photo_during: 'During',
  photo_after: 'Completed',
  photo_inspection: 'Inspection',
  photo_gallery: 'Site proof',
}

/**
 * Visual project proof photo gallery with category filtering, full-screen Lightbox viewer,
 * distance-to-site verification badges, and multi-photo uploader for Barangay Staff/Admin.
 */
export default function ProjectPhotoGallery({
  project,
  files,
  canUpload = false,
  onChanged,
}: {
  project: Project
  files: ProjectFile[]
  canUpload?: boolean
  onChanged?: () => void
}) {
  const photos = useMemo(
    () =>
      files
        .filter((f) => f.category === 'photo')
        .sort((a, b) => new Date(b.taken_at || b.created_at).getTime() - new Date(a.taken_at || a.created_at).getTime()),
    [files],
  )

  const [catFilter, setCatFilter] = useState<string>('all')
  const [activeIdx, setActiveIdx] = useState<number | null>(null)
  const [adding, setAdding] = useState(false)
  const [deletingId, setDeletingId] = useState<string | null>(null)

  const presentKinds = useMemo(() => {
    const seen = new Set(photos.map((p) => p.kind))
    return PHOTOS.map((r) => r.kind).filter((k) => seen.has(k))
  }, [photos])

  const shown = useMemo(
    () => (catFilter === 'all' ? photos : photos.filter((p) => p.kind === catFilter)),
    [photos, catFilter],
  )

  const activePhoto = activeIdx != null && shown[activeIdx] ? shown[activeIdx] : null
  const canDelete = canUpload && (project.verification_status === 'draft' || project.verification_status === 'needs_revision')

  // Keyboard navigation inside lightbox
  useEffect(() => {
    if (activeIdx === null) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setActiveIdx(null)
      else if (e.key === 'ArrowRight') setActiveIdx((i) => (i === null ? null : (i + 1) % shown.length))
      else if (e.key === 'ArrowLeft') setActiveIdx((i) => (i === null ? null : (i - 1 + shown.length) % shown.length))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [activeIdx, shown.length])

  const remove = async (f: ProjectFile) => {
    if (!window.confirm('Remove this proof photo from the project gallery?')) return
    setDeletingId(f.id)
    try {
      await deleteProjectFile(f)
      setActiveIdx(null)
      onChanged?.()
    } catch (e) {
      alert(errMsg(e))
    } finally {
      setDeletingId(null)
    }
  }

  const distInfo = (f: ProjectFile) => {
    if (f.latitude == null || f.longitude == null || project.latitude == null || project.longitude == null) return null
    const m = Math.round(distanceM(f.latitude, f.longitude, project.latitude, project.longitude))
    return {
      meters: m,
      far: m > 300,
      label: m < 1000 ? `${m} m from site` : `${(m / 1000).toFixed(2)} km from site`,
    }
  }

  return (
    <div className="panel">
      <div className="panel-head flex-wrap gap-2">
        <div>
          <h2>Project photo gallery ({photos.length})</h2>
          <p className="small text-muted mb-0">
            Visual site proofs &amp; progress photos hashed with SHA-256 on the transparency ledger.
          </p>
        </div>
        {canUpload && (
          <button type="button" className="btn btn-ink btn-sm" onClick={() => setAdding(true)}>
            <i className="bi bi-images"></i> Add proof photos
          </button>
        )}
      </div>

      {presentKinds.length > 1 && (
        <div className="seg mb-3">
          <button type="button" className={catFilter === 'all' ? 'active' : ''} onClick={() => { setCatFilter('all'); setActiveIdx(null) }}>
            All ({photos.length})
          </button>
          {presentKinds.map((k) => (
            <button key={k} type="button" className={catFilter === k ? 'active' : ''} onClick={() => { setCatFilter(k); setActiveIdx(null) }}>
              {SHORT_LABEL[k] ?? kindLabel(k)} ({photos.filter((p) => p.kind === k).length})
            </button>
          ))}
        </div>
      )}

      {shown.length === 0 ? (
        <EmptyState
          icon="bi-images"
          title="No project proof photos yet"
          text={canUpload ? 'Upload site, construction progress, or completion photos so residents and DPWH can visually inspect this project.' : 'Photos will appear here as barangay staff uploads progress proofs.'}
          action={canUpload ? <button type="button" className="btn btn-line btn-sm" onClick={() => setAdding(true)}><i className="bi bi-plus-lg"></i> Upload photos</button> : undefined}
        />
      ) : (
        <div className="os-gallery-grid">
          {shown.map((f, idx) => {
            const dist = distInfo(f)
            return (
              <div key={f.id} className="os-gallery-card">
                <button
                  type="button"
                  className="os-gallery-thumb"
                  onClick={() => setActiveIdx(idx)}
                  aria-label={`Open ${f.caption || SHORT_LABEL[f.kind] || 'project photo'}`}
                >
                  <img src={f.file_url} alt={f.caption || kindLabel(f.kind)} loading="lazy" decoding="async" />
                  <span className="os-gallery-tag">{SHORT_LABEL[f.kind] ?? 'Photo'}</span>
                  {dist && (
                    <span className={`os-gallery-geo ${dist.far ? 'far' : 'near'}`} title={dist.label}>
                      <i className={`bi ${dist.far ? 'bi-exclamation-triangle-fill' : 'bi-geo-alt-fill'}`}></i>
                      {dist.meters < 1000 ? `${dist.meters}m` : `${(dist.meters / 1000).toFixed(1)}km`}
                    </span>
                  )}
                </button>
                <div className="os-gallery-meta">
                  <div className="small fw-medium text-truncate" title={f.caption || kindLabel(f.kind)}>
                    {f.caption || f.title || kindLabel(f.kind)}
                  </div>
                  <div className="d-flex align-items-center justify-content-between gap-2 mt-1">
                    <span className="text-muted" style={{ fontSize: '0.76rem' }}>
                      {fmtDateTime(f.taken_at || f.created_at)}
                    </span>
                    {canDelete && (
                      <button
                        type="button"
                        className="icon-btn text-danger"
                        style={{ width: 26, height: 26 }}
                        onClick={() => remove(f)}
                        disabled={deletingId === f.id}
                        title="Remove photo"
                        aria-label="Remove photo"
                      >
                        <i className="bi bi-trash3"></i>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Full-screen lightbox */}
      {activePhoto && activeIdx !== null && (
        <div className="os-lightbox" role="dialog" aria-modal="true" aria-label="Project photo viewer" onMouseDown={(e) => e.target === e.currentTarget && setActiveIdx(null)}>
          <div className="os-lightbox-inner">
            <div className="os-lightbox-bar">
              <div className="d-flex align-items-center gap-2 flex-wrap">
                <Pill tone="blue">{SHORT_LABEL[activePhoto.kind] ?? kindLabel(activePhoto.kind)}</Pill>
                <span className="small text-white-50">{activeIdx + 1} / {shown.length}</span>
              </div>
              <div className="d-flex align-items-center gap-2">
                <a href={activePhoto.file_url} target="_blank" rel="noreferrer" className="btn btn-sm btn-outline-light">
                  <i className="bi bi-box-arrow-up-right"></i> Original
                </a>
                <button type="button" className="btn btn-sm btn-outline-light" onClick={() => setActiveIdx(null)} aria-label="Close">
                  <i className="bi bi-x-lg"></i>
                </button>
              </div>
            </div>

            <div className="os-lightbox-stage">
              {shown.length > 1 && (
                <button
                  type="button"
                  className="os-lightbox-nav prev"
                  onClick={() => setActiveIdx((activeIdx - 1 + shown.length) % shown.length)}
                  aria-label="Previous photo"
                >
                  <i className="bi bi-chevron-left"></i>
                </button>
              )}
              <img src={activePhoto.file_url} alt={activePhoto.caption || kindLabel(activePhoto.kind)} />
              {shown.length > 1 && (
                <button
                  type="button"
                  className="os-lightbox-nav next"
                  onClick={() => setActiveIdx((activeIdx + 1) % shown.length)}
                  aria-label="Next photo"
                >
                  <i className="bi bi-chevron-right"></i>
                </button>
              )}
            </div>

            <div className="os-lightbox-foot">
              <div className="fw-semibold text-white">
                {activePhoto.caption || activePhoto.title || kindLabel(activePhoto.kind)}
              </div>
              <div className="d-flex flex-wrap align-items-center gap-3 small text-white-50 mt-1">
                <span><i className="bi bi-clock me-1"></i>{fmtDateTime(activePhoto.taken_at || activePhoto.created_at)}</span>
                {activePhoto.latitude != null && activePhoto.longitude != null && (
                  <a href={mapsLink(activePhoto.latitude, activePhoto.longitude)} target="_blank" rel="noreferrer" className="text-info text-decoration-none">
                    <i className="bi bi-geo-alt me-1"></i>
                    {activePhoto.latitude.toFixed(5)}, {activePhoto.longitude.toFixed(5)}
                    {distInfo(activePhoto) ? ` (${distInfo(activePhoto)!.label})` : ''}
                  </a>
                )}
                <span className="mono" title={activePhoto.sha256}>SHA-256: {activePhoto.sha256.slice(0, 12)}…</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {adding && (
        <GalleryUploadModal
          project={project}
          onClose={() => setAdding(false)}
          onUploaded={() => {
            setAdding(false)
            onChanged?.()
          }}
        />
      )}
    </div>
  )
}

function GalleryUploadModal({
  project,
  onClose,
  onUploaded,
}: {
  project: Project
  onClose: () => void
  onUploaded: () => void
}) {
  const [files, setFiles] = useState<File[]>([])
  const [kind, setKind] = useState<string>('photo_gallery')
  const [caption, setCaption] = useState('')
  const [fallbackGeo, setFallbackGeo] = useState<{ lat: number; lng: number; source: GeoSource } | null>(
    project.latitude != null && project.longitude != null
      ? { lat: project.latitude, lng: project.longitude, source: 'manual' }
      : null,
  )
  const [useFallbackGeo, setUseFallbackGeo] = useState(project.latitude != null && project.longitude != null)
  const [uploading, setUploading] = useState(false)
  const [progressText, setProgressText] = useState('')
  const [error, setError] = useState('')

  const previews = useMemo(
    () => files.map((f) => ({ file: f, url: URL.createObjectURL(f) })),
    [files],
  )
  useEffect(() => {
    return () => {
      for (const p of previews) URL.revokeObjectURL(p.url)
    }
  }, [previews])

  const useMyGps = async () => {
    setError('')
    try {
      const pos = await currentPosition()
      setFallbackGeo({ lat: pos.latitude, lng: pos.longitude, source: 'device' })
      setUseFallbackGeo(true)
    } catch (e) {
      setError(errMsg(e))
    }
  }

  const submit = async (e?: FormEvent) => {
    e?.preventDefault()
    if (files.length === 0) return setError('Choose at least one photo to upload.')
    if (files.length > 10) return setError('Upload up to 10 photos at a time.')
    setUploading(true)
    setError('')
    try {
      for (let i = 0; i < files.length; i++) {
        const f = files[i]
        setProgressText(`Uploading photo ${i + 1} of ${files.length}…`)
        const meta = await readPhotoMeta(f)
        const lat = meta.latitude ?? (useFallbackGeo && fallbackGeo ? fallbackGeo.lat : null)
        const lng = meta.longitude ?? (useFallbackGeo && fallbackGeo ? fallbackGeo.lng : null)
        const geoSource: GeoSource | null =
          meta.latitude != null ? 'exif' : useFallbackGeo && fallbackGeo ? fallbackGeo.source : null

        await uploadProjectFile({
          projectId: project.id,
          category: 'photo',
          kind,
          file: f,
          caption: caption.trim() || undefined,
          latitude: lat,
          longitude: lng,
          geoSource,
          takenAt: meta.takenAt ?? new Date().toISOString(),
        })
      }
      onUploaded()
    } catch (err) {
      setError(errMsg(err))
    } finally {
      setUploading(false)
      setProgressText('')
    }
  }

  return (
    <Modal
      open
      wide
      onClose={onClose}
      title="Add project proof photos"
      footer={
        <>
          <button type="button" className="btn btn-line" onClick={onClose} disabled={uploading}>Cancel</button>
          <button type="button" className="btn btn-ink" onClick={() => submit()} disabled={uploading || files.length === 0}>
            {uploading && <span className="spinner-border spinner-border-sm" aria-hidden="true"></span>}
            {uploading ? progressText || 'Uploading…' : `Upload ${files.length || ''} photo${files.length === 1 ? '' : 's'}`}
          </button>
        </>
      }
    >
      <form className="d-grid gap-3" onSubmit={submit}>
        <div className="row g-3">
          <div className="col-md-6">
            <label className="form-label">Photo category</label>
            <select className="form-select" value={kind} onChange={(e) => setKind(e.target.value)}>
              {PHOTOS.map((p) => (
                <option key={p.kind} value={p.kind}>{p.label}</option>
              ))}
            </select>
            <div className="form-text">Selecting Before / Billboard / Materials / During / After also satisfies DPWH requirements.</div>
          </div>
          <div className="col-md-6">
            <label className="form-label">Caption <span className="text-muted">(optional)</span></label>
            <input
              className="form-control"
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="e.g. Week 3 drainage concrete pouring along Purok 4"
              maxLength={160}
            />
          </div>
        </div>

        <div>
          <label className="form-label">Select photos (up to 10 at once)</label>
          <input
            type="file"
            className="form-control"
            accept="image/*"
            multiple
            onChange={(e) => setFiles(Array.from(e.target.files ?? []).slice(0, 10))}
            disabled={uploading}
          />
          <div className="form-text">Each photo is automatically compressed, hashed with SHA-256, and recorded on the public ledger.</div>
        </div>

        {previews.length > 0 && (
          <div className="os-gallery-grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(110px, 1fr))' }}>
            {previews.map((p, idx) => (
              <div key={p.url} className="position-relative rounded-3 overflow-hidden border" style={{ aspectRatio: '4 / 3' }}>
                <img src={p.url} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                <button
                  type="button"
                  className="btn btn-sm btn-dark position-absolute top-0 end-0 m-1 p-0 d-flex align-items-center justify-content-center"
                  style={{ width: 22, height: 22, borderRadius: '50%', opacity: 0.85 }}
                  onClick={() => setFiles((list) => list.filter((_, i) => i !== idx))}
                  disabled={uploading}
                  aria-label="Remove photo"
                >
                  <i className="bi bi-x"></i>
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 p-2 px-3 rounded-3 border bg-light">
          <label className="form-check mb-0 small">
            <input
              type="checkbox"
              className="form-check-input"
              checked={useFallbackGeo}
              onChange={(e) => setUseFallbackGeo(e.target.checked)}
              disabled={!fallbackGeo}
            />
            <span className="form-check-label">
              {fallbackGeo
                ? `If photo has no EXIF GPS, tag with ${fallbackGeo.source === 'device' ? 'my current GPS' : 'project site GPS'} (${fallbackGeo.lat.toFixed(4)}, ${fallbackGeo.lng.toFixed(4)})`
                : 'No fallback GPS set yet (photos will use their own EXIF GPS if available)'}
            </span>
          </label>
          <button type="button" className="btn btn-line btn-sm" onClick={useMyGps} disabled={uploading}>
            <i className="bi bi-crosshair"></i> Use my GPS
          </button>
        </div>

        {error && <div className="field-error">{error}</div>}
      </form>
    </Modal>
  )
}
