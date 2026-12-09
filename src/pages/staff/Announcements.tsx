import { useEffect, useState, type FormEvent } from 'react'
import { supabase } from '../../supabaseClient'
import { usePageTitle } from '../../usePageTitle'
import { useClock } from '../../lib/clock'
import { errMsg, fmtDate, fmtDateTime } from '../../lib/format'
import { announcementCategoryMeta } from '../../lib/settings'
import { useRealtimeTables } from '../../lib/realtime'
import type { Announcement, AnnouncementCategory } from '../../lib/types'
import { EmptyState, Modal, PageLoader, Pill } from '../../components/ui'
import { Pagination, usePagination } from '../../components/Pagination'

export default function Announcements() {
  usePageTitle('Announcements • Admin • OneSitio')
  const { now } = useClock()
  const [rows, setRows] = useState<Announcement[] | null>(null)
  const [dbError, setDbError] = useState('')
  const [editing, setEditing] = useState<Announcement | 'new' | null>(null)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    let cancelled = false
    supabase
      .from('announcements')
      .select('*')
      .order('pinned', { ascending: false })
      .order('created_at', { ascending: false })
      .then(({ data, error }) => {
        if (cancelled) return
        if (error) {
          setDbError(errMsg(error))
          setRows([])
        } else {
          setDbError('')
          setRows((data as Announcement[]) ?? [])
        }
      })
    return () => {
      cancelled = true
    }
  }, [reload])

  useRealtimeTables(['announcements'], () => setReload((n) => n + 1))

  const remove = async (a: Announcement) => {
    if (!window.confirm(`Delete announcement "${a.title}"?`)) return
    const { error } = await supabase.from('announcements').delete().eq('id', a.id)
    if (error) return alert(errMsg(error))
    setReload((n) => n + 1)
  }

  const togglePublish = async (a: Announcement) => {
    const { error } = await supabase.from('announcements').update({ published: !a.published }).eq('id', a.id)
    if (error) return alert(errMsg(error))
    setReload((n) => n + 1)
  }

  const pager = usePagination(rows ?? [], 10)

  if (rows === null) return <PageLoader />

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Announcements &amp; advisories</h1>
          <p className="page-sub">Published announcements appear live on the Home page, Resident Dashboard, and Notification Bell.</p>
        </div>
        <button type="button" className="btn btn-ink" onClick={() => setEditing('new')}>
          <i className="bi bi-megaphone"></i> New announcement
        </button>
      </div>

      {dbError && (
        <div className="note note-warn mb-4">
          <i className="bi bi-exclamation-triangle"></i>
          <span>Run <code>supabase/community_and_settings.sql</code> in Supabase SQL Editor to enable announcements. ({dbError})</span>
        </div>
      )}

      <div className="panel">
        {rows.length === 0 ? (
          <EmptyState
            icon="bi-megaphone"
            title="No announcements yet"
            text="Post advisories, flood alerts, health schedules, or barangay assemblies."
            action={<button type="button" className="btn btn-ink btn-sm" onClick={() => setEditing('new')}>Create announcement</button>}
          />
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Announcement</th><th>Category</th><th>Posted</th><th>Visibility</th><th className="text-end">Actions</th></tr></thead>
              <tbody>
                {pager.slice.map((a) => {
                  const meta = announcementCategoryMeta[a.category] ?? announcementCategoryMeta.general
                  const expired = !!a.expires_at && new Date(a.expires_at).getTime() < now.getTime()
                  return (
                    <tr key={a.id}>
                      <td style={{ maxWidth: 420 }}>
                        <div className="fw-medium d-flex align-items-center gap-1 flex-wrap">
                          {a.pinned && <i className="bi bi-pin-angle-fill text-primary" title="Pinned"></i>}
                          <span>{a.title}</span>
                        </div>
                        <div className="small text-muted text-truncate" style={{ maxWidth: 400 }}>{a.body}</div>
                      </td>
                      <td><Pill tone={meta.tone}>{meta.label}</Pill></td>
                      <td className="small text-muted">
                        <div>{fmtDateTime(a.created_at)}</div>
                        {a.expires_at && <div>Expires {fmtDate(a.expires_at)}</div>}
                      </td>
                      <td>
                        {expired ? (
                          <Pill tone="gray">Expired</Pill>
                        ) : a.published ? (
                          <Pill tone="green">Published</Pill>
                        ) : (
                          <Pill tone="amber">Draft</Pill>
                        )}
                      </td>
                      <td className="text-end" style={{ whiteSpace: 'nowrap' }}>
                        <div className="d-inline-flex gap-1">
                          <button type="button" className="btn btn-line btn-sm" onClick={() => setEditing(a)}>Edit</button>
                          <button type="button" className="btn btn-soft btn-sm" onClick={() => togglePublish(a)}>
                            {a.published ? 'Hide' : 'Publish'}
                          </button>
                          <button type="button" className="icon-btn text-danger" onClick={() => remove(a)} title="Delete" aria-label="Delete">
                            <i className="bi bi-trash3"></i>
                          </button>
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

      {editing && (
        <AnnouncementModal
          item={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            setReload((n) => n + 1)
          }}
        />
      )}
    </>
  )
}

function AnnouncementModal({ item, onClose, onSaved }: { item: Announcement | null; onClose: () => void; onSaved: () => void }) {
  const [title, setTitle] = useState(item?.title ?? '')
  const [body, setBody] = useState(item?.body ?? '')
  const [category, setCategory] = useState<AnnouncementCategory>(item?.category ?? 'advisory')
  const [pinned, setPinned] = useState(item?.pinned ?? false)
  const [published, setPublished] = useState(item?.published ?? true)
  const [expiresAt, setExpiresAt] = useState(item?.expires_at ? item.expires_at.slice(0, 10) : '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const save = async (e?: FormEvent) => {
    e?.preventDefault()
    if (!title.trim()) return setError('Title is required.')
    if (body.trim().length < 10) return setError('Write a clear announcement message (at least 10 characters).')
    setSaving(true)
    setError('')
    const row = {
      title: title.trim(),
      body: body.trim(),
      category,
      pinned,
      published,
      expires_at: expiresAt ? `${expiresAt}T23:59:59+08:00` : null,
    }
    const { error: dbErr } = item
      ? await supabase.from('announcements').update(row).eq('id', item.id)
      : await supabase.from('announcements').insert(row)
    setSaving(false)
    if (dbErr) return setError(errMsg(dbErr))
    onSaved()
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={item ? 'Edit announcement' : 'New announcement'}
      footer={
        <>
          <button type="button" className="btn btn-line" onClick={onClose}>Cancel</button>
          <button type="button" className="btn btn-ink" onClick={() => save()} disabled={saving}>
            {saving && <span className="spinner-border spinner-border-sm" aria-hidden="true"></span>}
            {item ? 'Save changes' : 'Publish announcement'}
          </button>
        </>
      }
    >
      <form className="d-grid gap-3" onSubmit={save}>
        <div>
          <label className="form-label">Title</label>
          <input className="form-control" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Scheduled Water Interruption in Purok 4" />
        </div>
        <div className="row g-3">
          <div className="col-md-6">
            <label className="form-label">Category</label>
            <select className="form-select" value={category} onChange={(e) => setCategory(e.target.value as AnnouncementCategory)}>
              {(Object.keys(announcementCategoryMeta) as AnnouncementCategory[]).map((k) => (
                <option key={k} value={k}>{announcementCategoryMeta[k].label}</option>
              ))}
            </select>
          </div>
          <div className="col-md-6">
            <label className="form-label">Expires on <span className="text-muted">(optional)</span></label>
            <input type="date" className="form-control" value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} />
          </div>
        </div>
        <div>
          <label className="form-label">Message</label>
          <textarea className="form-control" rows={4} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Include date, time, affected puroks, and what residents should do." />
        </div>
        <div className="d-flex flex-wrap gap-4">
          <label className="form-check form-switch mb-0">
            <input className="form-check-input" type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} />
            <span className="form-check-label small">Pin to top</span>
          </label>
          <label className="form-check form-switch mb-0">
            <input className="form-check-input" type="checkbox" checked={published} onChange={(e) => setPublished(e.target.checked)} />
            <span className="form-check-label small">Published (notifies all residents)</span>
          </label>
        </div>
        {error && <div className="field-error">{error}</div>}
      </form>
    </Modal>
  )
}
