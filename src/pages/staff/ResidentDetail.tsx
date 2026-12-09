import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { supabase } from '../../supabaseClient'
import { useAuth } from '../../auth/context'
import { usePageTitle } from '../../usePageTitle'
import { useClock } from '../../lib/clock'
import {
  ageFrom,
  errMsg,
  fmtDate,
  fmtDateTime,
  formatAddress,
  fullName,
  methodLabel,
  peso,
  relativeTime,
  requestSlaInfo,
  requestStatusMeta,
} from '../../lib/format'
import { nameFoundInText } from '../../lib/ocr'
import { sendEmailNotification } from '../../lib/emailjs'
import { signedUrl } from '../../lib/storage'
import { useRealtimeTables } from '../../lib/realtime'
import type { CommunityConcern, DocumentRequest, HouseholdMember, NameChangeRequest, Payment, Profile, RequestEvent, Role } from '../../lib/types'
import Avatar from '../../components/Avatar'
import AiVerificationCard from '../../components/AiVerificationCard'
import { Pagination, usePagination } from '../../components/Pagination'
import { EmptyState, PageLoader, PaymentPill, Pill, RequestStatusPill, VerificationPill } from '../../components/ui'

const ROLES: { value: Role; label: string }[] = [
  { value: 'resident', label: 'Resident' },
  { value: 'secretary', label: 'Barangay Secretary (Admin)' },
  { value: 'captain', label: 'Punong Barangay / Captain (Admin)' },
  { value: 'admin', label: 'Barangay Admin' },
  { value: 'dpwh', label: 'DPWH Verifier' },
]

export default function ResidentDetail() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { profile: viewer } = useAuth()
  const { now } = useClock()

  const [resident, setResident] = useState<Profile | null | undefined>(undefined)
  const [household, setHousehold] = useState<HouseholdMember[]>([])
  const [requests, setRequests] = useState<DocumentRequest[]>([])
  const [payments, setPayments] = useState<Payment[]>([])
  const [requestEvents, setRequestEvents] = useState<RequestEvent[]>([])
  const [concerns, setConcerns] = useState<CommunityConcern[]>([])
  const [nameReqs, setNameReqs] = useState<NameChangeRequest[]>([])
  const [ncNote, setNcNote] = useState('')
  const [ncError, setNcError] = useState('')
  const [logFilter, setLogFilter] = useState<'all' | 'request' | 'payment' | 'concern' | 'account'>('all')
  const [idUrl, setIdUrl] = useState<string | null>(null)
  const [selfieUrl, setSelfieUrl] = useState<string | null>(null)

  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [roleVal, setRoleVal] = useState<Role>('resident')
  const [roleMsg, setRoleMsg] = useState('')

  usePageTitle(resident ? `${fullName(resident) || resident.email} • Resident Record • OneSitio` : 'Resident Record • OneSitio')

  const load = useCallback(async () => {
    if (!id) return
    const [p, h, r, pay, cc, nc] = await Promise.all([
      supabase.from('profiles').select('*').eq('id', id).maybeSingle(),
      supabase.from('household_members').select('*').eq('head_id', id).order('created_at'),
      supabase.from('document_requests').select('*, document_types(name)').eq('requester_id', id).order('created_at', { ascending: false }),
      supabase.from('payments').select('*').eq('payer_id', id).order('created_at', { ascending: false }),
      supabase.from('community_concerns').select('*').eq('reporter_id', id).order('created_at', { ascending: false }),
      supabase.from('name_change_requests').select('*').eq('user_id', id).order('created_at', { ascending: false }),
    ])
    const prof = (p.data as Profile) ?? null
    const reqList = (r.data as DocumentRequest[]) ?? []
    setResident(prof)
    if (prof) {
      setRoleVal(prof.role)
      const [a, b] = await Promise.all([signedUrl(prof.id_image_path), signedUrl(prof.selfie_path)])
      setIdUrl(a)
      setSelfieUrl(b)
    }
    setHousehold((h.data as HouseholdMember[]) ?? [])
    setRequests(reqList)
    setPayments((pay.data as Payment[]) ?? [])
    setConcerns(cc.error ? [] : ((cc.data as CommunityConcern[]) ?? []))
    setNameReqs(nc.error ? [] : ((nc.data as NameChangeRequest[]) ?? []))

    // Load status timeline events for this user's requests (plus any actions this user performed as staff)
    const reqIds = reqList.map((x) => x.id)
    const [evByReq, evByActor] = await Promise.all([
      reqIds.length ? supabase.from('request_events').select('*').in('request_id', reqIds).order('created_at', { ascending: false }).limit(200) : Promise.resolve({ data: [] }),
      supabase.from('request_events').select('*').eq('actor_id', id).order('created_at', { ascending: false }).limit(100),
    ])
    const merged = new Map<number, RequestEvent>()
    for (const ev of [...((evByReq.data as RequestEvent[]) ?? []), ...((evByActor.data as RequestEvent[]) ?? [])]) {
      merged.set(ev.id, ev)
    }
    setRequestEvents(Array.from(merged.values()).sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()))
  }, [id])

  useRealtimeTables(
    ['profiles', 'household_members', 'document_requests', 'request_events', 'payments', 'community_concerns', 'name_change_requests'],
    load,
    { enabled: Boolean(id), debounceMs: 450 },
  )

  const activityLogs = useMemo(() => {
    if (!resident) return []
    const reqById = new Map(requests.map((r) => [r.id, r]))
    const out: {
      id: string
      at: string
      kind: 'request' | 'payment' | 'concern' | 'account'
      tone: 'blue' | 'green' | 'amber' | 'red' | 'gray' | 'violet'
      title: string
      detail: string
      ref: string
      link?: string
    }[] = []

    out.push({
      id: `reg-${resident.id}`,
      at: resident.created_at,
      kind: 'account',
      tone: 'blue',
      title: 'Account registered',
      detail: [resident.email, resident.purok].filter(Boolean).join(' · '),
      ref: resident.resident_code || '—',
    })

    if (resident.verified_at && (resident.verification_status === 'verified' || resident.verification_status === 'rejected')) {
      out.push({
        id: `ver-${resident.id}`,
        at: resident.verified_at,
        kind: 'account',
        tone: resident.verification_status === 'verified' ? 'green' : 'red',
        title: resident.verification_status === 'verified' ? 'Account verified by admin' : 'ID verification returned',
        detail: resident.verification_note || resident.id_type || 'Identity review decision',
        ref: resident.resident_code || '—',
      })
    }

    for (const ev of requestEvents) {
      const r = reqById.get(ev.request_id)
      const st = requestStatusMeta[ev.status]
      const actedAsStaff = !r && ev.actor_id === resident.id
      out.push({
        id: `ev-${ev.id}`,
        at: ev.created_at,
        kind: 'request',
        tone: st.tone,
        title: actedAsStaff ? `Processed request → ${st.label}` : `${r?.reference_code ?? 'Request'} → ${st.label}`,
        detail: [r?.document_types?.name, ev.note].filter(Boolean).join(' · ') || 'Status updated',
        ref: r?.reference_code ?? ev.request_id.slice(0, 8),
        link: `/admin/requests?open=${ev.request_id}`,
      })
    }

    for (const pay of payments) {
      const r = reqById.get(pay.request_id)
      out.push({
        id: `pay-${pay.id}`,
        at: pay.created_at,
        kind: 'payment',
        tone: 'green',
        title: `Paid ${peso(pay.amount)} via ${methodLabel[pay.method]}`,
        detail: r ? `${r.reference_code} · ${r.document_types?.name ?? 'Document'}` : 'Document fee payment',
        ref: pay.reference_no,
        link: `/admin/requests?open=${pay.request_id}`,
      })
    }

    for (const c of concerns) {
      out.push({
        id: `con-${c.id}`,
        at: c.created_at,
        kind: 'concern',
        tone: c.priority === 'urgent' ? 'red' : c.status === 'resolved' ? 'green' : 'amber',
        title: `Concern ${c.ticket_code} (${c.status.replace('_', ' ')})`,
        detail: `${c.title}${c.staff_response ? ` · Response: ${c.staff_response}` : ''}`,
        ref: c.ticket_code,
        link: '/admin/concerns',
      })
    }

    return out.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
  }, [resident, requests, requestEvents, payments, concerns])

  useEffect(() => {
    let cancelled = false
    Promise.resolve().then(() => {
      if (!cancelled) load()
    })
    return () => {
      cancelled = true
    }
  }, [load])

  const filteredActivity = useMemo(
    () => activityLogs.filter((l) => logFilter === 'all' || l.kind === logFilter),
    [activityLogs, logFilter],
  )
  const reqPager = usePagination(requests, 10)
  const payPager = usePagination(payments, 10)
  const actPager = usePagination(filteredActivity, 10)

  if (resident === undefined) return <PageLoader />
  if (resident === null) {
    return <EmptyState icon="bi-person-x" title="Resident not found" action={<Link to="/admin/residents" className="btn btn-line btn-sm">Back to directory</Link>} />
  }

  const canChangeRole = viewer?.role === 'admin' || viewer?.role === 'captain'
  const age = ageFrom(resident.birth_date, now)
  const nameOnId = resident.ocr_text ? nameFoundInText(resident.ocr_text, resident.first_name, resident.last_name) : null
  const totalPaid = payments.reduce((sum, x) => sum + Number(x.amount), 0)
  const releasedCount = requests.filter((r) => r.status === 'released').length

  const decide = async (status: 'verified' | 'rejected') => {
    if (status === 'rejected' && !note.trim()) return setError('Tell the resident why so they can fix it.')
    setBusy(true)
    setError('')
    const { error: e } = await supabase
      .from('profiles')
      .update({ verification_status: status, verification_note: note.trim() || null })
      .eq('id', resident.id)
    setBusy(false)
    if (e) return setError(errMsg(e))
    void sendEmailNotification({
      toEmail: resident.email,
      toName: fullName(resident) || resident.email || 'Resident',
      subject: status === 'verified' ? '[OneSitio] Account Verified!' : '[OneSitio] ID Verification Returned',
      title: status === 'verified' ? 'Your OneSitio account is verified' : 'Your ID needs to be resubmitted',
      message:
        status === 'verified'
          ? 'Good news! The Barangay Secretary has approved your valid ID. You can now request barangay clearances and certificates online.'
          : `The Barangay Secretary returned your ID submission. Reason: ${note.trim()}. Please upload a clearer ID and selfie under Profile & ID.`,
      referenceCode: resident.resident_code,
      status: status === 'verified' ? 'Verified' : 'Returned',
      actionPath: status === 'verified' ? '/app/request' : '/app/profile',
    })
    setNote('')
    load()
  }

  const saveRole = async () => {
    if (!canChangeRole || roleVal === resident.role) return
    if (!window.confirm(`Change ${fullName(resident) || resident.email}'s role to ${roleVal}?`)) return
    setBusy(true)
    setRoleMsg('')
    const { error: e } = await supabase.from('profiles').update({ role: roleVal }).eq('id', resident.id)
    setBusy(false)
    if (e) return setRoleMsg(errMsg(e))
    setRoleMsg('Role updated.')
    load()
  }

  const pendingNameChange = nameReqs.find((x) => x.status === 'pending')

  const reviewNameChange = async (decision: 'approved' | 'rejected') => {
    if (!pendingNameChange) return
    if (decision === 'rejected' && !ncNote.trim()) {
      setNcError('Add an admin note explaining why the name change was declined.')
      return
    }
    setBusy(true)
    setNcError('')
    const { error: e } = await supabase.rpc('review_name_change_request', {
      p_request_id: pendingNameChange.id,
      p_decision: decision,
      p_admin_note: ncNote.trim() || null,
    })
    setBusy(false)
    if (e) return setNcError(errMsg(e))
    if (resident.email) {
      const newFull = [pendingNameChange.new_first_name, pendingNameChange.new_middle_name, pendingNameChange.new_last_name, pendingNameChange.new_suffix].filter(Boolean).join(' ')
      void sendEmailNotification({
        toEmail: resident.email,
        toName: newFull || resident.email,
        subject: decision === 'approved' ? '[OneSitio] Name Change Approved' : '[OneSitio] Name Change Declined',
        title: decision === 'approved' ? 'Your profile name has been updated' : 'Name change request declined',
        message:
          decision === 'approved'
            ? `The Barangay Admin approved your name correction. Your profile name is now "${newFull}".`
            : `The Barangay Admin declined your name change request. Reason: ${ncNote.trim()}.`,
        referenceCode: resident.resident_code,
        status: decision === 'approved' ? 'Approved' : 'Declined',
        actionPath: '/app/profile',
      })
    }
    setNcNote('')
    load()
  }

  return (
    <>
      <Link to="/admin/residents" className="small text-muted d-inline-flex align-items-center gap-1 mb-3 no-print">
        <i className="bi bi-arrow-left"></i> Residents &amp; verification directory
      </Link>

      <div className="page-head">
        <div className="d-flex align-items-center gap-3">
          <Avatar url={resident.avatar_url} name={fullName(resident) || resident.email || '?'} size={58} />
          <div>
            <div className="d-flex flex-wrap align-items-center gap-2">
              <h1 className="mb-0">{fullName(resident) || resident.email || 'Resident'}</h1>
              <VerificationPill status={resident.verification_status} />
              {resident.role !== 'resident' && <Pill tone="violet">{resident.role.toUpperCase()}</Pill>}
            </div>
            <p className="page-sub mb-0">
              <span className="mono">{resident.resident_code}</span> · {resident.purok || resident.street_address ? formatAddress(resident) : 'No address yet'}
            </p>
          </div>
        </div>
        <div className="d-flex flex-wrap gap-2 no-print">
          <Link to={`/admin/logs?tab=logs&user=${resident.id}`} className="btn btn-ink btn-sm">
            <i className="bi bi-journal-text"></i> Open in Admin Logs
          </Link>
          <button type="button" className="btn btn-line btn-sm" onClick={() => window.print()}>
            <i className="bi bi-printer"></i> Print record
          </button>
        </div>
      </div>

      {pendingNameChange && (
        <div className="panel mb-4 no-print" style={{ borderColor: '#f59e0b' }}>
          <div className="panel-head">
            <div>
              <h2 className="mb-0"><i className="bi bi-pencil-square me-1 text-warning"></i>Pending name change request</h2>
              <div className="small text-muted">Compare against the uploaded valid ID on the right before approving.</div>
            </div>
            <Pill tone="amber">Pending</Pill>
          </div>
          <div className="mb-2">
            <span className="text-muted">
              {[pendingNameChange.old_first_name, pendingNameChange.old_middle_name, pendingNameChange.old_last_name, pendingNameChange.old_suffix].filter(Boolean).join(' ')}
            </span>{' '}
            &rarr;{' '}
            <strong>
              {[pendingNameChange.new_first_name, pendingNameChange.new_middle_name, pendingNameChange.new_last_name, pendingNameChange.new_suffix].filter(Boolean).join(' ')}
            </strong>
          </div>
          <div className="small text-muted mb-3">
            Reason: {pendingNameChange.reason} · Filed {fmtDateTime(pendingNameChange.created_at)}
          </div>
          <div className="d-flex flex-wrap gap-2 align-items-center">
            <input
              className="form-control form-control-sm flex-grow-1"
              style={{ minWidth: 220 }}
              placeholder="Admin note (required when declining)…"
              value={ncNote}
              onChange={(e) => setNcNote(e.target.value)}
            />
            <button type="button" className="btn btn-danger-line btn-sm" disabled={busy} onClick={() => reviewNameChange('rejected')}>
              Decline
            </button>
            <button type="button" className="btn btn-ink btn-sm" disabled={busy} onClick={() => reviewNameChange('approved')}>
              <i className="bi bi-check-lg"></i> Approve name change
            </button>
          </div>
          {ncError && <div className="field-error mt-2">{ncError}</div>}
        </div>
      )}

      {/* Quick stats */}
      <div className="row g-3 mb-4">
        <div className="col-6 col-md-3">
          <div className="panel stat">
            <span className="stat-label">Document requests</span>
            <span className="stat-value">{requests.length}</span>
            <span className="stat-sub">{releasedCount} released</span>
          </div>
        </div>
        <div className="col-6 col-md-3">
          <div className="panel stat">
            <span className="stat-label">Total fees paid</span>
            <span className="stat-value">{peso(totalPaid)}</span>
            <span className="stat-sub">{payments.length} payment{payments.length === 1 ? '' : 's'}</span>
          </div>
        </div>
        <div className="col-6 col-md-3">
          <div className="panel stat">
            <span className="stat-label">Household</span>
            <span className="stat-value">{resident.is_household_head ? household.length : '—'}</span>
            <span className="stat-sub">{resident.is_household_head ? 'Dependents listed' : 'Individual member'}</span>
          </div>
        </div>
        <div className="col-6 col-md-3">
          <div className="panel stat">
            <span className="stat-label">Registered</span>
            <span className="stat-value" style={{ fontSize: '1.15rem' }}>{fmtDate(resident.created_at)}</span>
            <span className="stat-sub">{relativeTime(resident.created_at, now)}</span>
          </div>
        </div>
      </div>

      <div className="row g-4">
        {/* Left column: Profile + Requests + Payments + Household */}
        <div className="col-lg-7 d-flex flex-column gap-4">
          <div className="panel">
            <div className="panel-head"><h2>Personal &amp; contact record</h2></div>
            <dl className="kv" style={{ gridTemplateColumns: '140px 1fr', fontSize: '0.92rem' }}>
              <dt>Full name</dt><dd>{fullName(resident) || '—'}</dd>
              <dt>Resident ID</dt><dd className="mono">{resident.resident_code || '—'}</dd>
              <dt>Birth date</dt><dd>{fmtDate(resident.birth_date)}{age !== null ? ` (${age} years old)` : ''}</dd>
              <dt>Gender</dt><dd>{resident.gender || '—'}</dd>
              <dt>Civil status</dt><dd>{resident.civil_status || '—'}</dd>
              <dt>Address</dt><dd>{resident.purok || resident.street_address ? formatAddress(resident) : '—'}</dd>
              <dt>Mobile</dt><dd>{resident.mobile || '—'}</dd>
              <dt>Email</dt><dd>{resident.email || '—'}</dd>
              <dt>ID type</dt><dd>{resident.id_type || '—'}</dd>
              <dt>ID number</dt><dd className="mono">{resident.id_number || '—'}</dd>
              <dt>Household role</dt><dd>{resident.is_household_head ? 'Head of household' : 'Member'}</dd>
              {resident.verified_at && (<><dt>Last decided</dt><dd>{fmtDateTime(resident.verified_at)}</dd></>)}
              {resident.verification_note && (<><dt>Verification note</dt><dd>{resident.verification_note}</dd></>)}
            </dl>

            {canChangeRole && resident.id !== viewer?.id && (
              <div className="mt-3 pt-3 border-top no-print">
                <label className="form-label">Account role (Admin / Captain only)</label>
                <div className="d-flex flex-wrap gap-2">
                  <select className="form-select" style={{ maxWidth: 260 }} value={roleVal} onChange={(e) => setRoleVal(e.target.value as Role)}>
                    {ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                  </select>
                  <button type="button" className="btn btn-line" disabled={busy || roleVal === resident.role} onClick={saveRole}>
                    Update role
                  </button>
                  {roleMsg && <span className="small align-self-center text-muted">{roleMsg}</span>}
                </div>
              </div>
            )}
          </div>

          <div className="panel">
            <div className="panel-head">
              <h2>Document requests ({requests.length})</h2>
            </div>
            {requests.length === 0 ? (
              <EmptyState icon="bi-file-earmark" title="No document requests yet" />
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead><tr><th>Reference</th><th>Document</th><th>Filed</th><th>Fee</th><th className="text-end">Status</th></tr></thead>
                  <tbody>
                    {reqPager.slice.map((r) => {
                      const sla = requestSlaInfo(r, now)
                      return (
                        <tr key={r.id} className="clickable" onClick={() => navigate(`/admin/requests?open=${r.id}`)}>
                          <td className="mono">{r.reference_code}</td>
                          <td>
                            <div className="fw-medium">{r.document_types?.name}</div>
                            <div className="small text-muted">{r.purpose}{r.household_member_id ? ` · for ${r.beneficiary_name}` : ''}</div>
                          </td>
                          <td className="small text-muted">{fmtDate(r.created_at)}</td>
                          <td className="small">
                            {Number(r.fee) === 0 ? 'Free' : peso(r.fee)} <PaymentPill status={r.payment_status} fee={Number(r.fee)} />
                          </td>
                          <td className="text-end">
                            <div className="d-inline-flex flex-wrap justify-content-end gap-1">
                              {sla?.overdue && <Pill tone={sla.tone}>{sla.label}</Pill>}
                              <RequestStatusPill status={r.status} />
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
                <Pagination page={reqPager.page} totalPages={reqPager.totalPages} total={reqPager.total} onChange={reqPager.setPage} />
              </div>
            )}
          </div>

          <div className="panel">
            <div className="panel-head">
              <h2>Payments &amp; receipts ({payments.length})</h2>
              <span className="small fw-semibold">{peso(totalPaid)}</span>
            </div>
            {payments.length === 0 ? (
              <p className="small text-muted mb-0">No payments recorded for this resident.</p>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead><tr><th>Date</th><th>Method</th><th>Reference no.</th><th className="text-end">Amount</th></tr></thead>
                  <tbody>
                    {payPager.slice.map((pay) => (
                      <tr key={pay.id} className="clickable" onClick={() => navigate(`/admin/requests?open=${pay.request_id}`)}>
                        <td className="small text-muted">{fmtDateTime(pay.created_at)}</td>
                        <td className="small">{methodLabel[pay.method]}</td>
                        <td className="mono small">{pay.reference_no}</td>
                        <td className="text-end mono fw-medium">{peso(pay.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <Pagination page={payPager.page} totalPages={payPager.totalPages} total={payPager.total} onChange={payPager.setPage} />
              </div>
            )}
          </div>

          {resident.is_household_head && (
            <div className="panel">
              <div className="panel-head"><h2>Household members ({household.length})</h2></div>
              {household.length === 0 ? (
                <p className="small text-muted mb-0">No dependents added yet.</p>
              ) : (
                <div className="table-wrap">
                  <table className="data-table">
                    <thead><tr><th>Name</th><th>Relationship</th><th>Gender</th><th>Birth date</th></tr></thead>
                    <tbody>
                      {household.map((m) => (
                        <tr key={m.id}>
                          <td className="fw-medium">{m.full_name}</td>
                          <td className="small">{m.relationship}</td>
                          <td className="small text-muted">{m.gender || '—'}</td>
                          <td className="small text-muted">{m.birth_date ? `${fmtDate(m.birth_date)} (${ageFrom(m.birth_date, now)})` : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Complete activity & audit log timeline for this user */}
          <div className="panel">
            <div className="panel-head flex-wrap gap-2">
              <h2>Activity &amp; audit logs ({activityLogs.length})</h2>
              <div className="seg no-print">
                {([
                  ['all', 'All'],
                  ['request', 'Requests'],
                  ['payment', 'Payments'],
                  ['concern', 'Concerns'],
                  ['account', 'Account'],
                ] as const).map(([k, label]) => (
                  <button key={k} type="button" className={logFilter === k ? 'active' : ''} onClick={() => setLogFilter(k)}>
                    {label}
                  </button>
                ))}
              </div>
            </div>
            {filteredActivity.length === 0 ? (
              <EmptyState icon="bi-journal-text" title="No activity logs in this category" />
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead><tr><th>Date &amp; time</th><th>Type</th><th>Activity</th><th>Ref</th></tr></thead>
                  <tbody>
                    {actPager.slice.map((l) => (
                      <tr key={l.id} className={l.link ? 'clickable' : ''} onClick={() => l.link && navigate(l.link)}>
                        <td className="small text-muted" style={{ whiteSpace: 'nowrap' }}>
                          <div>{fmtDateTime(l.at)}</div>
                          <div>{relativeTime(l.at, now)}</div>
                        </td>
                        <td><Pill tone={l.tone}>{l.kind}</Pill></td>
                        <td>
                          <div className="fw-medium small">{l.title}</div>
                          {l.detail && <div className="small text-muted">{l.detail}</div>}
                        </td>
                        <td className="small mono">{l.ref}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <Pagination page={actPager.page} totalPages={actPager.totalPages} total={actPager.total} onChange={actPager.setPage} />
              </div>
            )}
            <p className="small text-muted mb-0 mt-2">
              <i className="bi bi-shield-lock me-1"></i>
              Anonymous citizen project reports are excluded here to protect whistleblower privacy.
            </p>
          </div>
        </div>

        {/* Right column: ID + Selfie + AI Check + Verification Action */}
        <div className="col-lg-5 d-flex flex-column gap-4">
          <div className="panel">
            <div className="panel-head">
              <h2>Identity files &amp; AI check</h2>
              <VerificationPill status={resident.verification_status} />
            </div>

            <div className="d-grid gap-3">
              <div>
                <div className="form-label">Valid ID</div>
                <div className="media-frame">
                  {idUrl ? <a href={idUrl} target="_blank" rel="noreferrer"><img src={idUrl} alt="Resident ID" /></a> : <span className="small text-muted">No ID uploaded</span>}
                </div>
              </div>
              <div>
                <div className="form-label">Selfie</div>
                <div className="media-frame">
                  {selfieUrl ? <a href={selfieUrl} target="_blank" rel="noreferrer"><img src={selfieUrl} alt="Resident selfie" /></a> : <span className="small text-muted">No selfie uploaded</span>}
                </div>
              </div>

              <AiVerificationCard resident={resident} onChecked={() => load()} />

              {resident.ocr_text && (
                <div>
                  <div className="form-label d-flex justify-content-between">
                    <span>OCR text from ID</span>
                    {nameOnId !== null && (
                      <span className="small" style={{ color: nameOnId ? 'var(--ok)' : 'var(--warn)' }}>
                        {nameOnId ? 'Name found on ID' : 'Name not matched — check manually'}
                      </span>
                    )}
                  </div>
                  <div className="ocr-box">{resident.ocr_text}</div>
                </div>
              )}

              {(resident.verification_status === 'pending' || resident.verification_status === 'rejected') && (
                <div className="pt-3 border-top no-print">
                  <label className="form-label">Admin note <span className="text-muted">(required when returning)</span></label>
                  <textarea
                    className="form-control mb-2"
                    rows={2}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="e.g. ID photo is blurry or appears edited, please retake"
                  />
                  {error && <div className="field-error mb-2">{error}</div>}
                  <div className="d-flex flex-wrap gap-2">
                    <button type="button" className="btn btn-ink flex-grow-1" onClick={() => decide('verified')} disabled={busy}>
                      <i className="bi bi-check-lg"></i> Verify resident
                    </button>
                    <button type="button" className="btn btn-danger-line" onClick={() => decide('rejected')} disabled={busy}>
                      Return ID
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </>
  )
}
