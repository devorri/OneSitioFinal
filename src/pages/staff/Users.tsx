import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { supabase } from '../../supabaseClient'
import { usePageTitle } from '../../usePageTitle'
import { STAFF_ROLES } from '../../auth/context'
import { PUROKS, fmtDate, fullName, normalizePurok } from '../../lib/format'
import { useRealtimeTables } from '../../lib/realtime'
import type { Profile, Verification } from '../../lib/types'
import Avatar from '../../components/Avatar'
import { Pagination, usePagination } from '../../components/Pagination'
import { EmptyState, PageLoader, Pill, VerificationPill } from '../../components/ui'

type RoleFilter = 'all' | 'resident' | 'admin' | 'dpwh'

function isAdminRole(role: string) {
  return (STAFF_ROLES as readonly string[]).includes(role)
}

function roleBadge(role: string): { label: string; tone: 'gray' | 'violet' | 'blue' } {
  if (role === 'dpwh') return { label: 'DPWH Verifier', tone: 'blue' }
  if (isAdminRole(role)) return { label: 'Barangay Admin', tone: 'violet' }
  return { label: 'Resident', tone: 'gray' }
}

export default function Users() {
  usePageTitle('Users • Admin • OneSitio')
  const navigate = useNavigate()
  const [rows, setRows] = useState<Profile[] | null>(null)
  const [roleFilter, setRoleFilter] = useState<RoleFilter>('all')
  const [verFilter, setVerFilter] = useState<Verification | 'all'>('all')
  const [purok, setPurok] = useState('all')
  const [q, setQ] = useState('')
  const [reload, setReload] = useState(0)

  useEffect(() => {
    let cancelled = false
    supabase
      .from('profiles')
      .select('*')
      .order('created_at', { ascending: false })
      .then(({ data }) => {
        if (!cancelled) setRows((data as Profile[]) ?? [])
      })
    return () => {
      cancelled = true
    }
  }, [reload])

  useRealtimeTables(['profiles'], () => setReload((n) => n + 1))

  const counts = useMemo(() => {
    const list = rows ?? []
    return {
      all: list.length,
      resident: list.filter((p) => p.role === 'resident').length,
      admin: list.filter((p) => isAdminRole(p.role)).length,
      dpwh: list.filter((p) => p.role === 'dpwh').length,
    }
  }, [rows])

  const shown = useMemo(() => {
    const term = q.trim().toLowerCase()
    return (rows ?? []).filter((p) => {
      if (roleFilter === 'resident' && p.role !== 'resident') return false
      if (roleFilter === 'admin' && !isAdminRole(p.role)) return false
      if (roleFilter === 'dpwh' && p.role !== 'dpwh') return false
      if (verFilter !== 'all' && p.verification_status !== verFilter) return false
      if (purok !== 'all' && normalizePurok(p.purok) !== purok) return false
      if (!term) return true
      return [fullName(p), p.email, p.resident_code, p.mobile, p.purok, p.gender, p.role]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(term)
    })
  }, [rows, roleFilter, verFilter, purok, q])

  const pager = usePagination(shown, 10)

  if (rows === null) return <PageLoader />

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Users</h1>
          <p className="page-sub">Browse all OneSitio accounts, filter by role (Resident, Barangay Admin, DPWH), inspect records, or open user logs.</p>
        </div>
      </div>

      <div className="row g-3 mb-4">
        <div className="col-6 col-lg-3">
          <div className="panel stat">
            <span className="stat-label">Total accounts</span>
            <span className="stat-value">{counts.all}</span>
          </div>
        </div>
        <div className="col-6 col-lg-3">
          <div className="panel stat">
            <span className="stat-label">Residents</span>
            <span className="stat-value">{counts.resident}</span>
          </div>
        </div>
        <div className="col-6 col-lg-3">
          <div className="panel stat">
            <span className="stat-label">Barangay Admin</span>
            <span className="stat-value">{counts.admin}</span>
          </div>
        </div>
        <div className="col-6 col-lg-3">
          <div className="panel stat">
            <span className="stat-label">DPWH Verifiers</span>
            <span className="stat-value">{counts.dpwh}</span>
          </div>
        </div>
      </div>

      <div className="panel">
        <div className="panel-head flex-wrap gap-2">
          <div className="seg">
            {(
              [
                ['all', `All (${counts.all})`],
                ['resident', `Residents (${counts.resident})`],
                ['admin', `Barangay Admin (${counts.admin})`],
                ['dpwh', `DPWH (${counts.dpwh})`],
              ] as [RoleFilter, string][]
            ).map(([key, label]) => (
              <button key={key} type="button" className={roleFilter === key ? 'active' : ''} onClick={() => setRoleFilter(key)}>
                {label}
              </button>
            ))}
          </div>

          <div className="d-flex flex-wrap gap-2">
            <select
              className="form-select form-select-sm"
              style={{ width: 'auto' }}
              value={verFilter}
              onChange={(e) => setVerFilter(e.target.value as Verification | 'all')}
              aria-label="Filter by verification status"
            >
              <option value="all">All statuses</option>
              <option value="verified">Verified</option>
              <option value="pending">Pending review</option>
              <option value="rejected">Returned</option>
              <option value="unverified">Not submitted</option>
            </select>
            <select
              className="form-select form-select-sm"
              style={{ width: 'auto' }}
              value={purok}
              onChange={(e) => setPurok(e.target.value)}
              aria-label="Filter by purok"
            >
              <option value="all">All Puroks</option>
              {PUROKS.map((prk) => <option key={prk} value={prk}>{prk}</option>)}
            </select>
            <input
              className="form-control form-control-sm"
              style={{ maxWidth: 240 }}
              placeholder="Search name, email, ID…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
        </div>

        {shown.length === 0 ? (
          <EmptyState icon="bi-people" title="No matching users" />
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>User</th>
                  <th>Role</th>
                  <th>Gender / Purok</th>
                  <th>Registered</th>
                  <th>Verification</th>
                  <th className="text-end">Actions</th>
                </tr>
              </thead>
              <tbody>
                {pager.slice.map((p) => {
                  const rb = roleBadge(p.role)
                  return (
                    <tr key={p.id} className="clickable" onClick={() => navigate(`/admin/residents/${p.id}`)}>
                      <td>
                        <div className="d-flex align-items-center gap-2">
                          <Avatar url={p.avatar_url} name={fullName(p) || p.email || '?'} size={34} />
                          <div>
                            <div className="fw-medium">{fullName(p) || p.email || 'Account'}</div>
                            <div className="small text-muted">
                              {p.email}
                              {p.resident_code ? <> · <span className="mono">{p.resident_code}</span></> : ''}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td><Pill tone={rb.tone}>{rb.label}</Pill></td>
                      <td className="small">
                        <div>{p.gender || '—'}</div>
                        <div className="text-muted">{p.purok || '—'}</div>
                      </td>
                      <td className="small text-muted">{fmtDate(p.created_at)}</td>
                      <td><VerificationPill status={p.verification_status} /></td>
                      <td className="text-end" onClick={(e) => e.stopPropagation()}>
                        <div className="d-inline-flex gap-1">
                          <Link to={`/admin/residents/${p.id}`} className="btn btn-line btn-sm">Record</Link>
                          <Link to={`/admin/logs?tab=logs&user=${p.id}`} className="btn btn-line btn-sm" title="Inspect user logs">
                            <i className="bi bi-journal-text"></i>
                          </Link>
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
    </>
  )
}
