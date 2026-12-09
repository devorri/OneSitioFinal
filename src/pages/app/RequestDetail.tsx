import { useCallback, useEffect, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { supabase } from '../../supabaseClient'
import { useAuth } from '../../auth/context'
import { usePageTitle } from '../../usePageTitle'
import { useClock } from '../../lib/clock'
import { useSettings } from '../../lib/settings'
import { sendAdminEmail, sendEmailNotification } from '../../lib/emailjs'
import { errMsg, fmtDateTime, fullName, methodLabel, peso, relativeTime, requestSlaInfo, requestStatusMeta } from '../../lib/format'
import { useRealtimeTables } from '../../lib/realtime'
import type { DocumentRequest, Payment, RequestEvent } from '../../lib/types'
import { EmptyState, Modal, PageLoader, PaymentPill, Pill, RequestStatusPill } from '../../components/ui'
import RequestStepper from '../../components/RequestStepper'
import PayModal from '../../components/PayModal'

export default function RequestDetail() {
  const { id } = useParams()
  const { profile } = useAuth()
  const { now } = useClock()
  const { settings } = useSettings()
  const [req, setReq] = useState<DocumentRequest | null | undefined>(undefined)
  const [events, setEvents] = useState<RequestEvent[]>([])
  const [payment, setPayment] = useState<Payment | null>(null)
  const [paying, setPaying] = useState(false)
  const [cashModal, setCashModal] = useState(false)
  const [selectingCash, setSelectingCash] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [error, setError] = useState('')
  const [params, setParams] = useSearchParams()
  const returned = params.get('payment') // "success" | "cancelled" after PayMongo
  const [checking, setChecking] = useState<'idle' | 'checking' | 'paid' | 'pending'>('idle')
  usePageTitle(req ? `${req.reference_code} • OneSitio` : 'Request • OneSitio')

  const load = useCallback(async () => {
    if (!id) return
    const [r, e, p] = await Promise.all([
      supabase.from('document_requests').select('*, document_types(name)').eq('id', id).maybeSingle(),
      supabase.from('request_events').select('*').eq('request_id', id).order('created_at', { ascending: false }),
      supabase.from('payments').select('*').eq('request_id', id).maybeSingle(),
    ])
    setReq((r.data as DocumentRequest) ?? null)
    setEvents((e.data as RequestEvent[]) ?? [])
    setPayment((p.data as Payment) ?? null)
  }, [id])

  useEffect(() => {
    let cancelled = false
    Promise.resolve().then(() => {
      if (!cancelled) load()
    })
    return () => {
      cancelled = true
    }
  }, [load])

  useRealtimeTables(['document_requests', 'request_events', 'payments'], load, { enabled: Boolean(id) })

  // Back from PayMongo: ask the server to confirm with PayMongo (works even before the webhook arrives).
  useEffect(() => {
    if (returned !== 'success' || !id) return
    let stop = false
    const run = async () => {
      setChecking('checking')
      for (let i = 0; i < 6 && !stop; i++) {
        const { data } = await supabase.functions.invoke('paymongo-checkout', { body: { action: 'verify', request_id: id } })
        if (data?.status === 'paid') {
          if (!stop) {
            setChecking('paid')
            load()
          }
          return
        }
        await new Promise((r) => setTimeout(r, 2500))
      }
      if (!stop) setChecking('pending')
    }
    run()
    return () => {
      stop = true
    }
  }, [returned, id, load])

  const dismissReturn = () => {
    params.delete('payment')
    setParams(params, { replace: true })
    setChecking('idle')
  }

  if (req === undefined) return <PageLoader />
  if (req === null) {
    return <EmptyState icon="bi-search" title="Request not found" action={<Link to="/app/requests" className="btn btn-line btn-sm">Back to my requests</Link>} />
  }

  const cancel = async () => {
    if (!window.confirm('Cancel this request?')) return
    setCancelling(true)
    const { error: rpcErr } = await supabase.rpc('cancel_request', { p_request_id: req.id })
    setCancelling(false)
    if (rpcErr) return setError(errMsg(rpcErr))
    load()
  }

  const confirmCashOption = async () => {
    setSelectingCash(true)
    setError('')
    const { error: rpcErr } = await supabase.rpc('select_cash_payment', { p_request_id: req.id })
    setSelectingCash(false)
    if (rpcErr) {
      setError(errMsg(rpcErr))
      return
    }
    const payerName = fullName(profile) || profile?.email || 'Resident'
    void sendAdminEmail({
      subject: `[OneSitio] Walk-in Cash Pending · ${req.reference_code}`,
      title: `Resident chose walk-in cash for ${req.reference_code}`,
      message: `${payerName} selected cash payment (${peso(req.fee)}) at Barangay Talampas Hall for ${req.document_types?.name ?? 'document'}. Record payment when they pay at the counter.`,
      referenceCode: req.reference_code,
      status: 'Cash pending (at Hall)',
      actionPath: `/admin/requests?open=${req.id}`,
    })
    await load()
  }

  const isCashPending = req.status === 'approved' && req.payment_status === 'cash_pending' && Number(req.fee) > 0
  const needsPayment = req.status === 'approved' && req.payment_status === 'unpaid' && Number(req.fee) > 0
  const sla = requestSlaInfo(req, now)

  return (
    <>
      <Link to="/app/requests" className="small text-muted d-inline-flex align-items-center gap-1 mb-3">
        <i className="bi bi-arrow-left"></i> My requests
      </Link>

      <div className="page-head">
        <div>
          <span className="eyebrow mono">{req.reference_code}</span>
          <h1 className="mt-1">{req.document_types?.name}</h1>
          <p className="page-sub">For {req.beneficiary_name} · {req.purpose}</p>
        </div>
        <div className="d-flex flex-wrap gap-2">
          {sla && <Pill tone={sla.tone}>{sla.label}</Pill>}
          <RequestStatusPill status={req.status} />
          <PaymentPill status={req.payment_status} fee={Number(req.fee)} />
        </div>
      </div>

      {returned === 'success' && checking !== 'idle' && (
        <div className={`note ${checking === 'paid' ? 'note-ok' : checking === 'pending' ? 'note-warn' : ''} mb-4`}>
          <i className={`bi ${checking === 'paid' ? 'bi-check-circle' : checking === 'pending' ? 'bi-hourglass-split' : 'bi-arrow-repeat'}`}></i>
          <span className="flex-grow-1">
            {checking === 'checking' && 'Confirming your payment with PayMongo…'}
            {checking === 'paid' && 'Payment received! Your document is now automatically marked Ready for pickup at the Barangay Hall.'}
            {checking === 'pending' && 'We haven’t received the payment confirmation yet. If you completed the payment, it will update in a few minutes — refresh this page.'}
          </span>
          {checking !== 'checking' && <button type="button" className="icon-btn" onClick={dismissReturn} aria-label="Dismiss"><i className="bi bi-x"></i></button>}
        </div>
      )}
      {returned === 'cancelled' && needsPaymentNote(req) && (
        <div className="note mb-4">
          <i className="bi bi-info-circle"></i>
          <span className="flex-grow-1">Payment was not completed. You can try again, or pay in cash at the Barangay Hall.</span>
          <button type="button" className="icon-btn" onClick={dismissReturn} aria-label="Dismiss"><i className="bi bi-x"></i></button>
        </div>
      )}

      {needsPayment && checking !== 'checking' && (
        <div className="note note-warn mb-4 flex-wrap">
          <i className="bi bi-wallet2"></i>
          <span className="flex-grow-1">
            Approved! Pay <strong>{peso(req.fee)}</strong> online via QR Ph / GCash / Maya (instantly marked <strong>Ready for pickup</strong>), or choose walk-in cash payment at the Barangay Hall.
          </span>
          <div className="d-flex flex-wrap gap-2">
            <button type="button" className="btn btn-ink btn-sm" onClick={() => setPaying(true)}>
              <i className="bi bi-qr-code"></i> Pay online (QR Ph)
            </button>
            <button type="button" className="btn btn-line btn-sm" onClick={() => setCashModal(true)}>
              <i className="bi bi-cash-coin"></i> Pay cash at Hall
            </button>
          </div>
        </div>
      )}
      {isCashPending && checking !== 'checking' && (
        <div className="note mb-4 flex-wrap">
          <i className="bi bi-cash-coin"></i>
          <span className="flex-grow-1">
            <strong>Cash payment pending at Barangay Hall.</strong> Bring a valid ID, reference code <strong className="mono">{req.reference_code}</strong>, and <strong>{peso(req.fee)}</strong> ({settings.office_hours_label}). Once you pay at the counter, your document will be <strong>released immediately</strong>.
          </span>
          <div className="d-flex flex-wrap gap-2">
            <button type="button" className="btn btn-line btn-sm" onClick={() => setCashModal(true)}>
              <i className="bi bi-printer"></i> Cash slip
            </button>
            <button type="button" className="btn btn-ink btn-sm" onClick={() => setPaying(true)}>
              <i className="bi bi-qr-code"></i> Pay online instead
            </button>
          </div>
        </div>
      )}
      {req.status === 'ready' && (
        <div className="note note-ok mb-4">
          <i className="bi bi-check-circle"></i>
          <span>Ready for pickup at the Barangay Hall ({settings.office_hours_label}). Bring a valid ID and your reference code <strong className="mono">{req.reference_code}</strong>.</span>
        </div>
      )}
      {(req.status === 'rejected' || req.status === 'cancelled') && (
        <div className="note note-bad mb-4">
          <i className="bi bi-x-circle"></i>
          <span>{requestStatusMeta[req.status].label}{req.staff_note ? ` — ${req.staff_note}` : ''}</span>
        </div>
      )}
      {error && <div className="alert alert-danger">{error}</div>}

      <div className="row g-3">
        <div className="col-lg-8 d-grid gap-3">
          {!['rejected', 'cancelled'].includes(req.status) && (
            <div className="panel">
              <div className="panel-head"><h2>Progress</h2></div>
              <RequestStepper status={req.status} paymentStatus={req.payment_status} />
            </div>
          )}

          <div className="panel">
            <div className="panel-head"><h2>History</h2></div>
            <ul className="timeline">
              {events.map((ev) => (
                <li key={ev.id}>
                  <div className="t-title">{requestStatusMeta[ev.status].label}{ev.note ? ` — ${ev.note}` : ''}</div>
                  <div className="t-meta">{fmtDateTime(ev.created_at)} · {relativeTime(ev.created_at, now)}</div>
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div className="col-lg-4 d-grid gap-3 align-content-start">
          <div className="panel">
            <div className="panel-head"><h2>Details</h2></div>
            <dl className="kv" style={{ gridTemplateColumns: '90px 1fr', fontSize: '0.9rem' }}>
              <dt>Reference</dt><dd className="mono">{req.reference_code}</dd>
              <dt>Filed</dt><dd>{fmtDateTime(req.created_at)}</dd>
              <dt>Fee</dt><dd>{Number(req.fee) === 0 ? 'Free' : peso(req.fee)}</dd>
              {req.released_at && (<><dt>Released</dt><dd>{fmtDateTime(req.released_at)}</dd></>)}
            </dl>
            {req.status === 'pending' && (
              <button type="button" className="btn btn-danger-line btn-sm mt-3" onClick={cancel} disabled={cancelling}>
                Cancel request
              </button>
            )}
          </div>

          {payment && (
            <div className="panel">
              <div className="panel-head"><h2>Payment</h2></div>
              <dl className="kv" style={{ gridTemplateColumns: '90px 1fr', fontSize: '0.9rem' }}>
                <dt>Amount</dt><dd>{peso(payment.amount)}</dd>
                <dt>Method</dt><dd>{methodLabel[payment.method]}</dd>
                <dt>Reference</dt><dd className="mono small">{payment.reference_no}</dd>
                <dt>Paid</dt><dd>{fmtDateTime(payment.created_at)}</dd>
              </dl>
            </div>
          )}
        </div>
      </div>

      <PayModal
        request={paying ? req : null}
        onClose={() => setPaying(false)}
        onPaid={() => {
          load()
          const payerName = fullName(profile) || profile?.email || 'Resident'
          void sendEmailNotification({
            toEmail: profile?.email,
            toName: payerName,
            subject: `[OneSitio] Paid & Ready for Pickup · ${req.reference_code}`,
            title: 'Payment received — Ready for pickup!',
            message: `We received your online payment of ${peso(req.fee)} for ${req.document_types?.name ?? 'your document'}. Your document is now automatically marked Ready for pickup at Barangay Talampas Hall — bring a valid ID and reference code ${req.reference_code}.`,
            referenceCode: req.reference_code,
            status: 'Ready for pickup',
            actionPath: `/app/requests/${req.id}`,
          })
          void sendAdminEmail({
            subject: `[OneSitio] Online Payment Received (Ready) · ${req.reference_code}`,
            title: `Payment received — Ready for pickup (${req.reference_code})`,
            message: `${payerName} paid ${peso(req.fee)} online for ${req.document_types?.name ?? 'document'}. The request has been automatically marked Ready for pickup.`,
            referenceCode: req.reference_code,
            status: 'Paid · Ready for pickup',
            actionPath: `/admin/requests?open=${req.id}`,
          })
        }}
      />
      <Modal
        open={cashModal}
        onClose={() => setCashModal(false)}
        title="Pay in cash at Barangay Hall"
        footer={
          <>
            <button type="button" className="btn btn-line" onClick={() => window.print()}>
              <i className="bi bi-printer"></i> Print slip
            </button>
            {req.payment_status === 'unpaid' ? (
              <button type="button" className="btn btn-ink" onClick={confirmCashOption} disabled={selectingCash}>
                {selectingCash && <span className="spinner-border spinner-border-sm" aria-hidden="true"></span>}
                Confirm cash at Hall
              </button>
            ) : (
              <button type="button" className="btn btn-ink" onClick={() => setCashModal(false)}>Done</button>
            )}
          </>
        }
      >
        <div className="d-flex justify-content-between align-items-baseline mb-3 pb-3 border-bottom">
          <div>
            <div className="fw-semibold">{req.document_types?.name}</div>
            <div className="text-muted small mono">{req.reference_code}</div>
          </div>
          <div className="stat-value" style={{ fontSize: '1.4rem' }}>{peso(req.fee)}</div>
        </div>
        {req.payment_status === 'cash_pending' && (
          <div className="note note-ok py-2 mb-3">
            <i className="bi bi-check-circle"></i>
            <span className="small"><strong>Cash payment pending at Hall.</strong> The Barangay Admin has been notified — pay at the counter to release your document.</span>
          </div>
        )}
        <ol className="small ps-3 mb-3 d-grid gap-2">
          <li>Visit <strong>{settings.barangay_name}</strong> ({settings.hall_address}) during office hours: <strong>{settings.office_hours_label}</strong>.</li>
          <li>Present a <strong>valid ID</strong> and your reference code <strong className="mono">{req.reference_code}</strong> at the counter.</li>
          <li>Pay <strong>{peso(req.fee)}</strong> in cash. The Barangay Admin will record your payment on the ledger and <strong>release your document immediately</strong>.</li>
        </ol>
        <div className="note mb-0">
          <i className="bi bi-info-circle"></i>
          <span className="small">
            Unlike online QR Ph payment (which automatically marks your document <strong>Ready for pickup</strong>), cash payments stay <strong>Cash pending (at Hall)</strong> until paid in person at the counter.
          </span>
        </div>
      </Modal>
    </>
  )
}

function needsPaymentNote(r: DocumentRequest) {
  return r.status === 'approved' && (r.payment_status === 'unpaid' || r.payment_status === 'cash_pending')
}
