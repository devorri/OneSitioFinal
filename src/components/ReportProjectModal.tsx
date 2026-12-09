import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { useAuth } from '../auth/context'
import { useClock } from '../lib/clock'
import { errMsg } from '../lib/format'
import { compressImage } from '../lib/imageOpt'
import { reportReasonLabel } from '../lib/projectChecklist'
import { currentPosition, readPhotoMeta } from '../lib/projectFiles'
import type { Project, ReportReason } from '../lib/types'
import { Modal } from './ui'

const COOLDOWN_MS = 24 * 60 * 60 * 1000 // 1 report per project per 24 hours

function formatRemaining(ms: number) {
  const totalMin = Math.max(1, Math.ceil(ms / 60_000))
  const h = Math.floor(totalMin / 60)
  const m = totalMin % 60
  if (h > 0 && m > 0) return `${h}h ${m}m`
  if (h > 0) return `${h}h`
  return `${m}m`
}

export default function ReportProjectModal({ project, onClose, onSent }: { project: Pick<Project, 'id' | 'title'>; onClose: () => void; onSent?: () => void }) {
  const { session, profile } = useAuth()
  const { now } = useClock()
  const location = useLocation()
  const [reason, setReason] = useState<ReportReason | ''>('')
  const [details, setDetails] = useState('')
  const [photo, setPhoto] = useState<File | null>(null)
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [sent, setSent] = useState(false)
  const [checkingLimit, setCheckingLimit] = useState(Boolean(session))
  const [lastReport, setLastReport] = useState<{ status: string; created_at: string } | null>(null)

  const verified = profile?.verification_status === 'verified'
  const uid = session?.user.id ?? null

  useEffect(() => {
    if (!uid) return
    let cancelled = false
    supabase
      .from('project_reports')
      .select('status, created_at')
      .eq('project_id', project.id)
      .eq('reporter_id', uid)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
      .then(({ data }) => {
        if (cancelled) return
        setLastReport((data as { status: string; created_at: string } | null) ?? null)
        setCheckingLimit(false)
      })
    return () => {
      cancelled = true
    }
  }, [project.id, uid])

  const hasOpenReport = !!lastReport && (lastReport.status === 'open' || lastReport.status === 'under_review')
  const cooldownMsLeft = lastReport ? COOLDOWN_MS - (now.getTime() - new Date(lastReport.created_at).getTime()) : 0
  const onCooldown = !hasOpenReport && cooldownMsLeft > 0 && cooldownMsLeft <= COOLDOWN_MS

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
  } else if (checkingLimit) {
    body = (
      <div className="text-center py-4 text-muted small">
        <span className="spinner-border spinner-border-sm me-2" aria-hidden="true"></span>
        Checking report availability…
      </div>
    )
  } else if (hasOpenReport) {
    body = (
      <div className="note note-warn">
        <i className="bi bi-hourglass-split"></i>
        <span>
          May bukas ka nang report para sa proyektong ito. Hintayin muna ang sagot ng barangay o DPWH bago mag-report ulit. Tingnan sa <Link to="/app/reports">My project reports</Link>.
        </span>
      </div>
    )
  } else if (onCooldown) {
    body = (
      <div className="alert alert-danger py-2 px-3 small d-flex align-items-start gap-2 mb-0" role="alert">
        <i className="bi bi-exclamation-octagon-fill mt-1 flex-shrink-0"></i>
        <span>
          <strong>We cannot process your request right now.</strong> Isang beses lang sa loob ng 24 oras puwedeng mag-report sa bawat proyekto. Subukan ulit pagkatapos ng <strong>{formatRemaining(cooldownMsLeft)}</strong>.
        </span>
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
          <span className="small">Hindi ipapakita sa publiko, barangay admin, o DPWH ang pangalan o profile photo mo. Hanggang <strong>1 report bawat 24 oras</strong> sa bawat proyekto.</span>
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
            <label className="form-label">Litrato ng project site (optional — huwag isama ang mukha mo)</label>
            <input type="file" accept="image/*" capture="environment" className="form-control" onChange={(e) => pickPhoto(e.target.files?.[0] ?? null)} />
            <div className="form-text">Para lang sa ebidensya ng site (hal. walang proyekto o sira). Tinatanggal ang phone metadata bago i-upload.</div>
          </div>
          <div className="col-md-5 d-flex flex-column justify-content-end">
            <button type="button" className="btn btn-line" onClick={useLocationNow}><i className="bi bi-crosshair"></i> Nasa site ako ngayon</button>
          </div>
          {coords && <div className="col-12 form-text"><i className="bi bi-geo-alt"></i> Lokasyon ng site: {coords.lat.toFixed(5)}, {coords.lng.toFixed(5)}</div>}
        </div>
        {error && <div className="field-error">{error}</div>}
      </div>
    )
  }

  const canSubmit = session && verified && !sent && !checkingLimit && !hasOpenReport && !onCooldown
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
