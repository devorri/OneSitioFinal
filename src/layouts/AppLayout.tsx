import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/context'
import { supabase } from '../supabaseClient'
import { formatOffset, useClock } from '../lib/clock'
import { fullName } from '../lib/format'
import { useRealtimeTables } from '../lib/realtime'
import Avatar from '../components/Avatar'
import DateSimulator from '../components/DateSimulator'
import NotificationBell from '../components/NotificationBell'

interface NavItem {
  to: string
  label: string
  icon: string
  end?: boolean
  count?: number
}

export default function AppLayout({ variant }: { variant: 'resident' | 'staff' | 'dpwh' }) {
  const { profile, signOut } = useAuth()
  const { now, isSimulated, offsetSeconds, reset, busy: clockBusy } = useClock()
  const navigate = useNavigate()
  const location = useLocation()
  const [counts, setCounts] = useState({ verifications: 0, requests: 0, reports: 0, submitted: 0, readyOrPay: 0, concerns: 0 })
  const lastLoadedRef = useRef(0)
  const profileId = profile?.id ?? null

  const loadCounts = useCallback(async (force = false) => {
    const nowMs = Date.now()
    if (!force && nowMs - lastLoadedRef.current < 8000) return
    lastLoadedRef.current = nowMs
    if (variant === 'resident') {
      if (!profileId) return
      const { data } = await supabase
        .from('document_requests')
        .select('status, payment_status')
        .eq('requester_id', profileId)
        .in('status', ['approved', 'ready'])
      const readyOrPay = (data ?? []).filter((r) => r.status === 'ready' || (r.status === 'approved' && (r.payment_status === 'unpaid' || r.payment_status === 'cash_pending'))).length
      setCounts((c) => ({ ...c, readyOrPay }))
      return
    }
    const [v, r, rp, s, cc] = await Promise.all([
      variant === 'staff' ? supabase.from('profiles').select('id', { count: 'exact', head: true }).eq('verification_status', 'pending') : Promise.resolve({ count: 0 }),
      variant === 'staff' ? supabase.from('document_requests').select('id', { count: 'exact', head: true }).in('status', ['pending', 'under_review']) : Promise.resolve({ count: 0 }),
      supabase.from('project_reports').select('id', { count: 'exact', head: true }).in('status', ['open', 'under_review']),
      supabase.from('projects').select('id', { count: 'exact', head: true }).eq('verification_status', 'submitted'),
      variant === 'staff' ? supabase.from('community_concerns').select('id', { count: 'exact', head: true }).in('status', ['open', 'in_progress']) : Promise.resolve({ count: 0 }),
    ])
    setCounts({ verifications: v.count ?? 0, requests: r.count ?? 0, reports: rp.count ?? 0, submitted: s.count ?? 0, readyOrPay: 0, concerns: cc.count ?? 0 })
  }, [variant, profileId])

  const refreshCountsNow = useCallback(() => {
    void loadCounts(true)
  }, [loadCounts])

  const liveCountTables =
    variant === 'resident'
      ? (['document_requests'] as const)
      : variant === 'dpwh'
        ? (['projects', 'project_reports'] as const)
        : (['profiles', 'document_requests', 'project_reports', 'projects', 'community_concerns', 'name_change_requests'] as const)

  useRealtimeTables(liveCountTables, refreshCountsNow, { enabled: Boolean(profileId), debounceMs: 450 })

  useEffect(() => {
    let cancelled = false
    Promise.resolve().then(() => {
      if (!cancelled) void loadCounts(false)
    })
    return () => {
      cancelled = true
    }
  }, [loadCounts, location.pathname, location.search])

  const residentNav: NavItem[] = [
    { to: '/app', label: 'Overview', icon: 'bi-house', end: true },
    { to: '/app/announcements', label: 'Announcements', icon: 'bi-megaphone' },
    { to: '/app/request', label: 'Request a document', icon: 'bi-file-earmark-plus' },
    { to: '/app/requests', label: 'My requests', icon: 'bi-list-check', count: counts.readyOrPay },
    { to: '/app/concerns', label: 'Community concerns', icon: 'bi-life-preserver' },
    { to: '/app/household', label: 'Household', icon: 'bi-people' },
    { to: '/app/reports', label: 'My project reports', icon: 'bi-flag' },
    { to: '/app/profile', label: 'Profile & ID', icon: 'bi-person-badge' },
  ]

  const staffNav: NavItem[] = [
    { to: '/admin', label: 'Overview', icon: 'bi-speedometer2', end: true },
    { to: '/admin/users', label: 'Users', icon: 'bi-person-lines-fill' },
    { to: '/admin/residents', label: 'Residents & IDs', icon: 'bi-people', count: counts.verifications },
    { to: '/admin/requests', label: 'Document requests', icon: 'bi-inboxes', count: counts.requests },
    { to: '/admin/concerns', label: 'Community concerns', icon: 'bi-life-preserver', count: counts.concerns },
    { to: '/admin/announcements', label: 'Announcements', icon: 'bi-megaphone' },
    { to: '/admin/logs', label: 'Logs & reports', icon: 'bi-journal-text' },
    { to: '/admin/ledger', label: 'Ledger', icon: 'bi-link-45deg' },
    { to: '/admin/projects', label: 'Projects', icon: 'bi-cone-striped' },
    { to: '/admin/reports', label: 'Citizen reports', icon: 'bi-flag', count: counts.reports },
  ]

  const dpwhNav: NavItem[] = [
    { to: '/dpwh', label: 'Verification queue', icon: 'bi-clipboard-check', end: true, count: counts.submitted },
    { to: '/dpwh/reports', label: 'Citizen reports', icon: 'bi-flag', count: counts.reports },
  ]

  const nav = variant === 'staff' ? staffNav : variant === 'dpwh' ? dpwhNav : residentNav
  const sub = variant === 'staff' ? 'Admin portal' : variant === 'dpwh' ? 'DPWH verifier' : 'Resident workspace'
  const name = fullName(profile) || profile?.email || 'Account'

  const logout = async () => {
    await signOut()
    navigate('/login')
  }

  const links = (
    <>
      {nav.map((n) => (
        <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => `side-link ${isActive ? 'active' : ''}`}>
          <i className={`bi ${n.icon}`}></i>
          {n.label}
          {!!n.count && <span className="side-count">{n.count}</span>}
        </NavLink>
      ))}
    </>
  )

  return (
    <div className="app-shell">
      <aside className="app-side">
        <Link to="/" className="brand px-2">
          <img src="/images/talampas-logo.png" alt="" />
          <span>
            <span className="brand-name d-block">OneSitio</span>
            <span className="brand-sub">{sub}</span>
          </span>
        </Link>

        <nav className="side-section">{links}</nav>

        <div className="side-section">
          <div className="side-label">Public</div>
          <Link to="/transparency" className="side-link"><i className="bi bi-shield-check"></i>Transparency</Link>
        </div>

        <div className="mt-auto d-flex align-items-center gap-2 px-2">
          <Avatar url={profile?.avatar_url} name={name} />
          <div className="flex-grow-1 min-w-0" style={{ minWidth: 0 }}>
            <div className="small fw-semibold text-truncate">{name}</div>
            <div className="small text-muted text-truncate">{variant === 'dpwh' ? 'DPWH' : variant === 'staff' ? 'Barangay Admin' : profile?.resident_code}</div>
          </div>
          <button type="button" className="icon-btn" onClick={logout} title="Sign out" aria-label="Sign out">
            <i className="bi bi-box-arrow-right"></i>
          </button>
        </div>
      </aside>

      <div className="app-main">
        <header className="app-top">
          <Link to="/" className="brand d-lg-none">
            <img src="/images/talampas-logo.png" alt="" />
            <span className="brand-name">OneSitio</span>
          </Link>
          <span className="eyebrow d-none d-lg-inline">{variant === 'staff' ? 'Barangay Admin · Captain & Secretary' : variant === 'dpwh' ? 'DPWH • Project verification' : 'Barangay Talampas'}</span>
          <div className="d-flex align-items-center gap-2 gap-sm-3">
            <DateSimulator />
            <NotificationBell variant={variant} onActivity={refreshCountsNow} />
            <span className="small text-muted d-none d-xl-inline">{profile?.email}</span>
            <button type="button" className="btn btn-line btn-sm d-lg-none" onClick={logout}>Sign out</button>
          </div>
        </header>
        {isSimulated && (
          <div className="sim-banner">
            <i className="bi bi-fast-forward-fill"></i>
            <span>
              <strong>Date Simulation Active ({formatOffset(offsetSeconds)}):</strong>{' '}
              {new Intl.DateTimeFormat('en-PH', { timeZone: 'Asia/Manila', weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }).format(now)}
            </span>
            <button type="button" className="btn btn-line btn-sm ms-auto" onClick={reset} disabled={clockBusy}>
              Back to real time
            </button>
          </div>
        )}
        <nav className="mobile-nav">{links}</nav>
        <div className="app-content">
          <Outlet />
        </div>
      </div>
    </div>
  )
}
