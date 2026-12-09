import { useEffect, useState, type FormEvent } from 'react'
import { supabase } from '../../supabaseClient'
import { useAuth } from '../../auth/context'
import { usePageTitle } from '../../usePageTitle'
import { useClock } from '../../lib/clock'
import { concernCategoryMeta, concernPriorityMeta, concernStatusMeta } from '../../lib/concerns'
import { sendAdminEmail, sendEmailNotification } from '../../lib/emailjs'
import { useCooldown } from '../../lib/rateLimit'
import { PUROKS, errMsg, fmtDateTime, fullName, normalizePurok, relativeTime } from '../../lib/format'
import { compressImage } from '../../lib/imageOpt'
import { currentPosition, readPhotoMeta } from '../../lib/projectFiles'
import { mapsLink } from '../../lib/projectChecklist'
import { useRealtimeTables } from '../../lib/realtime'
import type { CommunityConcern, ConcernCategory, ConcernPriority } from '../../lib/types'
import { EmptyState, Modal, PageLoader, Pill, TimeoutAlert } from '../../components/ui'
import { Pagination, usePagination } from '../../components/Pagination'
import { SinglePinMap } from '../../components/ProjectMap'
import VerificationNotice from './VerificationNotice'

export default function ResidentConcerns() {
  usePageTitle('Community concerns • OneSitio')
  const { profile } = useAuth()
  const { now } = useClock()
  const [rows, setRows] = useState<CommunityConcern[] | null>(null)
  const [dbError, setDbError] = useState('')
  const [creating, setCreating] = useState(false)
  const [open, setOpen] = useState<CommunityConcern | null>(null)
  const [reload, setReload] = useState(0)
  const concernCd = useCooldown(`concern-submit:${profile?.id ?? 'anon'}`, 300)

  useEffect(() => {
    if (!profile) return
    let cancelled = false
    supabase
      .from('community_concerns')
      .select('*')
      .eq('reporter_id', profile.id)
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
  }, [profile, reload])

  useRealtimeTables(['community_concerns'], () => setReload((n) => n + 1), {
    enabled: Boolean(profile?.id),
  })

  const pager = usePagination(rows ?? [], 10)

  if (!profile || rows === null) return <PageLoader />
  const verified = profile.verification_status === 'verified'

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Community concerns</h1>
          <p className="page-sub">Report streetlight outages, clogged drainage, garbage issues, or neighborhood concerns directly to Barangay Talampas.</p>
        </div>
        <button type="button" className="btn btn-ink" onClick={() => setCreating(true)} disabled={!verified || concernCd.active}>
          <i className="bi bi-plus-lg"></i> {concernCd.active ? `Wait ${concernCd.label}` : 'Report a concern'}
        </button>
      </div>

      <VerificationNotice profile={profile} />
      {concernCd.active && <TimeoutAlert label={concernCd.label} detail="You recently filed a community concern." className="mb-4" />}

      {dbError && (
        <div className="note note-warn mb-4">
          <i className="bi bi-exclamation-triangle"></i>
          <span>Community concerns require running <code>supabase/community_and_settings.sql</code> first.</span>
        </div>
      )}

      <div className="panel">
        {rows.length === 0 ? (
          <EmptyState
            icon="bi-life-preserver"
            title="No concerns reported yet"
            text="Spot a busted streetlight, flooded canal, or road hazard? Let the barangay know with a photo and GPS pin."
            action={verified ? <button type="button" className="btn btn-line btn-sm" onClick={() => setCreating(true)}>Report a concern</button> : undefined}
          />
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Ticket</th><th>Concern</th><th>Location</th><th>Filed</th><th className="text-end">Status</th></tr></thead>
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
                      <td className="small">{[c.purok, c.location_detail].filter(Boolean).join(' · ') || '—'}</td>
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

      {creating && (
        <NewConcernModal
          defaultPurok={normalizePurok(profile.purok) ?? ''}
          profileId={profile.id}
          profileEmail={profile.email}
          profileName={fullName(profile) || profile.email || 'Resident'}
          onClose={() => setCreating(false)}
          onCreated={() => {
            concernCd.trigger()
            setCreating(false)
            setReload((n) => n + 1)
          }}
        />
      )}

      {open && <ConcernDetailModal concern={open} onClose={() => setOpen(null)} />}
    </>
  )
}

function NewConcernModal({
  defaultPurok,
  profileId,
  profileEmail,
  profileName,
  onClose,
  onCreated,
}: {
  defaultPurok: string
  profileId: string
  profileEmail: string | null
  profileName: string
  onClose: () => void
  onCreated: () => void
}) {
  const [category, setCategory] = useState<ConcernCategory>('streetlight')
  const [priority, setPriority] = useState<ConcernPriority>('normal')
  const [purok, setPurok] = useState(defaultPurok)
  const [locationDetail, setLocationDetail] = useState('')
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [photo, setPhoto] = useState<File | null>(null)
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const pickPhoto = async (f: File | null) => {
    setPhoto(f)
    if (!f) return
    const meta = await readPhotoMeta(f)
    if (meta.latitude != null && meta.longitude != null) setCoords({ lat: meta.latitude, lng: meta.longitude })
  }

  const useGps = async () => {
    setError('')
    try {
      const p = await currentPosition()
      setCoords({ lat: p.latitude, lng: p.longitude })
    } catch (e) {
      setError(errMsg(e))
    }
  }

  const submit = async (e?: FormEvent) => {
    e?.preventDefault()
    if (!title.trim()) return setError('Enter a short title for the concern.')
    if (description.trim().length < 15) return setError('Describe the issue (at least 15 characters).')
    setBusy(true)
    setError('')
    try {
      let photoPath: string | null = null
      if (photo) {
        const opt = await compressImage(photo, { maxSide: 1400, quality: 0.8 })
        photoPath = `${profileId}/concern-${Date.now()}.${opt.ext}`
        const { error: upErr } = await supabase.storage.from('concern-photos').upload(photoPath, opt.blob, { contentType: opt.mimeType })
        if (upErr) throw upErr
      }
      const { data, error: dbErr } = await supabase
        .from('community_concerns')
        .insert({
          category,
          priority,
          purok: purok || null,
          location_detail: locationDetail.trim() || null,
          title: title.trim(),
          description: description.trim(),
          photo_path: photoPath,
          latitude: coords?.lat ?? null,
          longitude: coords?.lng ?? null,
        })
        .select('ticket_code')
        .single()
      if (dbErr) {
        if (photoPath) await supabase.storage.from('concern-photos').remove([photoPath])
        throw dbErr
      }
      const code = (data as { ticket_code?: string })?.ticket_code ?? 'CON'
      void sendEmailNotification({
        toEmail: profileEmail,
        toName: profileName,
        subject: `[OneSitio] Concern Received · ${code}`,
        title: `Community concern filed: ${title.trim()}`,
        message: `Thank you for reporting this issue (${concernCategoryMeta[category].label}). The Barangay Talampas Admin will review it and post updates on your ticket.`,
        referenceCode: code,
        status: 'Open',
        actionPath: '/app/concerns',
      })
      void sendAdminEmail({
        subject: `[OneSitio] New Concern ${code}: ${title.trim()}`,
        title: `New ${priority === 'urgent' ? 'URGENT ' : ''}community concern`,
        message: `${profileName} reported "${title.trim()}" (${purok || 'Talampas'} · ${locationDetail.trim() || 'no landmark'}). ${description.trim()}`,
        referenceCode: code,
        status: priority === 'urgent' ? 'Urgent · Open' : 'Open',
        actionPath: '/admin/concerns',
      })
      onCreated()
    } catch (err) {
      setError(errMsg(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      wide
      onClose={onClose}
      title="Report a community concern"
      footer={
        <>
          <button type="button" className="btn btn-line" onClick={onClose}>Cancel</button>
          <button type="button" className="btn btn-ink" onClick={() => submit()} disabled={busy}>
            {busy && <span className="spinner-border spinner-border-sm" aria-hidden="true"></span>} Submit concern
          </button>
        </>
      }
    >
      <form className="row g-3" onSubmit={submit}>
        <div className="col-md-6">
          <label className="form-label">Category</label>
          <select className="form-select" value={category} onChange={(e) => setCategory(e.target.value as ConcernCategory)}>
            {(Object.keys(concernCategoryMeta) as ConcernCategory[]).map((k) => (
              <option key={k} value={k}>{concernCategoryMeta[k].label}</option>
            ))}
          </select>
        </div>
        <div className="col-md-6">
          <label className="form-label">Priority</label>
          <select className="form-select" value={priority} onChange={(e) => setPriority(e.target.value as ConcernPriority)}>
            <option value="low">Low — minor issue</option>
            <option value="normal">Normal — needs attention</option>
            <option value="urgent">Urgent — safety / flooding / emergency</option>
          </select>
        </div>
        <div className="col-md-4">
          <label className="form-label">Purok</label>
          <select className="form-select" value={purok} onChange={(e) => setPurok(e.target.value)}>
            <option value="">Select purok…</option>
            {PUROKS.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        </div>
        <div className="col-md-8">
          <label className="form-label">Exact street / landmark</label>
          <input className="form-control" value={locationDetail} onChange={(e) => setLocationDetail(e.target.value)} placeholder="e.g. Near Purok 4 Basketball Court" />
        </div>
        <div className="col-12">
          <label className="form-label">Short title</label>
          <input className="form-control" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. 2 solar streetlights not working" />
        </div>
        <div className="col-12">
          <label className="form-label">Details</label>
          <textarea className="form-control" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Describe what happened, how long it has been like this, and who is affected." />
          <div className="form-text">{description.trim().length}/15 minimum</div>
        </div>
        <div className="col-md-7">
          <label className="form-label">Photo <span className="text-muted">(optional)</span></label>
          <input type="file" accept="image/*" capture="environment" className="form-control" onChange={(e) => pickPhoto(e.target.files?.[0] ?? null)} />
        </div>
        <div className="col-md-5 d-flex align-items-end">
          <button type="button" className="btn btn-line w-100" onClick={useGps}>
            <i className="bi bi-crosshair"></i> Pin my GPS location
          </button>
        </div>
        {coords && (
          <div className="col-12">
            <div className="small text-muted mb-1"><i className="bi bi-geo-alt text-danger"></i> Pinned: {coords.lat.toFixed(5)}, {coords.lng.toFixed(5)}</div>
            <SinglePinMap lat={coords.lat} lng={coords.lng} label={title || 'Concern location'} height={180} />
          </div>
        )}
        {error && <div className="col-12"><div className="field-error">{error}</div></div>}
      </form>
    </Modal>
  )
}

function ConcernDetailModal({ concern, onClose }: { concern: CommunityConcern; onClose: () => void }) {
  const [photoUrl, setPhotoUrl] = useState<string | null>(null)
  const cat = concernCategoryMeta[concern.category] ?? concernCategoryMeta.other
  const st = concernStatusMeta[concern.status] ?? concernStatusMeta.open
  const pr = concernPriorityMeta[concern.priority] ?? concernPriorityMeta.normal

  useEffect(() => {
    if (!concern.photo_path) return
    supabase.storage.from('concern-photos').createSignedUrl(concern.photo_path, 600).then(({ data }) => setPhotoUrl(data?.signedUrl ?? null))
  }, [concern.photo_path])

  return (
    <Modal open wide onClose={onClose} title={`${concern.ticket_code} · ${concern.title}`}>
      <div className="d-flex flex-wrap gap-2 mb-3">
        <Pill tone={st.tone}>{st.label}</Pill>
        <Pill tone={pr.tone}>{pr.label} priority</Pill>
        <Pill tone="gray">{cat.label}</Pill>
      </div>
      <dl className="kv mb-3">
        <dt>Location</dt><dd>{[concern.purok, concern.location_detail].filter(Boolean).join(' · ') || '—'}</dd>
        <dt>Filed</dt><dd>{fmtDateTime(concern.created_at)}</dd>
        <dt>Details</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{concern.description}</dd>
        <dt>Barangay response</dt>
        <dd>{concern.staff_response || <span className="text-muted">Waiting for barangay admin update.</span>}</dd>
        {concern.handled_at && (<><dt>Updated</dt><dd>{fmtDateTime(concern.handled_at)}</dd></>)}
      </dl>
      {photoUrl && <a href={photoUrl} target="_blank" rel="noreferrer"><img src={photoUrl} alt="Concern photo" className="upload-preview mb-3" /></a>}
      {concern.latitude != null && concern.longitude != null && (
        <div>
          <div className="d-flex justify-content-between align-items-center mb-1">
            <span className="form-label mb-0">Pinned GPS location</span>
            <a className="small" href={mapsLink(concern.latitude, concern.longitude)} target="_blank" rel="noreferrer">Open in Google Maps</a>
          </div>
          <SinglePinMap lat={concern.latitude} lng={concern.longitude} label={concern.title} height={200} />
        </div>
      )}
    </Modal>
  )
}
