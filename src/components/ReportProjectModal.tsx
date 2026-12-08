import { useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { useAuth } from '../auth/context'
import { errMsg } from '../lib/format'
import { compressImage } from '../lib/imageOpt'
import { reportReasonLabel } from '../lib/projectChecklist'
import { currentPosition, readPhotoMeta } from '../lib/projectFiles'
import type { Project, ReportReason } from '../lib/types'
import { Modal } from './ui'

export default function ReportProjectModal({ project, onClose, onSent }: { project: Pick<Project, 'id' | 'title'>; onClose: () => void; onSent?: () => void }) {
  const { session, profile } = useAuth()
  const location = useLocation()
  const [reason, setReason] = useState<ReportReason | ''>('')
  const [details, setDetails] = useState('')
  const [photo, setPhoto] = useState<File | null>(null)
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [sent, setSent] = useState(false)

  const verified = profile?.verification_status === 'verified'

  const pickPhoto = async (f: File | null) => {
    setPhoto(f)
    if (!f) return
    const m = await readPhotoMeta(f)
    if (m.latitude != null && m.longitude != null) setCoords({ lat: m.latitude, lng: m.longitude })
  }

  const useLocationNow = async () => {
    setError('')
    try {
      const p = await currentPosition()
      setCoords({ lat: p.latitude, lng: p.longitude })
    } catch (e) {
      setError(errMsg(e))
    }
  }

  const submit = async () => {
    if (!reason) return setError('Pumili ng dahilan.')
    if (details.trim().length < 20) return setError('Ilarawan ang nakita mo (hindi bababa sa 20 letra).')
    if (!session) return
    setBusy(true)
    setError('')
    try {
      let evidencePath: string | null = null
      if (photo) {
        const opt = await compressImage(photo, { maxSide: 1400, quality: 0.8 })
        evidencePath = `${session.user.id}/${project.id}-${Date.now()}.${opt.ext}`
        const { error: upErr } = await supabase.storage.from('report-evidence').upload(evidencePath, opt.blob, { contentType: opt.mimeType })
        if (upErr) throw upErr
      }
      const { error: dbErr } = await supabase.from('project_reports').insert({
        project_id: project.id,
        reason,
        details: details.trim(),
        evidence_path: evidencePath,
        latitude: coords?.lat ?? null,
        longitude: coords?.lng ?? null,
      })
      if (dbErr) {
        if (evidencePath) await supabase.storage.from('report-evidence').remove([evidencePath])
        if (dbErr.code === '23505') throw new Error('May bukas ka nang report para sa proyektong ito. Hintayin muna ang sagot.')
        throw dbErr
      }
      setSent(true)
      onSent?.()
    } catch (e) {
      setError(errMsg(e))
    } finally {
      setBusy(false)
    }
  }

  let body
  if (!session) {
    body = (
      <div className="text-center py-3">
        <i className="bi bi-person-lock fs-2 text-muted"></i>
        <p className="mt-2">Mag-sign in muna para makapag-report. Kailangan ito para maiwasan ang pekeng report.</p>
        <Link to="/login" state={{ from: location.pathname }} className="btn btn-ink">Sign in</Link>
      </div>
    )
  } else if (!verified) {
    body = (
      <div className="note note-warn">
        <i className="bi bi-shield-exclamation"></i>
        <span>Ang mga <b>verified na residente</b> lang ang puwedeng mag-report. I-upload ang iyong valid ID sa <Link to="/app/profile">Profile & ID</Link>.</span>
      </div>
    )
  } else if (sent) {
    body = (
      <div className="text-center py-3">
        <i className="bi bi-check-circle fs-2" style={{ color: 'var(--ok)' }}></i>
        <h3 className="h5 mt-2">Salamat! Naipadala ang report.</h3>
        <p className="text-muted small mb-0">
          Makikita ito ng DPWH at ng barangay, at naitala sa public ledger (walang pangalan). Sundan ang sagot sa <Link to="/app/reports">My reports</Link>.
        </p>
      </div>
    )
  } else {
    body = (
      <div className="d-flex flex-column gap-3">
        <div className="note">
          <i className="bi bi-incognito"></i>
          <span className="small">Hindi ipapakita sa publiko ang pangalan mo. Ang DPWH at barangay ay makakakita lang ng report, hindi ng iyong account details.</span>
        </div>
        <div>
          <label className="form-label">Ano ang problema?</label>
          <div className="reason-list">
            {(Object.keys(reportReasonLabel) as ReportReason[]).map((r) => (
              <label key={r} className={`reason-opt ${reason === r ? 'active' : ''}`}>
                <input type="radio" name="reason" value={r} checked={reason === r} onChange={() => setReason(r)} />
                {reportReasonLabel[r]}
              </label>
            ))}
          </div>
        </div>
        <div>
          <label className="form-label">Ilarawan ang nakita mo</label>
          <textarea
            className="form-control"
            rows={4}
            value={details}
            onChange={(e) => setDetails(e.target.value)}
            placeholder="Hal. Pumunta ako sa Purok 4 noong Dec 2, walang flood barrier na nakalagay. Ang daluyan ng tubig ay hindi pa rin naayos."
          />
          <div className="form-text">{details.trim().length}/20 minimum</div>
        </div>
        <div className="row g-2">
          <div className="col-md-7">
            <label className="form-label">Litrato bilang ebidensya (optional)</label>
            <input type="file" accept="image/*" capture="environment" className="form-control" onChange={(e) => pickPhoto(e.target.files?.[0] ?? null)} />
          </div>
          <div className="col-md-5 d-flex flex-column justify-content-end">
            <button type="button" className="btn btn-line" onClick={useLocationNow}><i className="bi bi-crosshair"></i> Nasa site ako ngayon</button>
          </div>
          {coords && <div className="col-12 form-text"><i className="bi bi-geo-alt"></i> Lokasyon: {coords.lat.toFixed(5)}, {coords.lng.toFixed(5)}</div>}
        </div>
        {error && <div className="field-error">{error}</div>}
      </div>
    )
  }

  const canSubmit = session && verified && !sent
  return (
    <Modal
      open
      onClose={onClose}
      title={`I-report: ${project.title}`}
      footer={
        <>
          <button type="button" className="btn btn-line" onClick={onClose}>{sent ? 'Close' : 'Cancel'}</button>
          {canSubmit && (
            <button type="button" className="btn btn-ink" onClick={submit} disabled={busy}>
              {busy && <span className="spinner-border spinner-border-sm" aria-hidden="true"></span>} Ipadala ang report
            </button>
          )}
        </>
      }
    >
      {body}
    </Modal>
  )
}
