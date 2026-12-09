import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { formatOffset, useClock } from '../lib/clock'
import { useSettings } from '../lib/settings'
import { requestStatusMeta, verificationMeta } from '../lib/format'
import type { PaymentStatus, RequestStatus, Verification } from '../lib/types'

/* ---------------------------------------------------------------------
   Skeleton loaders
   --------------------------------------------------------------------- */
export function Skeleton({ w = '100%', h = 14, r, className = '', style }: { w?: number | string; h?: number | string; r?: number | string; className?: string; style?: CSSProperties }) {
  return <span className={`sk ${className}`} style={{ width: w, height: h, borderRadius: r, ...style }} aria-hidden="true" />
}

export function SkeletonStats({ count = 3 }: { count?: number }) {
  return (
    <div className="row g-3 mb-4">
      {Array.from({ length: count }, (_, i) => (
        <div className="col-md-4" key={i}>
          <div className="panel stat">
            <Skeleton w="45%" h={12} />
            <Skeleton w="60%" h={28} className="my-1" />
            <Skeleton w="75%" h={12} />
          </div>
        </div>
      ))}
    </div>
  )
}

export function SkeletonRows({ rows = 5, cols = 5 }: { rows?: number; cols?: number }) {
  return (
    <>
      {Array.from({ length: rows }, (_, r) => (
        <tr key={r} aria-hidden="true">
          {Array.from({ length: cols }, (_, c) => (
            <td key={c}>
              {c === 1 ? (
                <>
                  <Skeleton w="80%" h={13} />
                  <Skeleton w="50%" h={11} className="mt-2" />
                </>
              ) : (
                <Skeleton w={c === 0 ? 36 : '70%'} h={13} />
              )}
            </td>
          ))}
        </tr>
      ))}
    </>
  )
}

export function SkeletonTable({ rows = 6, cols = 5, title = true }: { rows?: number; cols?: number; title?: boolean }) {
  return (
    <div className="panel">
      {title && (
        <div className="d-flex justify-content-between align-items-center mb-3">
          <Skeleton w={140} h={18} />
          <Skeleton w={220} h={30} r={999} />
        </div>
      )}
      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>{Array.from({ length: cols }, (_, i) => <th key={i}><Skeleton w={i === 0 ? 40 : 70} h={10} /></th>)}</tr>
          </thead>
          <tbody>
            <SkeletonRows rows={rows} cols={cols} />
          </tbody>
        </table>
      </div>
    </div>
  )
}

export function SkeletonCards({ count = 4, col = 'col-md-6 col-lg-3', image = false }: { count?: number; col?: string; image?: boolean }) {
  return (
    <>
      {Array.from({ length: count }, (_, i) => (
        <div className={col} key={i}>
          <div className={`panel h-100 ${image ? 'p-0 overflow-hidden' : ''}`}>
            {image && <Skeleton w="100%" h={190} r={0} />}
            <div className={image ? 'p-3' : ''}>
              <Skeleton w="65%" h={18} />
              <Skeleton w="100%" h={12} className="mt-3" />
              <Skeleton w="90%" h={12} className="mt-2" />
              <Skeleton w="55%" h={12} className="mt-2" />
              <div className="d-flex justify-content-between align-items-center mt-4">
                <Skeleton w={70} h={20} />
                <Skeleton w={80} h={30} r={999} />
              </div>
            </div>
          </div>
        </div>
      ))}
    </>
  )
}

/** Generic page skeleton: heading, stat cards, table. */
export function SkeletonPage() {
  return (
    <div className="sk-page" role="status" aria-live="polite">
      <span className="visually-hidden">Loading…</span>
      <div className="page-head">
        <div style={{ flex: 1 }}>
          <Skeleton w="min(320px, 70%)" h={30} />
          <Skeleton w="min(420px, 90%)" h={14} className="mt-2" />
        </div>
        <Skeleton w={170} h={40} r={999} />
      </div>
      <SkeletonStats />
      <SkeletonTable />
    </div>
  )
}

/* ---------------------------------------------------------------------
   Live clock (Philippine Standard Time)
   --------------------------------------------------------------------- */
const PH_TZ = 'Asia/Manila'

function phParts(d: Date, openHour = 8, closeHour = 17) {
  const time = new Intl.DateTimeFormat('en-PH', { timeZone: PH_TZ, hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true }).format(d)
  const shortTime = new Intl.DateTimeFormat('en-PH', { timeZone: PH_TZ, hour: 'numeric', minute: '2-digit', hour12: true }).format(d)
  const date = new Intl.DateTimeFormat('en-PH', { timeZone: PH_TZ, weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }).format(d)
  const shortDate = new Intl.DateTimeFormat('en-PH', { timeZone: PH_TZ, weekday: 'short', month: 'short', day: 'numeric' }).format(d)
  // weekday 0-6 and hour 0-23 in Manila, for the Barangay Hall open/closed badge
  const wd = new Intl.DateTimeFormat('en-US', { timeZone: PH_TZ, weekday: 'short' }).format(d)
  const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: PH_TZ, hour: 'numeric', hourCycle: 'h23' }).format(d))
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(wd)
  const hallOpen = weekday >= 1 && weekday <= 5 && hour >= openHour && hour < closeHour
  return { time, shortTime, date, shortDate, hallOpen }
}

/** variant "text": one plain line with time, date and Barangay Hall status. "chip": compact pill for headers. */
export function LiveClock({ variant = 'chip', className = '' }: { variant?: 'chip' | 'text'; className?: string }) {
  const { now, isSimulated, offsetSeconds } = useClock()
  const { settings } = useSettings()
  const p = phParts(now, settings.open_hour, settings.close_hour)

  if (variant === 'text') {
    return (
      <p className={`clock-text ${className}`}>
        <i className={`bi ${isSimulated ? 'bi-fast-forward-fill' : 'bi-clock'}`}></i> {p.time} · {p.date}{' '}
        <span className={`clock-text-hall ${p.hallOpen ? 'open' : 'closed'}`}>
          · {p.hallOpen ? 'Barangay Hall is open' : 'Barangay Hall is closed'}
        </span>
        {isSimulated && <span className="sim-tag ms-2">SIM {formatOffset(offsetSeconds)}</span>}
      </p>
    )
  }

  return (
    <span className={`clock-chip ${isSimulated ? 'is-sim' : ''} ${className}`} title={`${p.date} · ${p.time} (Philippine Standard Time)`}>
      <i className={`bi ${isSimulated ? 'bi-fast-forward-fill' : 'bi-clock'}`}></i>
      <span className="clock-chip-date">{p.shortDate}</span>
      <span className="clock-chip-time">{p.shortTime}</span>
      {isSimulated && <span className="sim-tag">{formatOffset(offsetSeconds)}</span>}
    </span>
  )
}

/* ---------------------------------------------------------------------
   Splash screen
   --------------------------------------------------------------------- */
export function SplashScreen({ label = 'Inihahanda ang OneSitio…', leaving = false }: { label?: string; leaving?: boolean }) {
  return (
    <div className={`splash ${leaving ? 'splash-leave' : ''}`} role="status" aria-live="polite">
      <div className="splash-art">
        <PhSun className="splash-sun" size={220} />
        <img src="/images/clipart/salakot.webp" alt="" className="splash-salakot" />
      </div>
      <div className="splash-brand">
        <img src="/images/talampas-logo.png" alt="" />
        <span>OneSitio</span>
      </div>
      <div className="splash-sub">Barangay Talampas, Bustos, Bulacan</div>
      <div className="loader-bar"><span></span></div>
      <div className="splash-label">{label}</div>
    </div>
  )
}

/** Shows the splash when the site first opens, for at least `minMs`, then fades it out. */
export function InitialSplash({ minMs = 1800 }: { minMs?: number }) {
  const [phase, setPhase] = useState<'show' | 'leave' | 'done'>('show')
  useEffect(() => {
    const t1 = setTimeout(() => setPhase('leave'), minMs)
    const t2 = setTimeout(() => setPhase('done'), minMs + 500)
    return () => {
      clearTimeout(t1)
      clearTimeout(t2)
    }
  }, [minMs])
  if (phase === 'done') return null
  return <SplashScreen leaving={phase === 'leave'} />
}

/** fullscreen = branded splash (auth checks, sign-in); otherwise a skeleton of the page. */
export function PageLoader({ label, fullscreen = false }: { label?: string; fullscreen?: boolean }) {
  if (fullscreen) return <SplashScreen label={label} />
  return <SkeletonPage />
}

export function Pill({ tone, children }: { tone: string; children: ReactNode }) {
  return <span className={`st st-${tone}`}>{children}</span>
}

export function RequestStatusPill({ status }: { status: RequestStatus }) {
  const m = requestStatusMeta[status]
  return <Pill tone={m.tone}>{m.label}</Pill>
}

export function PaymentPill({ status, fee }: { status: PaymentStatus; fee?: number }) {
  if (status === 'waived' || fee === 0) return <Pill tone="gray">Free</Pill>
  if (status === 'paid') return <Pill tone="green">Paid</Pill>
  if (status === 'cash_pending') return <Pill tone="blue">Cash pending (at Hall)</Pill>
  return <Pill tone="amber">Unpaid</Pill>
}

export function VerificationPill({ status }: { status: Verification }) {
  const m = verificationMeta[status]
  return <Pill tone={m.tone}>{m.label}</Pill>
}

export function EmptyState({ icon = 'bi-inbox', title, text, action }: { icon?: string; title: string; text?: string; action?: ReactNode }) {
  return (
    <div className="empty">
      <i className={`bi ${icon}`}></i>
      <h3>{title}</h3>
      {text && <p className="mb-3">{text}</p>}
      {action}
    </div>
  )
}

export function Modal({
  open,
  onClose,
  title,
  children,
  footer,
  wide,
}: {
  open: boolean
  onClose: () => void
  title: string
  children: ReactNode
  footer?: ReactNode
  wide?: boolean
}) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null
  return (
    <div className="os-modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`os-modal ${wide ? 'os-modal-wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="os-modal-head">
          <h3>{title}</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <i className="bi bi-x-lg"></i>
          </button>
        </div>
        <div className="os-modal-body">{children}</div>
        {footer && <div className="os-modal-foot">{footer}</div>}
      </div>
    </div>
  )
}

/** Red alert shown whenever an anti-spam or lockout request timeout is active. */
export function TimeoutAlert({ label, detail, className = 'mb-3' }: { label: string; detail?: string; className?: string }) {
  return (
    <div className={`alert alert-danger py-2 px-3 small d-flex align-items-start gap-2 ${className}`} role="alert">
      <i className="bi bi-exclamation-octagon-fill mt-1 flex-shrink-0"></i>
      <div>
        <strong>We cannot process your request right now.</strong>{' '}
        {detail ? `${detail} ` : ''}
        Please try again in <strong>{label}</strong>.
      </div>
    </div>
  )
}

/** Philippine flag sun */
export function PhSun({ className, size = 20 }: { className?: string; size?: number }) {
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} className={className} aria-hidden="true">
      {Array.from({ length: 8 }, (_, i) => (
        <path key={i} d="M50 4 L55 26 L50 32 L45 26 Z" transform={`rotate(${i * 45} 50 50)`} fill="currentColor" />
      ))}
      <circle cx="50" cy="50" r="17" fill="currentColor" />
    </svg>
  )
}
