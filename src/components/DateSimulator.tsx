import { useEffect, useRef, useState } from 'react'
import { useAuth } from '../auth/context'
import { formatOffset, useClock } from '../lib/clock'

const PH_TZ = 'Asia/Manila'

function toManilaInputValue(d: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: PH_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(d)
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '00'
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}`
}

/** Computes next Monday 9:00 AM or Saturday 8:00 PM in Manila time relative to base date. */
function presetDate(base: Date, kind: 'open' | 'closed'): Date {
  const iso = toManilaInputValue(base).slice(0, 10)
  const [y, m, d] = iso.split('-').map(Number)
  const target = new Date(`${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}T${kind === 'open' ? '09:00:00' : '20:00:00'}+08:00`)
  const wd = new Intl.DateTimeFormat('en-US', { timeZone: PH_TZ, weekday: 'short' }).format(target)
  const idx = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(wd)
  if (kind === 'open') {
    const addDays = idx === 0 ? 1 : idx === 6 ? 2 : 0
    target.setDate(target.getDate() + addDays)
  } else {
    const addDays = (6 - idx + 7) % 7
    target.setDate(target.getDate() + addDays)
  }
  return target
}

export default function DateSimulator({ className = '' }: { className?: string }) {
  const { now, offsetSeconds, isSimulated, syncMode, dbReady, busy, error, jumpBy, jumpTo, reset } = useClock()
  const { isStaff, isDpwh } = useAuth()
  const [open, setOpen] = useState(false)
  const [customVal, setCustomVal] = useState('')
  const wrapRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  const toggle = () => {
    setOpen((v) => {
      const next = !v
      if (next) setCustomVal(toManilaInputValue(now))
      return next
    })
  }

  const applyCustom = async () => {
    if (!customVal) return
    const parsed = new Date(`${customVal}:00+08:00`)
    if (!Number.isNaN(parsed.getTime())) {
      await jumpTo(parsed)
    }
  }

  const shortDate = new Intl.DateTimeFormat('en-PH', { timeZone: PH_TZ, weekday: 'short', month: 'short', day: 'numeric', year: isSimulated ? 'numeric' : undefined }).format(now)
  const shortTime = new Intl.DateTimeFormat('en-PH', { timeZone: PH_TZ, hour: 'numeric', minute: '2-digit', hour12: true }).format(now)
  const fullDisplay = new Intl.DateTimeFormat('en-PH', {
    timeZone: PH_TZ,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  }).format(now)

  const canGlobal = (isStaff || isDpwh) && dbReady

  return (
    <div className={`sim-wrap ${className}`} ref={wrapRef}>
      <button
        type="button"
        className={`clock-chip clock-chip-btn ${isSimulated ? 'is-sim' : ''}`}
        onClick={toggle}
        aria-expanded={open}
        title="Click to open Date & Time Simulator"
      >
        <i className={`bi ${isSimulated ? 'bi-fast-forward-fill' : 'bi-clock'}`}></i>
        <span className="clock-chip-date">{shortDate}</span>
        <span className="clock-chip-time">{shortTime}</span>
        {isSimulated && <span className="sim-tag">{formatOffset(offsetSeconds)}</span>}
      </button>

      {open && (
        <div className="popover-panel sim-popover" role="dialog" aria-label="Date simulation">
          <div className="popover-head">
            <div>
              <div className="fw-semibold d-flex align-items-center gap-2">
                <i className="bi bi-calendar-range text-primary"></i>
                Date &amp; Time Simulator
              </div>
              <div className="small text-muted">Jump dates to test deadlines, ages, and workflows immediately.</div>
            </div>
            {isSimulated && (
              <button type="button" className="btn btn-danger-line btn-sm" onClick={reset} disabled={busy}>
                <i className="bi bi-arrow-counterclockwise"></i> Reset
              </button>
            )}
          </div>

          <div className={`sim-current ${isSimulated ? 'is-sim' : ''}`}>
            <div className="small text-muted d-flex justify-content-between align-items-center">
              <span>{isSimulated ? `Simulated time (${formatOffset(offsetSeconds)})` : 'Live Philippine Standard Time'}</span>
              <span className={`sim-scope ${syncMode === 'global' ? 'global' : ''}`}>
                {canGlobal ? 'DB synced (all users)' : syncMode === 'global' ? 'Synced from admin' : 'Browser preview'}
              </span>
            </div>
            <div className="fw-semibold mono mt-1">{fullDisplay}</div>
          </div>

          <div className="sim-section">
            <div className="sim-label">Quick jump forward</div>
            <div className="sim-grid">
              <button type="button" className="btn btn-line btn-sm" disabled={busy} onClick={() => jumpBy({ hours: 1 })}>+1 hr</button>
              <button type="button" className="btn btn-line btn-sm" disabled={busy} onClick={() => jumpBy({ hours: 6 })}>+6 hrs</button>
              <button type="button" className="btn btn-line btn-sm" disabled={busy} onClick={() => jumpBy({ days: 1 })}>+1 day</button>
              <button type="button" className="btn btn-line btn-sm" disabled={busy} onClick={() => jumpBy({ days: 3 })}>+3 days</button>
              <button type="button" className="btn btn-line btn-sm" disabled={busy} onClick={() => jumpBy({ days: 7 })}>+1 week</button>
              <button type="button" className="btn btn-line btn-sm" disabled={busy} onClick={() => jumpBy({ months: 1 })}>+1 month</button>
              <button type="button" className="btn btn-line btn-sm" disabled={busy} onClick={() => jumpBy({ years: 1 })}>+1 year</button>
              <button type="button" className="btn btn-line btn-sm" disabled={busy} onClick={() => jumpBy({ days: -1 })}>−1 day</button>
            </div>
          </div>

          <div className="sim-section">
            <div className="sim-label">Barangay Hall hours presets</div>
            <div className="d-flex gap-2">
              <button type="button" className="btn btn-soft btn-sm flex-grow-1" disabled={busy} onClick={() => jumpTo(presetDate(now, 'open'))}>
                <i className="bi bi-sun"></i> Open (Mon–Fri 9 AM)
              </button>
              <button type="button" className="btn btn-soft btn-sm flex-grow-1" disabled={busy} onClick={() => jumpTo(presetDate(now, 'closed'))}>
                <i className="bi bi-moon-stars"></i> Closed (Sat 8 PM)
              </button>
            </div>
          </div>

          <div className="sim-section">
            <div className="sim-label">Jump to exact date &amp; time (PHT)</div>
            <div className="d-flex gap-2">
              <input
                type="datetime-local"
                className="form-control form-control-sm"
                value={customVal}
                onChange={(e) => setCustomVal(e.target.value)}
              />
              <button type="button" className="btn btn-ink btn-sm" disabled={busy || !customVal} onClick={applyCustom}>
                Jump
              </button>
            </div>
          </div>

          {error && <div className="field-error mt-2">{error}</div>}
          {!dbReady && (
            <div className="small text-muted mt-2 pt-2 border-top">
              <i className="bi bi-info-circle me-1"></i>
              Run <code>supabase/notifications_and_simulation.sql</code> so simulated dates also stamp new DB records &amp; sync across tabs.
            </div>
          )}
        </div>
      )}
    </div>
  )
}
