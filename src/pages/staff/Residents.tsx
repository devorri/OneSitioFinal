import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { supabase } from '../../supabaseClient'
import { usePageTitle } from '../../usePageTitle'
import { useClock } from '../../lib/clock'
import { PUROKS, ageFrom, errMsg, fmtDate, fmtDateTime, formatAddress, fullName, normalizePurok } from '../../lib/format'
import { sendEmailNotification } from '../../lib/emailjs'
import { nameFoundInText } from '../../lib/ocr'
import { signedUrl } from '../../lib/storage'
import type { HouseholdMember, Profile, Verification } from '../../lib/types'
import { EmptyState, Modal, PageLoader, Pill, VerificationPill } from '../../components/ui'
import Avatar from '../../components/Avatar'
import AiVerificationCard from '../../components/AiVerificationCard'

const FILTERS: { key: Verification | 'all'; label: string }[] = [
  { key: 'pending', label: 'To review' },
  { key: 'verified', label: 'Verified' },
  { key: 'rejected', label: 'Returned' },
  { key: 'unverified', label: 'Not submitted' },
  { key: 'all', label: 'All' },
]

export default function Residents() {
  usePageTitle('Residents & verification • OneSitio')
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const [rows, setRows] = useState<Profile[] | null>(null)
  const [membersByHead, setMembersByHead] = useState<Map<string, HouseholdMember[]>>(new Map())
  const [filter, setFilter] = useState<Verification | 'all'>(() => (params.get('q') ? 'all' : 'pending'))
  const [purokFilter, setPurokFilter] = useState<string>('all')
  const [includeStaff, setIncludeStaff] = useState(false)
  const [q, setQ] = useState(params.get('q') ?? '')
  const [open, setOpen] = useState<Profile | null>(null)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    let cancelled = false
    Promise.all([
      supabase.from('profiles').select('*').order('updated_at', { ascending: false }),
      supabase.from('household_members').select('*'),
    ]).then(([p, m]) => {
      if (cancelled) return
      setRows((p.data as Profile[]) ?? [])
      const map = new Map<string, HouseholdMember[]>()
      for (const hm of (m.data as HouseholdMember[]) ?? []) {
        const list = map.get(hm.head_id) ?? []
        list.push(hm)
        map.set(hm.head_id, list)
      }
      setMembersByHead(map)
    })
    return () => {
      cancelled = true
    }
  }, [reload])

  const scopedRows = useMemo(
    () => (rows ?? []).filter((p) => includeStaff || p.role === 'resident'),
    [rows, includeStaff],
  )

  const shown = useMemo(() => {
    const term = q.trim().toLowerCase()
    return scopedRows.filter((p) => {
      if (filter !== 'all' && p.verification_status !== filter) return false
      if (purokFilter !== 'all' && normalizePurok(p.purok) !== purokFilter) return false
      if (!term) return true
      const members = membersByHead.get(p.id) ?? []
      const hay = [
        fullName(p),
        p.email,
        p.resident_code,
        p.mobile,
        p.id_number,
        p.purok,
        p.street_address,
        formatAddress(p),
        ...members.map((m) => m.full_name),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      return hay.includes(term)
    })
  }, [scopedRows, filter, purokFilter, q, membersByHead])

  if (rows === null) return <PageLoader />

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Residents &amp; verification</h1>
          <p className="page-sub">Search any resident or household member, inspect full records, run AI authenticity checks, and verify IDs.</p>
        </div>
        <label className="form-check form-switch mb-0 small d-flex align-items-center gap-2">
          <input className="form-check-input mt-0" type="checkbox" checked={includeStaff} onChange={(e) => setIncludeStaff(e.target.checked)} />
          <span>Include staff / DPWH accounts</span>
        </label>
      </div>

      <div className="panel">
        <div className="panel-head flex-wrap gap-2">
          <div className="seg">
            {FILTERS.map((f) => (
              <button key={f.key} type="button" className={filter === f.key ? 'active' : ''} onClick={() => setFilter(f.key)}>
                {f.label}{' '}
                {f.key !== 'all' && <span className="text-muted">({scopedRows.filter((r) => r.verification_status === f.key).length})</span>}
              </button>
            ))}
          </div>
          <div className="d-flex flex-wrap gap-2">
            <select className="form-select form-select-sm" style={{ width: 'auto' }} value={purokFilter} onChange={(e) => setPurokFilter(e.target.value)} aria-label="Filter by purok">
              <option value="all">All Puroks</option>
              {PUROKS.map((prk) => <option key={prk} value={prk}>{prk}</option>)}
            </select>
            <input
              className="form-control form-control-sm"
              style={{ minWidth: 250 }}
              placeholder="Search name, ID no., mobile, purok, household…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
        </div>

        {shown.length === 0 ? (
          <EmptyState icon="bi-person-check" title="Nothing to show" text={filter === 'pending' && !q ? 'No IDs waiting for review.' : 'Try changing your search or filters.'} />
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Resident</th><th>Address</th><th>ID &amp; AI check</th><th>Updated</th><th className="text-end">Status</th><th></th></tr></thead>
              <tbody>
                {shown.map((p) => {
                  const ai = p.ai_verification
                  const members = membersByHead.get(p.id) ?? []
                  return (
                    <tr key={p.id} className="clickable" onClick={() => setOpen(p)}>
                      <td>
                        <div className="d-flex align-items-center gap-2">
                          <Avatar url={p.avatar_url} name={fullName(p) || p.email || '?'} size={34} />
                          <div>
                            <div className="fw-medium d-flex align-items-center gap-1 flex-wrap">
                              <span>{fullName(p) || '—'}</span>
                              {p.role !== 'resident' && <Pill tone="violet">{p.role}</Pill>}
                            </div>
                            <div className="small text-muted">
                              {p.email} · <span className="mono">{p.resident_code}</span>
                              {members.length > 0 && <span> · {members.length} dependent{members.length > 1 ? 's' : ''}</span>}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="small">
                        <div>{normalizePurok(p.purok) || '—'}</div>
                        {p.street_address && <div className="text-muted">#{p.street_address}</div>}
                      </td>
                      <td className="small">
                        <div>{p.id_type || '—'}</div>
                        {ai && (
                          <div className="mt-1">
                            <Pill tone={ai.risk_level === 'low' ? 'green' : ai.risk_level === 'high' ? 'red' : 'amber'}>
                              AI: {ai.risk_level === 'low' ? 'Likely authentic' : ai.risk_level === 'high' ? 'Suspicious' : 'Check closely'}
                            </Pill>
                          </div>
                        )}
                      </td>
                      <td className="small text-muted">{fmtDate(p.updated_at)}</td>
                      <td className="text-end"><VerificationPill status={p.verification_status} /></td>
                      <td className="text-end" onClick={(e) => e.stopPropagation()}>
                        <button type="button" className="btn btn-line btn-sm" onClick={() => navigate(`/staff/residents/${p.id}`)}>
                          Record
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {open && (
        <ResidentModal
          key={open.id}
          resident={open}
          onClose={() => setOpen(null)}
          onDone={() => {
            setOpen(null)
            setReload((n) => n + 1)
          }}
          onRefresh={() => setReload((n) => n + 1)}
        />
      )}
    </>
  )
}

function ResidentModal({
  resident,
  onClose,
  onDone,
  onRefresh,
}: {
  resident: Profile
  onClose: () => void
  onDone: () => void
  onRefresh: () => void
}) {
  const { now } = useClock()
  const [idUrl, setIdUrl] = useState<string | null>(null)
  const [selfieUrl, setSelfieUrl] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    Promise.all([signedUrl(resident.id_image_path), signedUrl(resident.selfie_path)]).then(([a, b]) => {
      if (cancelled) return
      setIdUrl(a)
      setSelfieUrl(b)
    })
    return () => {
      cancelled = true
    }
  }, [resident.id_image_path, resident.selfie_path])

  const decide = async (status: 'verified' | 'rejected') => {
    if (status === 'rejected' && !note.trim()) return setError('Tell the resident why so they can fix it.')
    setSaving(true)
    const { error: e } = await supabase
      .from('profiles')
      .update({ verification_status: status, verification_note: note.trim() || null })
      .eq('id', resident.id)
    setSaving(false)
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
    onDone()
  }

  const nameOnId = resident.ocr_text ? nameFoundInText(resident.ocr_text, resident.first_name, resident.last_name) : null
  const age = ageFrom(resident.birth_date, now)

  return (
    <Modal
      open
      wide
      onClose={onClose}
      title={fullName(resident) || resident.email || 'Resident'}
      footer={
        <>
          <Link to={`/staff/residents/${resident.id}`} className="btn btn-line me-auto" onClick={onClose}>
            <i className="bi bi-folder2-open"></i> Open full record
          </Link>
          {resident.verification_status === 'pending' && (
            <>
              <button type="button" className="btn btn-danger-line" onClick={() => decide('rejected')} disabled={saving}>Return for resubmission</button>
              <button type="button" className="btn btn-ink" onClick={() => decide('verified')} disabled={saving}>
                <i className="bi bi-check-lg"></i> Verify resident
              </button>
            </>
          )}
        </>
      }
    >
      <div className="row g-4">
        <div className="col-md-6 d-grid gap-3 align-content-start">
          <dl className="kv" style={{ gridTemplateColumns: '120px 1fr', fontSize: '0.9rem' }}>
            <dt>Status</dt><dd><VerificationPill status={resident.verification_status} /></dd>
            <dt>Resident ID</dt><dd className="mono">{resident.resident_code}</dd>
            <dt>Birth date</dt><dd>{fmtDate(resident.birth_date)}{age !== null && ` (${age})`}</dd>
            <dt>Civil status</dt><dd>{resident.civil_status || '—'}</dd>
            <dt>Address</dt><dd>{resident.purok || resident.street_address ? formatAddress(resident) : '—'}</dd>
            <dt>Mobile</dt><dd>{resident.mobile || '—'}</dd>
            <dt>Email</dt><dd>{resident.email}</dd>
            <dt>ID type</dt><dd>{resident.id_type || '—'}</dd>
            <dt>ID number</dt><dd className="mono">{resident.id_number || '—'}</dd>
            <dt>Household</dt><dd>{resident.is_household_head ? 'Head of household' : 'Member'}</dd>
            {resident.verified_at && (<><dt>Decided</dt><dd>{fmtDateTime(resident.verified_at)}</dd></>)}
            {resident.verification_note && (<><dt>Note</dt><dd>{resident.verification_note}</dd></>)}
          </dl>

          <AiVerificationCard resident={resident} onChecked={() => onRefresh()} />

          {resident.ocr_text && (
            <div>
              <div className="form-label d-flex justify-content-between">
                OCR text from ID
                {nameOnId !== null && (
                  <span className="small" style={{ color: nameOnId ? 'var(--ok)' : 'var(--warn)' }}>
                    {nameOnId ? 'Name found on ID' : 'Name not found — check manually'}
                  </span>
                )}
              </div>
              <div className="ocr-box">{resident.ocr_text}</div>
            </div>
          )}
        </div>
        <div className="col-md-6 d-grid gap-3 align-content-start">
          <div>
            <div className="form-label">Valid ID</div>
            <div className="media-frame">{idUrl ? <a href={idUrl} target="_blank" rel="noreferrer"><img src={idUrl} alt="Resident ID" /></a> : <span className="small text-muted">No file</span>}</div>
          </div>
          <div>
            <div className="form-label">Selfie</div>
            <div className="media-frame">{selfieUrl ? <a href={selfieUrl} target="_blank" rel="noreferrer"><img src={selfieUrl} alt="Resident selfie" /></a> : <span className="small text-muted">No file</span>}</div>
          </div>
          {resident.verification_status === 'pending' && (
            <div>
              <label className="form-label">Note to resident <span className="text-muted">(required when returning)</span></label>
              <textarea className="form-control" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. ID photo is blurry, please retake" />
              {error && <div className="field-error">{error}</div>}
            </div>
          )}
        </div>
      </div>
    </Modal>
  )
}
