import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { supabase } from '../../supabaseClient'
import { useRealtimeTables } from '../../lib/realtime'
import { useAuth } from '../../auth/context'
import { usePageTitle } from '../../usePageTitle'
import { useClock } from '../../lib/clock'
import { useSettings } from '../../lib/settings'
import { getAdminAlertEmail, isEmailJsConfigured, sendEmailNotification } from '../../lib/emailjs'
import {
  PUROKS,
  errMsg,
  fmtDateTime,
  fullName,
  fundLabel,
  ledgerTypeLabel,
  methodLabel,
  normalizePurok,
  peso,
  pesoRound,
  relativeTime,
  requestSlaInfo,
  requestStatusMeta,
} from '../../lib/format'
import type {
  BarangaySettings,
  CommunityConcern,
  DocumentRequest,
  DocumentType,
  FaqItem,
  FundSummary,
  LedgerBlock,
  Payment,
  PaymentMethod,
  Profile,
  Project,
  ProjectReport,
  ProjectVerificationRow,
  RequestEvent,
} from '../../lib/types'
import Avatar from '../../components/Avatar'
import { Pagination, usePagination } from '../../components/Pagination'
import { EmptyState, PageLoader, Pill, VerificationPill } from '../../components/ui'

type Tab = 'summary' | 'logs' | 'payments' | 'catalog' | 'settings'
type RangeKey = 'all' | 'today' | '7d' | '30d' | 'month' | 'year' | 'custom'
type LogCategory = 'all' | 'request' | 'payment' | 'verification' | 'concern' | 'ledger' | 'dpwh' | 'report'

interface AuditEntry {
  id: string
  at: string
  category: Exclude<LogCategory, 'all'>
  tone: 'blue' | 'green' | 'amber' | 'red' | 'gray' | 'violet'
  title: string
  detail: string
  actor: string
  reference: string
  amount: number | null
  link: string | null
  /** Non-anonymous profile IDs involved in this event (resident subject and/or acting staff). Always empty for anonymous citizen project reports. */
  userIds: string[]
}

function csvEscape(v: unknown): string {
  const s = String(v ?? '')
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

function downloadCsv(filename: string, headers: string[], rows: unknown[][]) {
  const lines = [headers.map(csvEscape).join(','), ...rows.map((r) => r.map(csvEscape).join(','))]
  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

function inRange(
  iso: string | null | undefined,
  range: RangeKey,
  now: Date,
  dateFrom?: string,
  dateTo?: string,
): boolean {
  if (!iso || range === 'all') return true
  const t = new Date(iso).getTime()
  if (range === 'custom') {
    if (dateFrom) {
      const [y, m, d] = dateFrom.split('-').map(Number)
      const start = new Date(y, m - 1, d, 0, 0, 0, 0).getTime()
      if (t < start) return false
    }
    const endDate = dateTo || dateFrom
    if (endDate) {
      const [y, m, d] = endDate.split('-').map(Number)
      const end = new Date(y, m - 1, d, 23, 59, 59, 999).getTime()
      if (t > end) return false
    }
    return true
  }
  const nowMs = now.getTime()
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  if (range === 'today') return t >= startOfToday && t <= nowMs + 86_400_000
  if (range === '7d') return t >= nowMs - 7 * 86_400_000
  if (range === '30d') return t >= nowMs - 30 * 86_400_000
  if (range === 'month') return t >= new Date(now.getFullYear(), now.getMonth(), 1).getTime()
  if (range === 'year') return t >= new Date(now.getFullYear(), 0, 1).getTime()
  return true
}

export default function AdminReports() {
  usePageTitle('Logs & reports • Admin • OneSitio')
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const { profile: viewer } = useAuth()
  const { now } = useClock()
  const [testingEmail, setTestingEmail] = useState(false)
  const [emailStatus, setEmailStatus] = useState<{ ok: boolean; msg: string } | null>(null)

  const initialTabParam = searchParams.get('tab') as Tab | null
  const initialUserParam = searchParams.get('user') ?? ''
  const validTabs: Tab[] = ['summary', 'logs', 'payments', 'catalog', 'settings']
  const [tab, setTab] = useState<Tab>(() =>
    initialTabParam && validTabs.includes(initialTabParam) ? initialTabParam : initialUserParam ? 'logs' : 'summary',
  )
  const [range, setRange] = useState<RangeKey>('all')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [logCat, setLogCat] = useState<LogCategory>('all')
  const [q, setQ] = useState('')
  const [selectedUserId, setSelectedUserId] = useState<string>(initialUserParam)
  const [userSearch, setUserSearch] = useState('')
  const [userMenuOpen, setUserMenuOpen] = useState(false)
  const [loading, setLoading] = useState(true)

  const [profiles, setProfiles] = useState<Profile[]>([])
  const [householdCount, setHouseholdCount] = useState(0)
  const [docTypes, setDocTypes] = useState<DocumentType[]>([])
  const [requests, setRequests] = useState<DocumentRequest[]>([])
  const [events, setEvents] = useState<RequestEvent[]>([])
  const [payments, setPayments] = useState<Payment[]>([])
  const [blocks, setBlocks] = useState<LedgerBlock[]>([])
  const [funds, setFunds] = useState<FundSummary[]>([])
  const [projects, setProjects] = useState<Project[]>([])
  const [verifications, setVerifications] = useState<ProjectVerificationRow[]>([])
  const [reports, setReports] = useState<ProjectReport[]>([])
  const [concerns, setConcerns] = useState<CommunityConcern[]>([])

  const load = useCallback(async () => {
    const [p, hm, dt, req, ev, pay, lb, fs, pr, pv, rp, cc] = await Promise.all([
      supabase.from('profiles').select('*').order('created_at', { ascending: false }),
      supabase.from('household_members').select('id', { count: 'exact', head: true }),
      supabase.from('document_types').select('*').order('sort_order'),
      supabase.from('document_requests').select('*, document_types(name)').order('created_at', { ascending: false }),
      supabase.from('request_events').select('*').order('created_at', { ascending: false }).limit(500),
      supabase.from('payments').select('*').order('created_at', { ascending: false }),
      supabase.from('ledger_blocks').select('*').order('block_number', { ascending: false }).limit(300),
      supabase.from('fund_summary').select('*'),
      supabase.from('projects').select('*').order('created_at', { ascending: false }),
      supabase.from('project_verifications').select('*').order('created_at', { ascending: false }).limit(100),
      supabase
        .from('project_reports')
        .select('id, project_id, reason, details, evidence_path, latitude, longitude, status, response, handled_by, handled_at, created_at, projects(title, location)')
        .order('created_at', { ascending: false })
        .limit(200),
      supabase.from('community_concerns').select('*').order('created_at', { ascending: false }).limit(200),
    ])
    setProfiles((p.data as Profile[]) ?? [])
    setHouseholdCount(hm.count ?? 0)
    setDocTypes((dt.data as DocumentType[]) ?? [])
    setRequests((req.data as DocumentRequest[]) ?? [])
    setEvents((ev.data as RequestEvent[]) ?? [])
    setPayments((pay.data as Payment[]) ?? [])
    setBlocks((lb.data as LedgerBlock[]) ?? [])
    setFunds((fs.data as FundSummary[]) ?? [])
    setProjects((pr.data as Project[]) ?? [])
    setVerifications((pv.data as ProjectVerificationRow[]) ?? [])
    setReports((rp.data as unknown as ProjectReport[]) ?? [])
    setConcerns(cc.error ? [] : ((cc.data as CommunityConcern[]) ?? []))
    setLoading(false)
  }, [])

  useEffect(() => {
    let cancelled = false
    Promise.resolve().then(() => {
      if (!cancelled) load()
    })
    return () => {
      cancelled = true
    }
  }, [load])

  useRealtimeTables(
    ['profiles', 'document_requests', 'request_events', 'payments', 'ledger_blocks', 'projects', 'project_verifications', 'project_reports', 'community_concerns'],
    load,
    { debounceMs: 600 },
  )

  const profileMap = useMemo(() => new Map(profiles.map((p) => [p.id, p])), [profiles])
  const requestMap = useMemo(() => new Map(requests.map((r) => [r.id, r])), [requests])
  const projectMap = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects])

  const actorName = useCallback(
    (uid: string | null | undefined) => {
      if (!uid) return 'System'
      const p = profileMap.get(uid)
      return p ? fullName(p) || p.email || 'User' : 'User'
    },
    [profileMap],
  )

  // Filtered datasets by selected date range
  const fRequests = useMemo(() => requests.filter((r) => inRange(r.created_at, range, now, dateFrom, dateTo)), [requests, range, now, dateFrom, dateTo])
  const fPayments = useMemo(() => payments.filter((p) => inRange(p.created_at, range, now, dateFrom, dateTo)), [payments, range, now, dateFrom, dateTo])
  const fBlocks = useMemo(() => blocks.filter((b) => inRange(b.created_at, range, now, dateFrom, dateTo)), [blocks, range, now, dateFrom, dateTo])
  const fReports = useMemo(() => reports.filter((r) => inRange(r.created_at, range, now, dateFrom, dateTo)), [reports, range, now, dateFrom, dateTo])
  const residents = useMemo(() => profiles.filter((p) => p.role === 'resident'), [profiles])

  // Unified transaction & audit log
  const allLogs = useMemo<AuditEntry[]>(() => {
    const out: AuditEntry[] = []

    for (const ev of events) {
      const r = requestMap.get(ev.request_id)
      const st = requestStatusMeta[ev.status]
      const involved = [r?.requester_id, ev.actor_id].filter((x): x is string => Boolean(x))
      const reqUser = r?.requester_id ? actorName(r.requester_id) : ''
      out.push({
        id: `ev-${ev.id}`,
        at: ev.created_at,
        category: 'request',
        tone: st.tone,
        title: `${r?.reference_code ?? 'Request'} → ${st.label}`,
        detail: [r?.document_types?.name, reqUser || r?.beneficiary_name, ev.note].filter(Boolean).join(' · '),
        actor: actorName(ev.actor_id),
        reference: r?.reference_code ?? '—',
        amount: null,
        link: `/admin/requests?open=${ev.request_id}`,
        userIds: involved,
      })
    }

    for (const pay of payments) {
      const r = requestMap.get(pay.request_id)
      const involved = [pay.payer_id, r?.requester_id].filter((x): x is string => Boolean(x))
      out.push({
        id: `pay-${pay.id}`,
        at: pay.created_at,
        category: 'payment',
        tone: 'green',
        title: `Payment received · ${methodLabel[pay.method]}`,
        detail: `${r?.reference_code ?? 'Request'} · ${r?.document_types?.name ?? 'Document'} (${actorName(pay.payer_id)})`,
        actor: actorName(pay.payer_id),
        reference: pay.reference_no,
        amount: Number(pay.amount),
        link: `/admin/requests?open=${pay.request_id}`,
        userIds: involved,
      })
    }

    for (const b of blocks) {
      out.push({
        id: `blk-${b.block_number}`,
        at: b.created_at,
        category: 'ledger',
        tone: Number(b.amount) < 0 ? 'amber' : Number(b.amount) > 0 ? 'green' : 'blue',
        title: `Block #${b.block_number} · ${b.title}`,
        detail: `${ledgerTypeLabel[b.entry_type]} · ${fundLabel[b.fund]}${b.description ? ` · ${b.description}` : ''}`,
        actor: 'Transparency Ledger',
        reference: b.reference || b.hash.slice(0, 12),
        amount: Number(b.amount) !== 0 ? Number(b.amount) : null,
        link: '/admin/ledger',
        userIds: [],
      })
    }

    for (const p of profiles) {
      out.push({
        id: `reg-${p.id}`,
        at: p.created_at,
        category: 'verification',
        tone: 'blue',
        title: `Account registered: ${fullName(p) || p.email}`,
        detail: [p.email, p.purok, p.role !== 'resident' ? `Role: ${p.role}` : null].filter(Boolean).join(' · '),
        actor: fullName(p) || p.email || 'User',
        reference: p.resident_code || '—',
        amount: null,
        link: `/admin/residents/${p.id}`,
        userIds: [p.id],
      })
      if (p.verified_at && (p.verification_status === 'verified' || p.verification_status === 'rejected')) {
        out.push({
          id: `ver-${p.id}-${p.verified_at}`,
          at: p.verified_at,
          category: 'verification',
          tone: p.verification_status === 'verified' ? 'green' : 'red',
          title: `Resident ${p.verification_status === 'verified' ? 'verified' : 'returned'}: ${fullName(p) || p.email}`,
          detail: p.verification_note || `${p.id_type || 'ID'} · ${p.resident_code || ''}`,
          actor: actorName(p.verified_by),
          reference: p.resident_code || '—',
          amount: null,
          link: `/admin/residents/${p.id}`,
          userIds: [p.id, p.verified_by].filter((x): x is string => Boolean(x)),
        })
      }
    }

    for (const c of concerns) {
      out.push({
        id: `con-${c.id}`,
        at: c.created_at,
        category: 'concern',
        tone: c.priority === 'urgent' ? 'red' : c.status === 'resolved' ? 'green' : 'amber',
        title: `Concern ${c.ticket_code} (${c.status.replace('_', ' ')}): ${c.title}`,
        detail: [c.purok, c.category.replace('_', ' '), c.staff_response ? `Response: ${c.staff_response}` : c.description.slice(0, 90)].filter(Boolean).join(' · '),
        actor: actorName(c.reporter_id),
        reference: c.ticket_code,
        amount: null,
        link: '/admin/concerns',
        userIds: [c.reporter_id, c.handled_by].filter((x): x is string => Boolean(x)),
      })
    }

    for (const pv of verifications) {
      const pr = projectMap.get(pv.project_id)
      out.push({
        id: `dpwh-${pv.id}`,
        at: pv.created_at,
        category: 'dpwh',
        tone: pv.verdict === 'verified' ? 'green' : pv.verdict === 'flagged' ? 'red' : 'amber',
        title: `DPWH ${pv.verdict.replace('_', ' ')}: ${pr?.title ?? 'Project'}`,
        detail: pv.remarks || (pv.site_inspected ? `Site inspected ${pv.inspection_date ?? ''}` : 'Review recorded'),
        actor: actorName(pv.verifier_id),
        reference: pr?.project_code || 'DPWH',
        amount: null,
        link: `/admin/projects/${pv.project_id}`,
        userIds: pv.verifier_id ? [pv.verifier_id] : [],
      })
    }

    for (const rp of reports) {
      out.push({
        id: `rpt-${rp.id}`,
        at: rp.created_at,
        category: 'report',
        tone: rp.status === 'resolved' ? 'green' : rp.status === 'dismissed' ? 'gray' : 'red',
        title: `Citizen report (${rp.status.replace('_', ' ')}): ${rp.projects?.title ?? 'Project'}`,
        detail: `Reason: ${rp.reason.replace(/_/g, ' ')} · ${rp.details.slice(0, 90)}`,
        actor: 'Anonymous resident',
        reference: `RPT-${rp.id.slice(0, 8)}`,
        amount: null,
        link: '/admin/reports',
        userIds: [], // Strictly anonymous — never link to a resident profile
      })
    }

    return out.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
  }, [events, payments, blocks, profiles, concerns, verifications, reports, requestMap, projectMap, actorName])

  const selectedUser = selectedUserId ? profileMap.get(selectedUserId) ?? null : null

  const matchingUsers = useMemo(() => {
    const term = userSearch.trim().toLowerCase()
    if (!term) return profiles.slice(0, 8)
    return profiles
      .filter((p) =>
        `${fullName(p)} ${p.email ?? ''} ${p.resident_code ?? ''} ${p.purok ?? ''} ${p.role}`.toLowerCase().includes(term),
      )
      .slice(0, 10)
  }, [profiles, userSearch])

  const pickUser = (uid: string) => {
    setSelectedUserId(uid)
    setUserSearch('')
    setUserMenuOpen(false)
    if (tab !== 'logs' && tab !== 'payments') setTab('logs')
    const next = new URLSearchParams(searchParams)
    if (uid) {
      next.set('user', uid)
      if (tab !== 'payments') next.set('tab', 'logs')
    } else {
      next.delete('user')
    }
    setSearchParams(next, { replace: true })
  }

  const filteredLogs = useMemo(() => {
    const term = q.trim().toLowerCase()
    return allLogs.filter((l) => {
      if (!inRange(l.at, range, now, dateFrom, dateTo)) return false
      if (logCat !== 'all' && l.category !== logCat) return false
      if (selectedUserId && !l.userIds.includes(selectedUserId)) return false
      if (!term) return true
      const involvedText = l.userIds
        .map((id) => {
          const p = profileMap.get(id)
          return p ? `${fullName(p)} ${p.email ?? ''} ${p.resident_code ?? ''}` : ''
        })
        .join(' ')
      return `${l.title} ${l.detail} ${l.actor} ${l.reference} ${l.category} ${involvedText}`.toLowerCase().includes(term)
    })
  }, [allLogs, range, now, dateFrom, dateTo, logCat, selectedUserId, q, profileMap])

  const filteredPayments = useMemo(() => {
    const term = q.trim().toLowerCase()
    return fPayments.filter((pay) => {
      const r = requestMap.get(pay.request_id)
      if (selectedUserId && pay.payer_id !== selectedUserId && r?.requester_id !== selectedUserId) return false
      if (!term) return true
      const p = profileMap.get(pay.payer_id)
      const hay = `${pay.reference_no} ${pay.method} ${r?.reference_code ?? ''} ${r?.document_types?.name ?? ''} ${actorName(pay.payer_id)} ${p?.email ?? ''} ${p?.resident_code ?? ''}`.toLowerCase()
      return hay.includes(term)
    })
  }, [fPayments, selectedUserId, q, requestMap, actorName, profileMap])

  const logsPager = usePagination(filteredLogs, 10)
  const paymentsPager = usePagination(filteredPayments, 10)

  if (loading) return <PageLoader />

  // Summary metrics
  const totalCollected = fPayments.reduce((s, p) => s + Number(p.amount), 0)
  const overdueReqs = fRequests.filter((r) => requestSlaInfo(r, now)?.overdue).length
  const releasedReqs = fRequests.filter((r) => r.status === 'released').length
  const verifiedResidents = residents.filter((p) => p.verification_status === 'verified').length
  const pendingResidents = residents.filter((p) => p.verification_status === 'pending').length
  const openReports = fReports.filter((r) => r.status === 'open' || r.status === 'under_review').length

  const byMethod = (Object.keys(methodLabel) as PaymentMethod[]).map((m) => {
    const list = fPayments.filter((p) => p.method === m)
    return { method: m, count: list.length, total: list.reduce((s, p) => s + Number(p.amount), 0) }
  })

  const byDoc = docTypes.map((dt) => {
    const list = fRequests.filter((r) => r.document_type === dt.code)
    const rev = list.filter((r) => r.payment_status === 'paid').reduce((s, r) => s + Number(r.fee), 0)
    return {
      code: dt.code,
      name: dt.name,
      total: list.length,
      released: list.filter((r) => r.status === 'released').length,
      pending: list.filter((r) => ['pending', 'under_review', 'approved', 'ready'].includes(r.status)).length,
      revenue: rev,
    }
  })

  const byPurok = PUROKS.map((prk) => ({
    purok: prk,
    count: residents.filter((p) => normalizePurok(p.purok) === prk).length,
    verified: residents.filter((p) => normalizePurok(p.purok) === prk && p.verification_status === 'verified').length,
  }))
  const maxPurok = Math.max(1, ...byPurok.map((x) => x.count))

  const rangeSlug =
    range === 'custom'
      ? [dateFrom || 'start', dateTo || dateFrom || 'end'].join('_to_')
      : range

  const exportLogsCsv = () => {
    const slug = selectedUser ? `-${(selectedUser.resident_code || selectedUser.id.slice(0, 8)).toLowerCase()}` : ''
    downloadCsv(
      `onesitio-transaction-logs${slug}-${rangeSlug}.csv`,
      ['Date/Time', 'Category', 'Title', 'Details', 'Actor', 'Reference', 'Amount (PHP)'],
      filteredLogs.map((l) => [fmtDateTime(l.at), l.category, l.title, l.detail, l.actor, l.reference, l.amount ?? '']),
    )
  }

  const exportPaymentsCsv = () => {
    downloadCsv(
      `onesitio-payments-${rangeSlug}.csv`,
      ['Date/Time', 'Reference No.', 'Request Ref', 'Document', 'Resident', 'Method', 'Amount (PHP)'],
      filteredPayments.map((pay) => {
        const r = requestMap.get(pay.request_id)
        return [fmtDateTime(pay.created_at), pay.reference_no, r?.reference_code ?? '', r?.document_types?.name ?? '', actorName(pay.payer_id), methodLabel[pay.method], Number(pay.amount).toFixed(2)]
      }),
    )
  }

  const testEmailJs = async () => {
    setTestingEmail(true)
    setEmailStatus(null)
    try {
      const target = viewer?.email || getAdminAlertEmail()
      if (!target) throw new Error('Your account has no email address set.')
      await sendEmailNotification(
        {
          toEmail: target,
          toName: fullName(viewer) || 'Barangay Admin',
          subject: '[OneSitio] EmailJS Test Notification',
          title: 'EmailJS is connected!',
          message: 'This test confirms OneSitio can send automatic email alerts for resident verifications, document request updates, and payment receipts.',
          referenceCode: 'TEST-EMAILJS',
          status: 'Connected',
          actionPath: '/admin/logs',
        },
        { strict: true },
      )
      setEmailStatus({ ok: true, msg: `Test email sent to ${target}.` })
    } catch (e) {
      setEmailStatus({ ok: false, msg: errMsg(e) })
    } finally {
      setTestingEmail(false)
    }
  }

  const emailReady = isEmailJsConfigured()

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Logs &amp; reports</h1>
          <p className="page-sub">Complete transaction audit trail, financial &amp; purok reports, payment receipts, and document fees.</p>
        </div>
        <div className="d-flex flex-wrap align-items-center gap-2 no-print">
          <select
            className="form-select form-select-sm"
            style={{ width: 'auto' }}
            value={range}
            onChange={(e) => {
              const next = e.target.value as RangeKey
              setRange(next)
              if (next !== 'custom') {
                setDateFrom('')
                setDateTo('')
              }
            }}
            aria-label="Date range"
          >
            <option value="all">All time</option>
            <option value="today">Today</option>
            <option value="7d">Last 7 days</option>
            <option value="30d">Last 30 days</option>
            <option value="month">This month</option>
            <option value="year">This year</option>
            <option value="custom">Custom date…</option>
          </select>
          <div className="d-flex align-items-center gap-1">
            <input
              type="date"
              className="form-control form-control-sm"
              style={{ width: 'auto' }}
              value={dateFrom}
              max={dateTo || undefined}
              onChange={(e) => {
                setDateFrom(e.target.value)
                setRange(e.target.value || dateTo ? 'custom' : 'all')
              }}
              title="From date (pick just this date to filter a single day)"
              aria-label="From date"
            />
            <span className="small text-muted">to</span>
            <input
              type="date"
              className="form-control form-control-sm"
              style={{ width: 'auto' }}
              value={dateTo}
              min={dateFrom || undefined}
              onChange={(e) => {
                setDateTo(e.target.value)
                setRange(dateFrom || e.target.value ? 'custom' : 'all')
              }}
              title="To date (optional — leave blank for single day)"
              aria-label="To date"
            />
            {(dateFrom || dateTo) && (
              <button
                type="button"
                className="btn btn-line btn-sm"
                onClick={() => {
                  setDateFrom('')
                  setDateTo('')
                  setRange('all')
                }}
                title="Clear custom dates"
                aria-label="Clear custom dates"
              >
                <i className="bi bi-x"></i>
              </button>
            )}
          </div>
          <button type="button" className="btn btn-line btn-sm" onClick={() => window.print()}>
            <i className="bi bi-printer"></i> Print report
          </button>
          <button type="button" className="btn btn-ink btn-sm" onClick={tab === 'payments' ? exportPaymentsCsv : exportLogsCsv}>
            <i className="bi bi-download"></i> Export CSV
          </button>
        </div>
      </div>

      <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-4 no-print">
        <div className="seg">
          <button type="button" className={tab === 'summary' ? 'active' : ''} onClick={() => setTab('summary')}>Summary reports</button>
          <button type="button" className={tab === 'logs' ? 'active' : ''} onClick={() => setTab('logs')}>Transaction logs ({filteredLogs.length})</button>
          <button type="button" className={tab === 'payments' ? 'active' : ''} onClick={() => setTab('payments')}>Payments ({filteredPayments.length})</button>
          <button type="button" className={tab === 'catalog' ? 'active' : ''} onClick={() => setTab('catalog')}>Document fees</button>
          <button type="button" className={tab === 'settings' ? 'active' : ''} onClick={() => setTab('settings')}>Barangay settings &amp; FAQs</button>
        </div>

        {/* Quick user lookup across all logs & payments */}
        <div className="position-relative" style={{ minWidth: 270 }}>
          <div className="input-group input-group-sm">
            <span className="input-group-text bg-white"><i className="bi bi-person-search"></i></span>
            <input
              className="form-control"
              placeholder={selectedUser ? `User: ${fullName(selectedUser) || selectedUser.email}` : 'Inspect a user’s logs (name, email, ID)…'}
              value={userSearch}
              onFocus={() => setUserMenuOpen(true)}
              onBlur={() => window.setTimeout(() => setUserMenuOpen(false), 160)}
              onChange={(e) => {
                setUserSearch(e.target.value)
                setUserMenuOpen(true)
              }}
              aria-label="Search user to inspect logs"
            />
            {selectedUser && (
              <button type="button" className="btn btn-outline-secondary" onClick={() => pickUser('')} title="Clear user filter">
                <i className="bi bi-x"></i>
              </button>
            )}
          </div>
          {userMenuOpen && (
            <div
              className="position-absolute end-0 mt-1 bg-white border rounded-3 shadow-sm overflow-auto"
              style={{ zIndex: 30, width: '100%', minWidth: 300, maxHeight: 280 }}
            >
              {matchingUsers.length === 0 ? (
                <div className="p-3 small text-muted text-center">No matching users</div>
              ) : (
                matchingUsers.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={`w-100 text-start border-0 bg-transparent px-3 py-2 d-flex align-items-center gap-2 border-bottom ${selectedUserId === p.id ? 'bg-light' : ''}`}
                    onMouseDown={(e) => {
                      e.preventDefault()
                      pickUser(p.id)
                    }}
                  >
                    <Avatar url={p.avatar_url} name={fullName(p) || p.email || '?'} size={28} />
                    <div className="min-w-0 flex-grow-1">
                      <div className="small fw-medium text-truncate">
                        {fullName(p) || p.email || 'User'}{' '}
                        {p.role !== 'resident' && <span className="text-muted text-uppercase">· {p.role}</span>}
                      </div>
                      <div className="small text-muted text-truncate mono" style={{ fontSize: '0.75rem' }}>
                        {p.resident_code || '—'} · {p.email}
                      </div>
                    </div>
                  </button>
                ))
              )}
            </div>
          )}
        </div>
      </div>

      {selectedUser && (tab === 'logs' || tab === 'payments') && (
        <div className="panel panel-tight mb-3 d-flex flex-wrap align-items-center justify-content-between gap-3">
          <div className="d-flex align-items-center gap-3">
            <Avatar url={selectedUser.avatar_url} name={fullName(selectedUser) || selectedUser.email || '?'} size={44} />
            <div>
              <div className="d-flex flex-wrap align-items-center gap-2">
                <span className="fw-semibold">{fullName(selectedUser) || selectedUser.email}</span>
                <VerificationPill status={selectedUser.verification_status} />
                {selectedUser.role !== 'resident' && <Pill tone="violet">{selectedUser.role.toUpperCase()}</Pill>}
              </div>
              <div className="small text-muted">
                <span className="mono">{selectedUser.resident_code || '—'}</span> · {selectedUser.email}
                {selectedUser.purok ? ` · ${selectedUser.purok}` : ''}
                {' · '}
                <strong>{filteredLogs.length}</strong> log{filteredLogs.length === 1 ? '' : 's'} ·{' '}
                <strong>{peso(filteredPayments.reduce((s, p) => s + Number(p.amount), 0))}</strong> paid
              </div>
            </div>
          </div>
          <div className="d-flex flex-wrap gap-2 no-print">
            <Link to={`/admin/residents/${selectedUser.id}`} className="btn btn-line btn-sm">
              <i className="bi bi-person-vcard"></i> Open dossier
            </Link>
            <button type="button" className="btn btn-line btn-sm" onClick={() => pickUser('')}>
              Show all users
            </button>
          </div>
        </div>
      )}

      {tab === 'summary' && (
        <div className="d-grid gap-4">
          <div className="panel panel-tight d-flex flex-wrap align-items-center justify-content-between gap-3 no-print">
            <div className="d-flex align-items-center gap-2 flex-wrap">
              <i className="bi bi-envelope-check text-primary"></i>
              <span className="fw-semibold">EmailJS Notifications</span>
              <Pill tone={emailReady ? 'green' : 'amber'}>{emailReady ? 'Configured' : 'Not configured'}</Pill>
              <span className="small text-muted">
                {emailReady
                  ? `Resident emails active${getAdminAlertEmail() ? ` · Admin inbox: ${getAdminAlertEmail()}` : ''}`
                  : 'Add VITE_EMAILJS_SERVICE_ID, VITE_EMAILJS_TEMPLATE_ID & VITE_EMAILJS_PUBLIC_KEY in .env (see EMAILJS_SETUP.md)'}
              </span>
            </div>
            <div className="d-flex align-items-center gap-2">
              {emailStatus && (
                <span className="small" style={{ color: emailStatus.ok ? 'var(--ok)' : 'var(--bad)' }}>
                  {emailStatus.msg}
                </span>
              )}
              <button type="button" className="btn btn-line btn-sm" onClick={testEmailJs} disabled={testingEmail}>
                {testingEmail ? <span className="spinner-border spinner-border-sm" aria-hidden="true"></span> : <i className="bi bi-send"></i>}
                Send test email
              </button>
            </div>
          </div>

          <div className="row g-3">
            <div className="col-6 col-lg-3">
              <div className="panel stat">
                <span className="stat-label">Document fees collected</span>
                <span className="stat-value">{peso(totalCollected)}</span>
                <span className="stat-sub">{fPayments.length} payment{fPayments.length === 1 ? '' : 's'}</span>
              </div>
            </div>
            <div className="col-6 col-lg-3">
              <div className="panel stat">
                <span className="stat-label">Document requests</span>
                <span className="stat-value">{fRequests.length}</span>
                <span className="stat-sub">{releasedReqs} released{overdueReqs ? ` · ${overdueReqs} overdue` : ''}</span>
              </div>
            </div>
            <div className="col-6 col-lg-3">
              <div className="panel stat">
                <span className="stat-label">Registered residents</span>
                <span className="stat-value">{residents.length}</span>
                <span className="stat-sub">{verifiedResidents} verified · {pendingResidents} pending · {householdCount} dependents</span>
              </div>
            </div>
            <div className="col-6 col-lg-3">
              <div className="panel stat">
                <span className="stat-label">Projects &amp; ledger</span>
                <span className="stat-value">{projects.length}</span>
                <span className="stat-sub">{fBlocks.length} ledger blocks · {openReports} open reports</span>
              </div>
            </div>
          </div>

          <div className="row g-3">
            <div className="col-lg-6">
              <div className="panel h-100">
                <div className="panel-head"><h2>Collections by payment method</h2></div>
                <table className="data-table">
                  <thead><tr><th>Method</th><th className="text-end">Count</th><th className="text-end">Total</th></tr></thead>
                  <tbody>
                    {byMethod.map((m) => (
                      <tr key={m.method}>
                        <td className="fw-medium">{methodLabel[m.method]}</td>
                        <td className="text-end small text-muted">{m.count}</td>
                        <td className="text-end mono">{peso(m.total)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="col-lg-6">
              <div className="panel h-100">
                <div className="panel-head"><h2>Barangay fund balances (overall)</h2></div>
                <table className="data-table">
                  <thead><tr><th>Fund</th><th className="text-end">In</th><th className="text-end">Disbursed</th><th className="text-end">Balance</th></tr></thead>
                  <tbody>
                    {(['general', 'development', 'digital_revenue'] as const).map((f) => {
                      const s = funds.find((x) => x.fund === f)
                      return (
                        <tr key={f}>
                          <td className="fw-medium">{fundLabel[f]}</td>
                          <td className="text-end small mono amount-in">{pesoRound(Number(s?.allocated ?? 0) + Number(s?.collected ?? 0))}</td>
                          <td className="text-end small mono amount-out">{pesoRound(s?.disbursed ?? 0)}</td>
                          <td className="text-end mono fw-semibold">{pesoRound(s?.balance ?? 0)}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          <div className="row g-3">
            <div className="col-lg-7">
              <div className="panel h-100">
                <div className="panel-head"><h2>Requests by document type</h2></div>
                <div className="table-wrap">
                  <table className="data-table">
                    <thead><tr><th>Document</th><th className="text-end">Total</th><th className="text-end">Active</th><th className="text-end">Released</th><th className="text-end">Collected</th></tr></thead>
                    <tbody>
                      {byDoc.map((d) => (
                        <tr key={d.code}>
                          <td className="fw-medium">{d.name}</td>
                          <td className="text-end">{d.total}</td>
                          <td className="text-end small text-muted">{d.pending}</td>
                          <td className="text-end small">{d.released}</td>
                          <td className="text-end mono">{peso(d.revenue)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            <div className="col-lg-5">
              <div className="panel h-100">
                <div className="panel-head"><h2>Residents by purok</h2></div>
                <div className="d-grid gap-2">
                  {byPurok.map((x) => (
                    <div key={x.purok}>
                      <div className="d-flex justify-content-between small mb-1">
                        <span className="fw-medium">{x.purok}</span>
                        <span className="text-muted">{x.count} total ({x.verified} verified)</span>
                      </div>
                      <div className="progress-thin">
                        <span style={{ width: `${Math.round((x.count / maxPurok) * 100)}%` }}></span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === 'logs' && (
        <div className="panel">
          <div className="panel-head flex-wrap gap-2">
            <div className="seg">
              {([
                ['all', 'All'],
                ['request', 'Requests'],
                ['payment', 'Payments'],
                ['verification', 'Account & IDs'],
                ['concern', 'Concerns'],
                ['ledger', 'Ledger'],
                ['dpwh', 'DPWH'],
                ['report', 'Reports'],
              ] as [LogCategory, string][]).map(([k, label]) => (
                <button key={k} type="button" className={logCat === k ? 'active' : ''} onClick={() => setLogCat(k)}>{label}</button>
              ))}
            </div>
            <input
              className="form-control form-control-sm"
              style={{ maxWidth: 260 }}
              placeholder="Search ref, name, event…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>

          {filteredLogs.length === 0 ? (
            <EmptyState icon="bi-journal-text" title="No log entries match this filter" />
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>Date &amp; time</th><th>Type</th><th>Event</th><th>Actor</th><th>Ref</th><th className="text-end">Amount</th></tr></thead>
                <tbody>
                  {logsPager.slice.map((l) => (
                    <tr key={l.id} className={l.link ? 'clickable' : ''} onClick={() => l.link && navigate(l.link)}>
                      <td className="small text-muted" style={{ whiteSpace: 'nowrap' }}>
                        <div>{fmtDateTime(l.at)}</div>
                        <div>{relativeTime(l.at, now)}</div>
                      </td>
                      <td><Pill tone={l.tone}>{l.category}</Pill></td>
                      <td>
                        <div className="fw-medium">{l.title}</div>
                        {l.detail && <div className="small text-muted">{l.detail}</div>}
                      </td>
                      <td className="small">{l.actor}</td>
                      <td className="small mono">{l.reference}</td>
                      <td className={`text-end mono small ${l.amount && l.amount > 0 ? 'amount-in' : l.amount && l.amount < 0 ? 'amount-out' : ''}`}>
                        {l.amount != null ? `${l.amount > 0 ? '+' : ''}${peso(l.amount)}` : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <Pagination page={logsPager.page} totalPages={logsPager.totalPages} total={logsPager.total} onChange={logsPager.setPage} />
            </div>
          )}
        </div>
      )}

      {tab === 'payments' && (
        <div className="panel">
          <div className="panel-head flex-wrap gap-2">
            <h2>All payment receipts ({filteredPayments.length} · {peso(filteredPayments.reduce((s, p) => s + Number(p.amount), 0))})</h2>
            <input
              className="form-control form-control-sm"
              style={{ maxWidth: 260 }}
              placeholder="Search receipt, resident, ref…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          {filteredPayments.length === 0 ? (
            <EmptyState icon="bi-receipt" title="No payments found" />
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>Paid at</th><th>Resident</th><th>Request</th><th>Method</th><th>Receipt ref</th><th className="text-end">Amount</th></tr></thead>
                <tbody>
                  {paymentsPager.slice.map((pay) => {
                    const r = requestMap.get(pay.request_id)
                    return (
                      <tr key={pay.id} className="clickable" onClick={() => navigate(`/admin/requests?open=${pay.request_id}`)}>
                        <td className="small text-muted">{fmtDateTime(pay.created_at)}</td>
                        <td className="small fw-medium">{actorName(pay.payer_id)}</td>
                        <td className="small">
                          <span className="mono">{r?.reference_code ?? '—'}</span> · {r?.document_types?.name ?? 'Document'}
                        </td>
                        <td className="small">{methodLabel[pay.method]}</td>
                        <td className="mono small">{pay.reference_no}</td>
                        <td className="text-end mono fw-semibold amount-in">{peso(pay.amount)}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
              <Pagination page={paymentsPager.page} totalPages={paymentsPager.totalPages} total={paymentsPager.total} onChange={paymentsPager.setPage} />
            </div>
          )}
        </div>
      )}

      {tab === 'catalog' && <DocumentCatalogManager docTypes={docTypes} onSaved={load} />}
      {tab === 'settings' && <BarangaySettingsManager />}
    </>
  )
}

function DocumentCatalogManager({ docTypes, onSaved }: { docTypes: DocumentType[]; onSaved: () => Promise<void> }) {
  const [editing, setEditing] = useState<string | null>(null)
  const [fee, setFee] = useState('')
  const [processingTime, setProcessingTime] = useState('')
  const [description, setDescription] = useState('')
  const [active, setActive] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const startEdit = (d: DocumentType) => {
    setEditing(d.code)
    setFee(String(d.fee))
    setProcessingTime(d.processing_time ?? '')
    setDescription(d.description ?? '')
    setActive(d.active)
    setError('')
  }

  const save = async (code: string) => {
    const numFee = Number(fee)
    if (!Number.isFinite(numFee) || numFee < 0) return setError('Fee must be 0 or higher.')
    setSaving(true)
    setError('')
    const { error: e } = await supabase
      .from('document_types')
      .update({
        fee: numFee,
        processing_time: processingTime.trim() || null,
        description: description.trim() || null,
        active,
      })
      .eq('code', code)
    setSaving(false)
    if (e) return setError(errMsg(e))
    setEditing(null)
    await onSaved()
  }

  return (
    <div className="panel">
      <div className="panel-head">
        <div>
          <h2>Document types &amp; fees</h2>
          <p className="small text-muted mb-0">Changes apply immediately on the public Home page and Resident Request form.</p>
        </div>
      </div>
      {error && <div className="alert alert-danger">{error}</div>}
      <div className="table-wrap">
        <table className="data-table">
          <thead><tr><th>Document</th><th>Processing time</th><th>Fee</th><th>Status</th><th className="text-end">Action</th></tr></thead>
          <tbody>
            {docTypes.map((d) => {
              const isEdit = editing === d.code
              return (
                <tr key={d.code}>
                  <td style={{ minWidth: 240 }}>
                    <div className="fw-medium">{d.name} <span className="mono small text-muted">({d.code})</span></div>
                    {isEdit ? (
                      <input className="form-control form-control-sm mt-1" value={description} onChange={(e) => setDescription(e.target.value)} />
                    ) : (
                      <div className="small text-muted">{d.description}</div>
                    )}
                  </td>
                  <td>
                    {isEdit ? (
                      <input className="form-control form-control-sm" value={processingTime} onChange={(e) => setProcessingTime(e.target.value)} />
                    ) : (
                      <span className="small">{d.processing_time || '—'}</span>
                    )}
                  </td>
                  <td style={{ width: 130 }}>
                    {isEdit ? (
                      <input type="number" min="0" step="1" className="form-control form-control-sm" value={fee} onChange={(e) => setFee(e.target.value)} />
                    ) : (
                      <span className="mono">{Number(d.fee) === 0 ? 'Free' : peso(d.fee)}</span>
                    )}
                  </td>
                  <td>
                    {isEdit ? (
                      <label className="form-check form-switch mb-0 small">
                        <input className="form-check-input" type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
                        <span>{active ? 'Active' : 'Hidden'}</span>
                      </label>
                    ) : (
                      <Pill tone={d.active ? 'green' : 'gray'}>{d.active ? 'Active' : 'Hidden'}</Pill>
                    )}
                  </td>
                  <td className="text-end" style={{ whiteSpace: 'nowrap' }}>
                    {isEdit ? (
                      <div className="d-inline-flex gap-1">
                        <button type="button" className="btn btn-ink btn-sm" onClick={() => save(d.code)} disabled={saving}>Save</button>
                        <button type="button" className="btn btn-line btn-sm" onClick={() => setEditing(null)} disabled={saving}>Cancel</button>
                      </div>
                    ) : (
                      <button type="button" className="btn btn-line btn-sm" onClick={() => startEdit(d)}>Edit</button>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function BarangaySettingsManager() {
  const { settings, dbReady, refresh } = useSettings()
  const [form, setForm] = useState<BarangaySettings>(settings)
  const [syncedDb, setSyncedDb] = useState(dbReady)
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')

  // If SettingsProvider finishes loading from DB after mount, hydrate the form once
  if (dbReady && !syncedDb) {
    setSyncedDb(true)
    setForm(settings)
  }

  const set = <K extends keyof BarangaySettings>(k: K, v: BarangaySettings[K]) => setForm((f) => ({ ...f, [k]: v }))

  const updateFaq = (index: number, patch: Partial<FaqItem>) => {
    setForm((f) => ({
      ...f,
      faqs: f.faqs.map((item, i) => (i === index ? { ...item, ...patch } : item)),
    }))
  }

  const addFaq = () => setForm((f) => ({ ...f, faqs: [...f.faqs, { q: '', a: '' }] }))
  const removeFaq = (index: number) => setForm((f) => ({ ...f, faqs: f.faqs.filter((_, i) => i !== index) }))

  const save = async () => {
    const openH = Math.max(0, Math.min(23, Number(form.open_hour) || 8))
    const closeH = Math.max(1, Math.min(24, Number(form.close_hour) || 17))
    if (openH >= closeH) {
      setErr('Closing hour must be later than opening hour.')
      return
    }
    setSaving(true)
    setMsg('')
    setErr('')
    const cleanFaqs = form.faqs.map((x) => ({ q: x.q.trim(), a: x.a.trim() })).filter((x) => x.q && x.a)
    const { error } = await supabase
      .from('app_settings')
      .update({
        barangay_name: form.barangay_name.trim(),
        hall_address: form.hall_address.trim(),
        office_hours_label: form.office_hours_label.trim(),
        open_hour: openH,
        close_hour: closeH,
        contact_phone: form.contact_phone?.trim() || null,
        contact_email: form.contact_email?.trim() || null,
        captain_name: form.captain_name.trim(),
        secretary_name: form.secretary_name.trim(),
        treasurer_name: form.treasurer_name.trim(),
        faqs: cleanFaqs,
      })
      .eq('id', 1)
    setSaving(false)
    if (error) {
      setErr(errMsg(error))
      return
    }
    setMsg('Settings saved and updated live across OneSitio.')
    await refresh()
  }

  return (
    <div className="d-grid gap-4">
      {!dbReady && (
        <div className="note note-warn">
          <i className="bi bi-exclamation-triangle"></i>
          <span>Run <code>supabase/community_and_settings.sql</code> in Supabase SQL Editor first to persist editable Barangay settings &amp; FAQs.</span>
        </div>
      )}

      <div className="panel">
        <div className="panel-head">
          <div>
            <h2>Barangay Hall details &amp; signatories</h2>
            <p className="small text-muted mb-0">Updates the public Home footer, live Open/Closed hall clock, pickup notices, and official signatories.</p>
          </div>
          <button type="button" className="btn btn-ink btn-sm" onClick={save} disabled={saving}>
            {saving && <span className="spinner-border spinner-border-sm" aria-hidden="true"></span>} Save all settings
          </button>
        </div>

        <div className="row g-3">
          <div className="col-md-6">
            <label className="form-label">Barangay council name</label>
            <input className="form-control" value={form.barangay_name} onChange={(e) => set('barangay_name', e.target.value)} />
          </div>
          <div className="col-md-6">
            <label className="form-label">Barangay Hall address</label>
            <input className="form-control" value={form.hall_address} onChange={(e) => set('hall_address', e.target.value)} />
          </div>
          <div className="col-md-6">
            <label className="form-label">Office hours label</label>
            <input className="form-control" value={form.office_hours_label} onChange={(e) => set('office_hours_label', e.target.value)} />
          </div>
          <div className="col-6 col-md-3">
            <label className="form-label">Opens at (hour 0–23)</label>
            <input type="number" min={0} max={23} className="form-control" value={form.open_hour} onChange={(e) => set('open_hour', Number(e.target.value))} />
          </div>
          <div className="col-6 col-md-3">
            <label className="form-label">Closes at (hour 1–24)</label>
            <input type="number" min={1} max={24} className="form-control" value={form.close_hour} onChange={(e) => set('close_hour', Number(e.target.value))} />
          </div>
          <div className="col-md-6">
            <label className="form-label">Contact phone <span className="text-muted">(optional)</span></label>
            <input className="form-control" value={form.contact_phone ?? ''} onChange={(e) => set('contact_phone', e.target.value)} placeholder="e.g. (044) 766-1234" />
          </div>
          <div className="col-md-6">
            <label className="form-label">Contact email <span className="text-muted">(optional)</span></label>
            <input type="email" className="form-control" value={form.contact_email ?? ''} onChange={(e) => set('contact_email', e.target.value)} placeholder="e.g. brgy.talampas@bustos.gov.ph" />
          </div>
          <div className="col-md-4">
            <label className="form-label">Punong Barangay</label>
            <input className="form-control" value={form.captain_name} onChange={(e) => set('captain_name', e.target.value)} />
          </div>
          <div className="col-md-4">
            <label className="form-label">Barangay Secretary</label>
            <input className="form-control" value={form.secretary_name} onChange={(e) => set('secretary_name', e.target.value)} />
          </div>
          <div className="col-md-4">
            <label className="form-label">Barangay Treasurer</label>
            <input className="form-control" value={form.treasurer_name} onChange={(e) => set('treasurer_name', e.target.value)} />
          </div>
        </div>
      </div>

      <div className="panel">
        <div className="panel-head">
          <div>
            <h2>Home page FAQs ({form.faqs.length})</h2>
            <p className="small text-muted mb-0">Shown dynamically in the FAQ section on the Home page.</p>
          </div>
          <button type="button" className="btn btn-line btn-sm" onClick={addFaq}>
            <i className="bi bi-plus-lg"></i> Add FAQ
          </button>
        </div>

        <div className="d-grid gap-3">
          {form.faqs.map((f, i) => (
            <div key={i} className="p-3 rounded-3 border bg-light">
              <div className="d-flex justify-content-between align-items-center mb-2">
                <span className="small fw-semibold text-muted">FAQ #{i + 1}</span>
                <button type="button" className="linkish small text-danger" onClick={() => removeFaq(i)}>Remove</button>
              </div>
              <input className="form-control form-control-sm mb-2" placeholder="Question" value={f.q} onChange={(e) => updateFaq(i, { q: e.target.value })} />
              <textarea className="form-control form-control-sm" rows={2} placeholder="Answer" value={f.a} onChange={(e) => updateFaq(i, { a: e.target.value })} />
            </div>
          ))}
        </div>

        <div className="d-flex align-items-center gap-3 mt-4 pt-3 border-top">
          <button type="button" className="btn btn-ink" onClick={save} disabled={saving}>
            {saving && <span className="spinner-border spinner-border-sm" aria-hidden="true"></span>} Save all settings
          </button>
          {msg && <span className="small" style={{ color: 'var(--ok)' }}>{msg}</span>}
          {err && <span className="field-error m-0">{err}</span>}
        </div>
      </div>
    </div>
  )
}
