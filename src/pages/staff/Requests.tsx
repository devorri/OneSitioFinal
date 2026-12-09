import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { supabase } from '../../supabaseClient'
import { usePageTitle } from '../../usePageTitle'
import { useClock } from '../../lib/clock'
import { errMsg, fmtDate, fmtDateTime, formatAddress, methodLabel, peso, relativeTime, requestSlaInfo, requestStatusMeta } from '../../lib/format'
import { sendEmailNotification } from '../../lib/emailjs'
import { useRealtimeTables } from '../../lib/realtime'
import type { DocumentRequest, Payment, RequestEvent, RequestStatus } from '../../lib/types'
import { EmptyState, Modal, PageLoader, PaymentPill, Pill, RequestStatusPill } from '../../components/ui'
import { Pagination, usePagination } from '../../components/Pagination'
import RequestStepper from '../../components/RequestStepper'

const FILTERS = {
  open: { label: 'To process', match: (r: DocumentRequest) => ['pending', 'under_review'].includes(r.status) },
  approved: { label: 'Approved', match: (r: DocumentRequest) => r.status === 'approved' },
  ready: { label: 'Ready', match: (r: DocumentRequest) => r.status === 'ready' },
  closed: { label: 'Closed', match: (r: DocumentRequest) => ['released', 'rejected', 'cancelled'].includes(r.status) },
  all: { label: 'All', match: () => true },
} as const
type FilterKey = keyof typeof FILTERS

const SELECT = '*, document_types(name), profiles(first_name,last_name,resident_code,email,mobile,purok,street_address)'

export default function Requests() {
  usePageTitle('Document requests • OneSitio')
  const { now } = useClock()
  const [params, setParams] = useSearchParams()
  const [rows, setRows] = useState<DocumentRequest[] | null>(null)
  const [q, setQ] = useState(params.get('q') ?? '')
  const [reload, setReload] = useState(0)

  const filterParam = params.get('filter')
  const filter: FilterKey = filterParam && filterParam in FILTERS ? (filterParam as FilterKey) : 'open'
  const openId = params.get('open')

  useEffect(() => {
    let cancelled = false
    supabase
      .from('document_requests')
      .select(SELECT)
      .order('created_at', { ascending: false })
      .then(({ data }) => {
        if (!cancelled) setRows((data as DocumentRequest[]) ?? [])
      })
    return () => {
      cancelled = true
    }
  }, [reload])

  useRealtimeTables(['document_requests', 'payments', 'request_events'], () => setReload((n) => n + 1))

  const shown = useMemo(() => {
    const term = q.trim().toLowerCase()
    return (rows ?? []).filter(
      (r) =>
        FILTERS[filter].match(r) &&
        (!term ||
          `${r.reference_code} ${r.beneficiary_name} ${r.profiles?.first_name} ${r.profiles?.last_name} ${r.document_types?.name}`
            .toLowerCase()
            .includes(term)),
    )
  }, [rows, filter, q])

  const setParam = (k: string, v: string | null) => {
    const next = new URLSearchParams(params)
    if (v === null) next.delete(k)
    else next.set(k, v)
    setParams(next, { replace: true })
  }

  const pager = usePagination(shown, 10)

  if (rows === null) return <PageLoader />

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Document requests</h1>
          <p className="page-sub">Review, approve, record payments, and release documents.</p>
        </div>
      </div>

      <div className="panel">
        <div className="panel-head flex-wrap">
          <div className="seg">
            {(Object.keys(FILTERS) as FilterKey[]).map((k) => (
              <button key={k} type="button" className={filter === k ? 'active' : ''} onClick={() => setParam('filter', k)}>
                {FILTERS[k].label} {k !== 'all' && <span className="text-muted">({rows.filter(FILTERS[k].match).length})</span>}
              </button>
            ))}
          </div>
          <input className="form-control" style={{ maxWidth: 260 }} placeholder="Search reference or name" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>

        {shown.length === 0 ? (
          <EmptyState icon="bi-inboxes" title="Nothing here" text="No requests match this filter." />
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Reference</th><th>Document</th><th>Resident / for</th><th>Filed</th><th>Payment</th><th className="text-end">Status</th></tr></thead>
              <tbody>
                {pager.slice.map((r) => {
                  const sla = requestSlaInfo(r, now)
                  return (
                    <tr key={r.id} className="clickable" onClick={() => setParam('open', r.id)}>
                      <td className="mono">{r.reference_code}</td>
                      <td className="fw-medium">{r.document_types?.name}</td>
                      <td className="small">
                        {r.profiles ? `${r.profiles.first_name} ${r.profiles.last_name}` : '—'}
                        {r.household_member_id && <div className="text-muted">for {r.beneficiary_name}</div>}
                      </td>
                      <td className="small text-muted">
                        <div>{fmtDate(r.created_at)}</div>
                        <div>{relativeTime(r.created_at, now)}</div>
                      </td>
                      <td className="small">{Number(r.fee) === 0 ? 'Free' : peso(r.fee)} <PaymentPill status={r.payment_status} fee={Number(r.fee)} /></td>
                      <td className="text-end">
                        <div className="d-inline-flex flex-wrap justify-content-end gap-1">
                          {sla && <Pill tone={sla.tone}>{sla.label}</Pill>}
                          <RequestStatusPill status={r.status} />
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            <Pagination page={pager.page} totalPages={pager.totalPages} total={pager.total} onChange={pager.setPage} />
          </div>
        )}
      </div>

      {openId && (
        <RequestModal
          key={openId}
          id={openId}
          onClose={() => setParam('open', null)}
          onChanged={() => setReload((n) => n + 1)}
        />
      )}
    </>
  )
}

function RequestModal({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const { now } = useClock()
  const [req, setReq] = useState<DocumentRequest | null | undefined>(undefined)
  const [events, setEvents] = useState<RequestEvent[]>([])
  const [payment, setPayment] = useState<Payment | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    const [r, e, p] = await Promise.all([
      supabase.from('document_requests').select(SELECT).eq('id', id).maybeSingle(),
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

  const move = async (status: RequestStatus) => {
    if (status === 'rejected' && !note.trim()) return setError('Add a reason so the resident knows what to fix.')
    setBusy(true)
    setError('')
    const { error: e } = await supabase.from('document_requests').update({ status, staff_note: note.trim() || null }).eq('id', id)
    setBusy(false)
    if (e) return setError(errMsg(e))
    if (req?.profiles?.email) {
      const docName = req.document_types?.name ?? 'Barangay document'
      const recipientName = `${req.profiles.first_name} ${req.profiles.last_name}`.trim() || req.profiles.email
      const noteSuffix = note.trim() ? ` Admin note: ${note.trim()}` : ''
      const copy: Partial<Record<RequestStatus, { subject: string; title: string; message: string }>> = {
        under_review: {
          subject: `[OneSitio] ${req.reference_code} is Under Review`,
          title: `${docName} is now under review`,
          message: `Barangay admin started reviewing your ${docName} request for ${req.beneficiary_name}.${noteSuffix}`,
        },
        approved: {
          subject: `[OneSitio] ${req.reference_code} Approved${req.payment_status === 'unpaid' && Number(req.fee) > 0 ? ' — Payment Needed' : ''}`,
          title: `${docName} approved`,
          message:
            req.payment_status === 'unpaid' && Number(req.fee) > 0
              ? `Your ${docName} request has been approved! Please pay ${peso(req.fee)} online via QR Ph / e-wallet in OneSitio or in cash at the Barangay Hall.${noteSuffix}`
              : `Your ${docName} request has been approved and is now being prepared.${noteSuffix}`,
        },
        ready: {
          subject: `[OneSitio] ${req.reference_code} is Ready for Pickup!`,
          title: `${docName} is ready for pickup`,
          message: `Your ${docName} is ready! Please claim it at Barangay Talampas Hall (Mon–Fri, 8:00 AM – 5:00 PM) and bring a valid ID along with reference code ${req.reference_code}.${noteSuffix}`,
        },
        released: {
          subject: `[OneSitio] ${req.reference_code} Released`,
          title: `${docName} has been released`,
          message: `Your ${docName} request (${req.reference_code}) has been marked as released. Thank you for using OneSitio!${noteSuffix}`,
        },
        rejected: {
          subject: `[OneSitio] ${req.reference_code} Rejected`,
          title: `${docName} request could not be approved`,
          message: `Your ${docName} request was rejected.${noteSuffix || ' Please check your request details in OneSitio.'}`,
        },
      }
      const c = copy[status]
      if (c) {
        void sendEmailNotification({
          toEmail: req.profiles.email,
          toName: recipientName,
          subject: c.subject,
          title: c.title,
          message: c.message,
          referenceCode: req.reference_code,
          status: requestStatusMeta[status].label,
          actionPath: `/app/requests/${req.id}`,
        })
      }
    }
    setNote('')
    await load()
    onChanged()
  }

  const cash = async () => {
    if (!window.confirm('Record cash payment received at the Barangay Hall and mark this document Released immediately?')) return
    setBusy(true)
    setError('')
    const { data: receiptRef, error: e } = await supabase.rpc('record_cash_payment', { p_request_id: id })
    setBusy(false)
    if (e) return setError(errMsg(e))
    if (req?.profiles?.email) {
      const docName = req.document_types?.name ?? 'Barangay document'
      const recipientName = `${req.profiles.first_name} ${req.profiles.last_name}`.trim() || req.profiles.email
      void sendEmailNotification({
        toEmail: req.profiles.email,
        toName: recipientName,
        subject: `[OneSitio] Cash Paid & Released · ${req.reference_code}`,
        title: 'Cash payment recorded & document released',
        message: `We recorded your cash payment of ${peso(req.fee)} at Barangay Talampas Hall and marked your ${docName} as Released. Receipt reference: ${String(receiptRef ?? req.reference_code)}.`,
        referenceCode: String(receiptRef ?? req.reference_code),
        status: 'Paid (Cash) · Released',
        actionPath: `/app/requests/${req.id}`,
      })
    }
    await load()
    onChanged()
  }

  const paid = req && (req.payment_status === 'paid' || req.payment_status === 'waived')

  const actions = req ? (
    <>
      {['pending', 'under_review', 'approved'].includes(req.status) && (
        <button type="button" className="btn btn-danger-line" onClick={() => move('rejected')} disabled={busy}>Reject</button>
      )}
      {req.status === 'pending' && <button type="button" className="btn btn-ink" onClick={() => move('under_review')} disabled={busy}>Start review</button>}
      {req.status === 'under_review' && <button type="button" className="btn btn-ink" onClick={() => move('approved')} disabled={busy}>Approve</button>}
      {req.status === 'approved' && !paid && (
        <button type="button" className={req.payment_status === 'cash_pending' ? 'btn btn-ink' : 'btn btn-line'} onClick={cash} disabled={busy}>
          <i className="bi bi-cash-coin"></i> Record cash &amp; release
        </button>
      )}
      {req.status === 'approved' && <button type="button" className="btn btn-ink" onClick={() => move('ready')} disabled={busy || !paid} title={paid ? '' : 'Waiting for payment'}>Mark ready for pickup</button>}
      {req.status === 'ready' && <button type="button" className="btn btn-ink" onClick={() => move('released')} disabled={busy}>Mark released</button>}
    </>
  ) : undefined

  const closed = req && ['released', 'rejected', 'cancelled'].includes(req.status)

  return (
    <Modal open wide onClose={onClose} title={req ? `${req.reference_code} · ${req.document_types?.name ?? ''}` : 'Request'} footer={closed ? undefined : actions}>
      {req === undefined && <PageLoader />}
      {req === null && <EmptyState title="Request not found" />}
      {req && (
        <div className="row g-4">
          <div className="col-md-6 d-grid gap-3 align-content-start">
            <div className="d-flex gap-2">
              <RequestStatusPill status={req.status} />
              <PaymentPill status={req.payment_status} fee={Number(req.fee)} />
            </div>
            {!['rejected', 'cancelled'].includes(req.status) && <RequestStepper status={req.status} paymentStatus={req.payment_status} />}
            <dl className="kv" style={{ gridTemplateColumns: '110px 1fr', fontSize: '0.9rem' }}>
              <dt>Resident</dt><dd>{req.profiles ? `${req.profiles.first_name} ${req.profiles.last_name}` : '—'} <span className="mono small text-muted">{req.profiles?.resident_code}</span></dd>
              <dt>For</dt><dd>{req.beneficiary_name}{req.household_member_id && <span className="text-muted"> (household member)</span>}</dd>
              <dt>Purpose</dt><dd>{req.purpose}</dd>
              <dt>Contact</dt><dd>{req.profiles?.mobile || '—'} · {req.profiles?.email}</dd>
              <dt>Address</dt><dd>{req.profiles?.purok || req.profiles?.street_address ? formatAddress(req.profiles) : '—'}</dd>
              <dt>Fee</dt><dd>{Number(req.fee) === 0 ? 'Free' : peso(req.fee)}</dd>
              {payment && (<><dt>Paid via</dt><dd>{methodLabel[payment.method]} · <span className="mono small">{payment.reference_no}</span></dd></>)}
              <dt>Filed</dt><dd>{fmtDateTime(req.created_at)}</dd>
            </dl>
            {!closed && (
              <div>
                <label className="form-label">Note <span className="text-muted">(shown to the resident; required when rejecting)</span></label>
                <textarea className="form-control" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
              </div>
            )}
            {req.status === 'approved' && !paid && (
              <div className={`note ${req.payment_status === 'cash_pending' ? '' : 'note-warn'} py-2`}>
                <i className={`bi ${req.payment_status === 'cash_pending' ? 'bi-cash-coin' : 'bi-wallet2'}`}></i>
                <span>
                  {req.payment_status === 'cash_pending'
                    ? 'Resident selected walk-in cash payment at the Barangay Hall. Click “Record cash & release” when they pay at the counter to release immediately.'
                    : 'Waiting for the resident to pay online, or click “Record cash & release” when they pay in person at the hall.'}
                </span>
              </div>
            )}
            {error && <div className="alert alert-danger mb-0">{error}</div>}
          </div>
          <div className="col-md-6">
            <div className="form-label">History</div>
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
      )}
    </Modal>
  )
}
