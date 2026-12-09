import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { useAuth } from '../auth/context'
import { useClock } from '../lib/clock'
import { relativeTime } from '../lib/format'
import { loadDerivedNotifications, notificationIcon } from '../lib/notifications'
import type { AppNotification } from '../lib/types'

export default function NotificationBell({
  variant,
  onActivity,
}: {
  variant: 'resident' | 'staff' | 'dpwh'
  onActivity?: () => void
}) {
  const { profile } = useAuth()
  const { now } = useClock()
  const navigate = useNavigate()

  const [items, setItems] = useState<AppNotification[]>([])
  const [tableReady, setTableReady] = useState(true)
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState<'all' | 'unread'>('all')
  const [toast, setToast] = useState<AppNotification | null>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const toastTimer = useRef<number | null>(null)
  const onActivityRef = useRef(onActivity)

  useEffect(() => {
    onActivityRef.current = onActivity
  }, [onActivity])

  const uid = profile?.id

  const load = useCallback(async () => {
    if (!profile) return
    const { data, error } = await supabase
      .from('notifications')
      .select('*')
      .eq('user_id', profile.id)
      .order('created_at', { ascending: false })
      .limit(40)

    if (error) {
      setTableReady(false)
      setItems(await loadDerivedNotifications(profile, variant))
      return
    }
    setTableReady(true)
    setItems((data as AppNotification[]) ?? [])
  }, [profile, variant])

  useEffect(() => {
    let cancelled = false
    Promise.resolve().then(() => {
      if (!cancelled) load()
    })
    return () => {
      cancelled = true
    }
  }, [load])

  // Realtime subscription for instant push notifications
  useEffect(() => {
    if (!uid) return
    const channel = supabase
      .channel(`onesitio-notif-${uid}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${uid}` },
        (payload) => {
          const incoming = payload.new as AppNotification
          setTableReady(true)
          setItems((prev) => [incoming, ...prev.filter((x) => x.id !== incoming.id)].slice(0, 40))
          setToast(incoming)
          onActivityRef.current?.()
          if (toastTimer.current) window.clearTimeout(toastTimer.current)
          toastTimer.current = window.setTimeout(() => setToast(null), 6000)
        },
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'notifications', filter: `user_id=eq.${uid}` },
        (payload) => {
          const updated = payload.new as AppNotification
          setItems((prev) => prev.map((x) => (x.id === updated.id ? updated : x)))
        },
      )
      .on(
        'postgres_changes',
        { event: 'DELETE', schema: 'public', table: 'notifications', filter: `user_id=eq.${uid}` },
        (payload) => {
          const removedId = (payload.old as { id?: string }).id
          if (removedId) setItems((prev) => prev.filter((x) => x.id !== removedId))
        },
      )
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
      if (toastTimer.current) window.clearTimeout(toastTimer.current)
    }
  }, [uid])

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

  const unreadCount = items.filter((n) => !n.read_at).length
  const visible = tab === 'unread' ? items.filter((n) => !n.read_at) : items

  const markRead = async (n: AppNotification) => {
    if (!n.read_at && tableReady) {
      const ts = now.toISOString()
      setItems((prev) => prev.map((x) => (x.id === n.id ? { ...x, read_at: ts } : x)))
      await supabase.from('notifications').update({ read_at: ts }).eq('id', n.id)
    }
  }

  const openItem = async (n: AppNotification) => {
    await markRead(n)
    setOpen(false)
    setToast(null)
    if (n.link) navigate(n.link.replace(/^\/staff\b/, '/admin'))
  }

  const markAllRead = async () => {
    if (!tableReady || unreadCount === 0) return
    const ts = now.toISOString()
    setItems((prev) => prev.map((x) => (x.read_at ? x : { ...x, read_at: ts })))
    await supabase.rpc('mark_all_notifications_read')
  }

  const clearRead = async () => {
    if (!tableReady || !uid) return
    setItems((prev) => prev.filter((x) => !x.read_at))
    await supabase.from('notifications').delete().eq('user_id', uid).not('read_at', 'is', null)
  }

  return (
    <>
      <div className="notif-wrap" ref={wrapRef}>
        <button
          type="button"
          className={`icon-btn notif-btn ${open ? 'active' : ''}`}
          onClick={() => setOpen((v) => !v)}
          aria-label={`Notifications (${unreadCount} unread)`}
          aria-expanded={open}
          title="Notifications"
        >
          <i className={`bi ${unreadCount > 0 ? 'bi-bell-fill' : 'bi-bell'}`}></i>
          {unreadCount > 0 && <span className="notif-badge">{unreadCount > 99 ? '99+' : unreadCount}</span>}
        </button>

        {open && (
          <div className="popover-panel notif-popover" role="dialog" aria-label="Notifications">
            <div className="popover-head">
              <div className="d-flex align-items-center gap-2">
                <span className="fw-semibold">Notifications</span>
                {unreadCount > 0 && <span className="side-count">{unreadCount}</span>}
              </div>
              <div className="d-flex align-items-center gap-2">
                {tableReady && unreadCount > 0 && (
                  <button type="button" className="linkish small" onClick={markAllRead}>Mark all read</button>
                )}
                {tableReady && items.some((x) => x.read_at) && (
                  <button type="button" className="linkish small text-muted" onClick={clearRead}>Clear read</button>
                )}
              </div>
            </div>

            <div className="d-flex align-items-center justify-content-between mb-2">
              <div className="seg">
                <button type="button" className={tab === 'all' ? 'active' : ''} onClick={() => setTab('all')}>All</button>
                <button type="button" className={tab === 'unread' ? 'active' : ''} onClick={() => setTab('unread')}>Unread ({unreadCount})</button>
              </div>
              <button type="button" className="icon-btn" onClick={load} title="Refresh" aria-label="Refresh notifications">
                <i className="bi bi-arrow-clockwise"></i>
              </button>
            </div>

            <div className="notif-list">
              {visible.length === 0 ? (
                <div className="text-center py-4 text-muted small">
                  <i className="bi bi-bell-slash d-block fs-4 mb-1"></i>
                  {tab === 'unread' ? 'You’re all caught up!' : 'No notifications yet.'}
                </div>
              ) : (
                visible.map((n) => (
                  <button
                    type="button"
                    key={n.id}
                    className={`notif-item ${!n.read_at ? 'unread' : ''}`}
                    onClick={() => openItem(n)}
                  >
                    <span className={`notif-ico tone-${n.tone}`}>
                      <i className={`bi ${notificationIcon[n.kind] ?? 'bi-bell'}`}></i>
                    </span>
                    <span className="notif-body">
                      <span className="notif-title">{n.title}</span>
                      {n.body && <span className="notif-text">{n.body}</span>}
                      <span className="notif-time">{relativeTime(n.created_at, now)}</span>
                    </span>
                    {!n.read_at && <span className="notif-dot" aria-label="Unread"></span>}
                  </button>
                ))
              )}
            </div>

            {!tableReady && (
              <div className="small text-muted mt-2 pt-2 border-top">
                <i className="bi bi-info-circle me-1"></i>
                Showing live alerts. Run <code>supabase/notifications_and_simulation.sql</code> for real-time persistent notifications.
              </div>
            )}
          </div>
        )}
      </div>

      {toast && (
        <div className="notif-toast" role="status" aria-live="polite">
          <button type="button" className="notif-toast-main" onClick={() => openItem(toast)}>
            <span className={`notif-ico tone-${toast.tone}`}>
              <i className={`bi ${notificationIcon[toast.kind] ?? 'bi-bell'}`}></i>
            </span>
            <span className="notif-body">
              <span className="notif-title">{toast.title}</span>
              {toast.body && <span className="notif-text">{toast.body}</span>}
            </span>
          </button>
          <button type="button" className="icon-btn" onClick={() => setToast(null)} aria-label="Dismiss notification">
            <i className="bi bi-x"></i>
          </button>
        </div>
      )}
    </>
  )
}
