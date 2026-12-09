import { useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'
import { errMsg, peso } from '../lib/format'
import { useCooldown } from '../lib/rateLimit'
import type { DocumentRequest } from '../lib/types'
import { Modal } from './ui'

type Qr = { intent_id: string; qr_image: string; expires_at: string; amount: number; test_url?: string | null }

const POLL_MS = 4000

/** Calls the paymongo-checkout edge function and pulls out a readable error. */
async function callPay<T>(body: Record<string, unknown>): Promise<{ data?: T; error?: string }> {
  try {
    const { data, error: fnErr } = await supabase.functions.invoke('paymongo-checkout', { body })
    let message = data?.error as string | undefined
    if (fnErr && !message) {
      const ctx = (fnErr as { context?: { json?: () => Promise<{ error?: string }> } }).context
      message = typeof ctx?.json === 'function' ? (await ctx.json().catch(() => null))?.error : undefined
      message ??= /failed to send a request/i.test(errMsg(fnErr))
        ? 'Online payment service (paymongo-checkout) is not deployed on Supabase yet. Please deploy it or pay cash at the Barangay Hall.'
        : errMsg(fnErr)
    }
    return message ? { error: message } : { data: data as T }
  } catch (e) {
    return { error: errMsg(e) }
  }
}

function mmss(ms: number) {
  const s = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/**
 * Dynamic QR Ph inside OneSitio: the QR already has the exact fee, the resident scans it with
 * any bank or e-wallet app, and this modal detects the payment by itself.
 * GCash / Maya / card still go through PayMongo's hosted page ("Other ways to pay").
 */
export default function PayModal({
  request,
  onClose,
  onPaid,
}: {
  request: DocumentRequest | null
  onClose: () => void
  onPaid?: () => void
}) {
  // bumping the key remounts the QR panel → loads a QR again (fresh = force a brand-new one)
  const [attempt, setAttempt] = useState({ n: 0, fresh: false })
  const [paid, setPaid] = useState(false)
  const [redirecting, setRedirecting] = useState(false)
  const [hostedError, setHostedError] = useState('')
  const payCd = useCooldown(`pay-checkout:${request?.id ?? 'none'}`, 15)

  const close = () => {
    if (redirecting) return
    setHostedError('')
    if (paid) onPaid?.()
    setPaid(false)
    onClose()
  }

  const payOtherWays = async () => {
    if (!request || payCd.active) return
    setRedirecting(true)
    setHostedError('')
    payCd.trigger()
    const res = await callPay<{ checkout_url: string }>({ action: 'create', request_id: request.id })
    if (res.error || !res.data?.checkout_url) {
      setHostedError(res.error ?? 'Could not open the payment page. Try again.')
      setRedirecting(false)
      return
    }
    window.location.href = res.data.checkout_url
  }

  return (
    <Modal
      open={!!request}
      onClose={close}
      title={paid ? 'Payment received' : 'Scan to pay'}
      footer={
        paid ? (
          <button type="button" className="btn btn-ink" onClick={close}>Done</button>
        ) : (
          <>
            <button type="button" className="btn btn-line" onClick={payOtherWays} disabled={redirecting || payCd.active}>
              {redirecting ? <span className="spinner-border spinner-border-sm" aria-hidden="true"></span> : <i className="bi bi-credit-card"></i>}
              {redirecting ? 'Opening PayMongo…' : payCd.active ? `Wait ${payCd.label}` : 'GCash / Maya / card instead'}
            </button>
            <button type="button" className="btn btn-ink" onClick={close} disabled={redirecting}>Close</button>
          </>
        )
      }
    >
      {request && (
        <>
          <div className="d-flex justify-content-between align-items-baseline mb-3">
            <div>
              <div className="fw-semibold">{request.document_types?.name}</div>
              <div className="text-muted small mono">{request.reference_code}</div>
            </div>
            <div className="stat-value" style={{ fontSize: '1.4rem' }}>{peso(request.fee)}</div>
          </div>

          {paid ? (
            <div className="text-center py-3">
              <i className="bi bi-check-circle-fill" style={{ fontSize: '3rem', color: 'var(--bs-success, #198754)' }}></i>
              <p className="mt-2 mb-0">
                Thank you! Your payment of <strong>{peso(request.fee)}</strong> is recorded and your document is now{' '}
                <strong>Ready for pickup</strong>. Bring a valid ID and your reference code to the Barangay Hall.
              </p>
            </div>
          ) : (
            <QrPanel
              key={attempt.n}
              requestId={request.id}
              fresh={attempt.fresh}
              onNew={() => setAttempt((a) => ({ n: a.n + 1, fresh: true }))}
              onPaid={() => setPaid(true)}
            />
          )}

          {hostedError && <div className="alert alert-danger mt-3 mb-0">{hostedError}</div>}
        </>
      )}
    </Modal>
  )
}

function QrPanel({ requestId, fresh, onNew, onPaid }: { requestId: string; fresh: boolean; onNew: () => void; onPaid: () => void }) {
  const [qr, setQr] = useState<Qr | null>(null)
  const [error, setError] = useState('')
  const [now, setNow] = useState(() => Date.now())

  // load (or reuse) the QR
  useEffect(() => {
    let stop = false
    callPay<Qr>({ action: 'qr', request_id: requestId, fresh }).then((res) => {
      if (stop) return
      if (res.error || !res.data?.qr_image) setError(res.error ?? 'Could not create the QR code. Try again.')
      else setQr(res.data)
    })
    return () => {
      stop = true
    }
  }, [requestId, fresh])

  const msLeft = qr ? new Date(qr.expires_at).getTime() - now : 0
  const expired = !!qr && msLeft <= 0

  // countdown
  useEffect(() => {
    if (!qr || expired) return
    const t = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(t)
  }, [qr, expired])

  // watch for the payment (the server re-checks with PayMongo; the webhook covers closed tabs)
  useEffect(() => {
    if (!qr || expired) return
    let stop = false
    let busy = false
    const check = async () => {
      if (busy || stop || document.hidden) return
      busy = true
      const res = await callPay<{ status: string }>({ action: 'verify', request_id: requestId })
      busy = false
      if (!stop && res.data?.status === 'paid') onPaid()
    }
    const t = window.setInterval(check, POLL_MS)
    const onVisible = () => !document.hidden && check() // phones: came back from the GCash app
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      stop = true
      window.clearInterval(t)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [qr, expired, requestId, onPaid])

  if (error) {
    return (
      <div className="alert alert-danger d-flex align-items-center justify-content-between gap-2 mb-0">
        <span>{error}</span>
        <button type="button" className="btn btn-line btn-sm" onClick={onNew}>Try again</button>
      </div>
    )
  }

  if (!qr) {
    return (
      <div className="d-flex flex-column align-items-center justify-content-center gap-2 py-5 text-muted">
        <span className="spinner-border" aria-hidden="true"></span>
        <span className="small">Generating your QR code…</span>
      </div>
    )
  }

  return (
    <div className="text-center">
      <div
        className="mx-auto mb-2 p-2"
        style={{
          width: 'min(260px, 100%)',
          background: '#fff',
          border: '1px solid rgba(0,0,0,.12)',
          borderRadius: 12,
          position: 'relative',
        }}
      >
        <img
          src={qr.qr_image}
          alt={`QR Ph code for ${peso(qr.amount)}`}
          style={{ width: '100%', display: 'block', filter: expired ? 'blur(6px) grayscale(1)' : undefined, opacity: expired ? 0.4 : 1 }}
        />
        {expired && (
          <div className="d-flex flex-column align-items-center justify-content-center gap-2" style={{ position: 'absolute', inset: 0 }}>
            <span className="fw-semibold">QR expired</span>
            <button type="button" className="btn btn-ink btn-sm" onClick={onNew}>
              <i className="bi bi-arrow-clockwise"></i> New QR
            </button>
          </div>
        )}
      </div>

      {!expired && (
        <div className="small text-muted mb-3 d-flex align-items-center justify-content-center gap-2">
          <span className="spinner-grow spinner-grow-sm" aria-hidden="true" style={{ width: 8, height: 8 }}></span>
          Waiting for payment · expires in <span className="mono">{mmss(msLeft)}</span>
        </div>
      )}

      <ol className="small text-start mb-3 ps-3">
        <li>Open GCash, Maya, or any bank app and choose <strong>Scan QR</strong>.</li>
        <li>Scan this code. The amount ({peso(qr.amount)}) is already filled in.</li>
        <li>Confirm the payment. This window updates on its own.</li>
      </ol>

      <div className="d-flex justify-content-center gap-2 mb-3">
        <a className="btn btn-line btn-sm" href={qr.qr_image} download={`onesitio-qrph-${qr.intent_id}.png`}>
          <i className="bi bi-download"></i> Save QR
        </a>
        {qr.test_url && (
          <a className="btn btn-line btn-sm" href={qr.test_url} target="_blank" rel="noreferrer">
            <i className="bi bi-bug"></i> Simulate payment (test)
          </a>
        )}
      </div>

      <div className="note text-start">
        <i className="bi bi-phone"></i>
        <span className="small">
          On your phone? Tap <strong>Save QR</strong>, then in your bank or e-wallet app use <em>Upload QR</em> / <em>Scan from
          gallery</em>. Prefer cash? Pay at the Barangay Hall instead.
        </span>
      </div>

      {qr.test_url !== undefined && qr.test_url !== null && (
        <div className="note note-warn text-start mt-2">
          <i className="bi bi-exclamation-triangle"></i>
          <span className="small">Test mode: this is a real QR Ph code. Don’t scan and pay it. Use “Simulate payment” instead.</span>
        </div>
      )}
    </div>
  )
}
