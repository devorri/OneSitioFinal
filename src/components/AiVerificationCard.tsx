import { useState } from 'react'
import { supabase } from '../supabaseClient'
import { errMsg, fmtDateTime } from '../lib/format'
import { useCooldown } from '../lib/rateLimit'
import type { AiVerificationReport, Profile } from '../lib/types'
import { Pill } from './ui'

const RISK_META: Record<AiVerificationReport['risk_level'], { label: string; tone: 'green' | 'amber' | 'red'; noteClass: string }> = {
  low: { label: 'Low risk · Likely authentic', tone: 'green', noteClass: 'note-ok' },
  medium: { label: 'Medium risk · Check closely', tone: 'amber', noteClass: 'note-warn' },
  high: { label: 'High risk · Suspicious', tone: 'red', noteClass: 'note-bad' },
}

const FACE_LABEL: Record<AiVerificationReport['face_match'], { label: string; tone: 'green' | 'amber' | 'red' | 'gray' }> = {
  likely_match: { label: 'Likely match', tone: 'green' },
  uncertain: { label: 'Uncertain', tone: 'amber' },
  mismatch: { label: 'Mismatch', tone: 'red' },
  no_selfie: { label: 'No selfie', tone: 'gray' },
}

const PROFILE_LABEL: Record<AiVerificationReport['profile_match'], { label: string; tone: 'green' | 'amber' | 'red' }> = {
  match: { label: 'Matches profile', tone: 'green' },
  partial: { label: 'Partial match', tone: 'amber' },
  mismatch: { label: 'Mismatch', tone: 'red' },
}

export default function AiVerificationCard({
  resident,
  onChecked,
}: {
  resident: Profile
  onChecked?: (report: AiVerificationReport) => void
}) {
  const [report, setReport] = useState<AiVerificationReport | null>(resident.ai_verification ?? null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saveWarning, setSaveWarning] = useState('')
  const aiCd = useCooldown(`ai-check:${resident.id}`, 30)

  const runCheck = async () => {
    if (aiCd.active) return
    setBusy(true)
    setError('')
    setSaveWarning('')
    const { data, error: fnErr } = await supabase.functions.invoke('ai-verify-id', {
      body: { action: 'verify_resident', resident_id: resident.id },
    })
    let msg = (data as { error?: string } | null)?.error
    if (fnErr && !msg) {
      const ctx = (fnErr as { context?: { json?: () => Promise<{ error?: string }> } }).context
      msg = typeof ctx?.json === 'function' ? (await ctx.json().catch(() => null))?.error : undefined
      msg ??= /failed to send a request/i.test(errMsg(fnErr))
        ? 'AI check service (ai-verify-id) is not deployed on Supabase yet. You can still verify the resident manually.'
        : errMsg(fnErr)
    }
    setBusy(false)
    if (msg) {
      setError(msg)
      return
    }
    aiCd.trigger()
    const res = data as { report?: AiVerificationReport; saved?: boolean; save_note?: string | null }
    if (res.report) {
      setReport(res.report)
      if (res.saved === false) {
        setSaveWarning('Report generated, but run supabase/ai_and_admin.sql to persist AI results to the database.')
      }
      onChecked?.(res.report)
    }
  }

  const risk = report ? (RISK_META[report.risk_level] ?? RISK_META.medium) : null
  const face = report ? (FACE_LABEL[report.face_match] ?? FACE_LABEL.uncertain) : null
  const profMatch = report ? (PROFILE_LABEL[report.profile_match] ?? PROFILE_LABEL.partial) : null

  return (
    <div className="ai-card">
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-2">
        <div className="d-flex align-items-center gap-2">
          <i className="bi bi-stars text-primary"></i>
          <span className="fw-semibold">AI Authenticity &amp; Face Check</span>
          {risk && <Pill tone={risk.tone}>{risk.label}</Pill>}
        </div>
        <button
          type="button"
          className="btn btn-line btn-sm"
          onClick={runCheck}
          disabled={busy || aiCd.active || !resident.id_image_path}
          title={!resident.id_image_path ? 'Resident has not uploaded an ID photo yet' : ''}
        >
          {busy ? <span className="spinner-border spinner-border-sm" aria-hidden="true"></span> : <i className="bi bi-shield-check"></i>}
          {busy ? 'Analyzing ID & selfie…' : aiCd.active ? `Wait ${aiCd.label}` : report ? 'Re-run AI check' : 'Run AI check'}
        </button>
      </div>

      {!report && !error && (
        <p className="small text-muted mb-0">
          Uses Gemini Vision to inspect whether the uploaded ID and selfie look genuine or AI-generated/edited, compare the face, and cross-check printed details. Resident uploads are always accepted — staff makes the final verification call.
        </p>
      )}

      {error && (
        <div className="note note-warn py-2 mt-2">
          <i className="bi bi-exclamation-triangle"></i>
          <div className="small">
            <div>{error}</div>
            <div className="text-muted mt-1">
              To enable AI verification, set <code>GEMINI_API_KEY</code> in Supabase secrets and deploy <code>ai-verify-id</code> (see <code>supabase/AI_SETUP.md</code>).
            </div>
          </div>
        </div>
      )}

      {saveWarning && <div className="small text-muted mt-2"><i className="bi bi-info-circle me-1"></i>{saveWarning}</div>}

      {report && risk && face && profMatch && (
        <div className="d-grid gap-2 mt-2">
          {report.recommendation && (
            <div className={`note ${risk.noteClass} py-2`}>
              <i className="bi bi-clipboard2-pulse"></i>
              <span className="small"><strong>AI Summary:</strong> {report.recommendation}</span>
            </div>
          )}

          <div className="row g-2">
            <div className="col-6">
              <div className="ai-metric">
                <span className="ai-metric-k">AI-generated risk</span>
                <Pill tone={report.ai_generated_likelihood === 'low' ? 'green' : report.ai_generated_likelihood === 'high' ? 'red' : 'amber'}>
                  {report.ai_generated_likelihood}
                </Pill>
                {report.ai_generated_notes && <span className="ai-metric-note">{report.ai_generated_notes}</span>}
              </div>
            </div>
            <div className="col-6">
              <div className="ai-metric">
                <span className="ai-metric-k">Tampering / screen spoofing</span>
                <Pill tone={report.tampering_detected ? 'red' : 'green'}>
                  {report.tampering_detected ? 'Suspected' : 'None detected'}
                </Pill>
                {report.tampering_notes && <span className="ai-metric-note">{report.tampering_notes}</span>}
              </div>
            </div>
            <div className="col-6">
              <div className="ai-metric">
                <span className="ai-metric-k">ID vs. selfie face</span>
                <Pill tone={face.tone}>{face.label}</Pill>
                {report.face_match_notes && <span className="ai-metric-note">{report.face_match_notes}</span>}
              </div>
            </div>
            <div className="col-6">
              <div className="ai-metric">
                <span className="ai-metric-k">Printed vs. profile data</span>
                <Pill tone={profMatch.tone}>{profMatch.label}</Pill>
                {report.profile_match_notes && <span className="ai-metric-note">{report.profile_match_notes}</span>}
              </div>
            </div>
          </div>

          {report.extracted && (report.extracted.full_name || report.extracted.birth_date || report.extracted.id_number || report.extracted.address) && (
            <div className="ai-extracted small">
              <div className="fw-medium mb-1">Read by Gemini Vision {report.detected_id_type ? `(${report.detected_id_type})` : ''}</div>
              <div className="text-muted">
                {report.extracted.full_name && <div>Name: <strong className="text-dark">{report.extracted.full_name}</strong></div>}
                {report.extracted.birth_date && <div>Birth date: <strong className="text-dark">{report.extracted.birth_date}</strong></div>}
                {report.extracted.id_number && <div>ID no.: <strong className="text-dark mono">{report.extracted.id_number}</strong></div>}
                {report.extracted.address && <div>Address: <strong className="text-dark">{report.extracted.address}</strong></div>}
              </div>
            </div>
          )}

          {report.findings && report.findings.length > 0 && (
            <ul className="small text-muted mb-0 ps-3">
              {report.findings.map((f, i) => <li key={i}>{f}</li>)}
            </ul>
          )}

          <div className="small text-muted d-flex justify-content-between flex-wrap gap-1 pt-1 border-top">
            <span>Advisory only — final decision belongs to the Barangay Admin (Punong Barangay / Secretary).</span>
            {report.checked_at && <span>Checked {fmtDateTime(report.checked_at)}</span>}
          </div>
        </div>
      )}
    </div>
  )
}
