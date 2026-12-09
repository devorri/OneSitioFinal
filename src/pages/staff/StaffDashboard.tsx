import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { supabase } from '../../supabaseClient'
import { useAuth } from '../../auth/context'
import { usePageTitle } from '../../usePageTitle'
import { fmtDate, peso, pesoRound } from '../../lib/format'
import { useRealtimeTables } from '../../lib/realtime'
import type { DocumentRequest, FundSummary } from '../../lib/types'
import { EmptyState, PageLoader, PaymentPill, RequestStatusPill } from '../../components/ui'

interface Stats {
  verifications: number
  open: number
  toPay: number
  ready: number
}

export default function StaffDashboard() {
  usePageTitle('Admin overview • OneSitio')
  const { profile } = useAuth()
  const navigate = useNavigate()
  const [stats, setStats] = useState<Stats | null>(null)
  const [recent, setRecent] = useState<DocumentRequest[]>([])
  const [funds, setFunds] = useState<FundSummary[]>([])
  const [lookup, setLookup] = useState('')
  const [reload, setReload] = useState(0)

  useEffect(() => {
    let cancelled = false
    const count = (q: PromiseLike<{ count: number | null }>) => q.then((r) => r.count ?? 0)
    Promise.all([
      count(supabase.from('profiles').select('id', { count: 'exact', head: true }).eq('verification_status', 'pending')),
      count(supabase.from('document_requests').select('id', { count: 'exact', head: true }).in('status', ['pending', 'under_review'])),
      count(supabase.from('document_requests').select('id', { count: 'exact', head: true }).eq('status', 'approved').in('payment_status', ['unpaid', 'cash_pending'])),
      count(supabase.from('document_requests').select('id', { count: 'exact', head: true }).eq('status', 'ready')),
      supabase.from('document_requests').select('*, document_types(name), profiles(first_name,last_name,resident_code)').order('created_at', { ascending: false }).limit(8),
      supabase.from('fund_summary').select('*'),
    ]).then(([verifications, open, toPay, ready, r, f]) => {
      if (cancelled) return
      setStats({ verifications, open, toPay, ready })
      setRecent((r.data as DocumentRequest[]) ?? [])
      setFunds((f.data as FundSummary[]) ?? [])
    })
    return () => {
      cancelled = true
    }
  }, [reload])

  useRealtimeTables(['profiles', 'document_requests', 'payments', 'ledger_blocks'], () => setReload((n) => n + 1))

  if (!stats) return <PageLoader />

  const collected = funds.reduce((s, f) => s + Number(f.collected), 0)

  const cards = [
    { label: 'IDs to verify', value: stats.verifications, to: '/admin/residents' },
    { label: 'Requests to process', value: stats.open, to: '/admin/requests' },
    { label: 'Awaiting payment', value: stats.toPay, to: '/admin/requests?filter=approved' },
    { label: 'Ready for pickup', value: stats.ready, to: '/admin/requests?filter=ready' },
  ]

  const doLookup = (e: FormEvent) => {
    e.preventDefault()
    const term = lookup.trim()
    if (!term) return
    if (/^REQ-/i.test(term)) {
      navigate(`/admin/requests?filter=all&q=${encodeURIComponent(term)}`)
      return
    }
    navigate(`/admin/residents?q=${encodeURIComponent(term)}`)
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Overview</h1>
          <p className="page-sub">Logged in as {profile?.first_name} · <span className="text-capitalize">{profile?.role}</span></p>
        </div>
        <div className="d-flex flex-wrap gap-2">
          <form className="d-flex gap-2" onSubmit={doLookup}>
            <input
              className="form-control form-control-sm"
              style={{ minWidth: 230 }}
              placeholder="Search resident name, ID, purok…"
              value={lookup}
              onChange={(e) => setLookup(e.target.value)}
              aria-label="Search resident"
            />
            <button type="submit" className="btn btn-line btn-sm"><i className="bi bi-search"></i> Search</button>
          </form>
          <Link to="/admin/logs" className="btn btn-ink btn-sm"><i className="bi bi-journal-text"></i> Logs &amp; reports</Link>
        </div>
      </div>

      <div className="row g-3 mb-4">
        {cards.map((c) => (
          <div className="col-6 col-lg-3" key={c.label}>
            <Link to={c.to} className="panel stat d-block text-decoration-none">
              <span className="stat-label">{c.label}</span>
              <span className="stat-value">{c.value}</span>
            </Link>
          </div>
        ))}
      </div>

      <div className="row g-3">
        <div className="col-lg-8">
          <div className="panel h-100">
            <div className="panel-head">
              <h2>Latest requests</h2>
              <Link to="/admin/requests" className="small">View all</Link>
            </div>
            {recent.length === 0 ? (
              <EmptyState title="No requests yet" />
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead><tr><th>Request</th><th>Resident</th><th>Filed</th><th>Fee</th><th className="text-end">Status</th></tr></thead>
                  <tbody>
                    {recent.map((r) => (
                      <tr key={r.id} className="clickable" onClick={() => navigate(`/admin/requests?open=${r.id}`)}>
                        <td>
                          <div className="fw-medium">{r.document_types?.name}</div>
                          <div className="small text-muted mono">{r.reference_code}</div>
                        </td>
                        <td className="small">{r.profiles ? `${r.profiles.first_name} ${r.profiles.last_name}` : '—'}</td>
                        <td className="small text-muted">{fmtDate(r.created_at)}</td>
                        <td className="small">{Number(r.fee) === 0 ? 'Free' : peso(r.fee)} <PaymentPill status={r.payment_status} fee={Number(r.fee)} /></td>
                        <td className="text-end"><RequestStatusPill status={r.status} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
        <div className="col-lg-4">
          <div className="panel h-100">
            <div className="panel-head"><h2>Collections</h2></div>
            <div className="stat mb-3">
              <span className="stat-label">Total document fees collected</span>
              <span className="stat-value">{pesoRound(collected)}</span>
            </div>
            <p className="small text-muted">Every payment is added to the public ledger automatically.</p>
            <div className="d-flex flex-wrap gap-2">
              <Link to="/admin/ledger" className="btn btn-line btn-sm">Open ledger</Link>
              <Link to="/admin/logs" className="btn btn-line btn-sm">Logs &amp; reports</Link>
            </div>
          </div>
        </div>
      </div>
    </>
  )
}
