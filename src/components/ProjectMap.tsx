import { useEffect, useMemo, useRef, useState } from 'react'
import { fmtDateTime, peso } from '../lib/format'
import { TALAMPAS_CENTER, escHtml, loadLeaflet, makePinIcon, type LeafletMap } from '../lib/leaflet'
import { distanceM, kindLabel, mapsLink, projectVerificationMeta } from '../lib/projectChecklist'
import type { Project, ProjectFile, ProjectReport } from '../lib/types'

/**
 * Interactive OpenStreetMap / Leaflet verification map for a single project:
 * - Blue marker = Project site coordinates
 * - Dashed 300 m circle = Geotag verification radius
 * - Green markers = Geotagged photos within 300 m (Red if > 300 m away!)
 * - Amber/Red flag markers = Geotagged citizen reports (optional, for Staff/DPWH)
 */
export function ProjectSiteMap({
  project,
  files,
  reports = [],
  height = 340,
}: {
  project: Project
  files: ProjectFile[]
  reports?: ProjectReport[]
  height?: number
}) {
  const elRef = useRef<HTMLDivElement>(null)
  const [error, setError] = useState('')

  const geoPhotos = useMemo(
    () => files.filter((f) => f.category === 'photo' && f.latitude != null && f.longitude != null),
    [files],
  )
  const geoReports = useMemo(
    () => reports.filter((r) => r.latitude != null && r.longitude != null),
    [reports],
  )
  const hasSite = project.latitude != null && project.longitude != null
  const hasAny = hasSite || geoPhotos.length > 0 || geoReports.length > 0

  // Stable primitive signature so parent re-renders (e.g. live clock ticks or ticking checkboxes)
  // never tear down and rebuild the Leaflet map.
  const dataKey = useMemo(
    () =>
      JSON.stringify({
        site: hasSite
          ? [project.id, project.latitude, project.longitude, project.title, project.location, project.budget, project.progress]
          : null,
        photos: geoPhotos.map((f) => [f.id, f.latitude, f.longitude, f.title, f.caption, f.taken_at, f.created_at, f.file_url]),
        reports: geoReports.map((r) => [r.id, r.latitude, r.longitude, r.status, r.reason, r.details]),
      }),
    [hasSite, project.id, project.latitude, project.longitude, project.title, project.location, project.budget, project.progress, geoPhotos, geoReports],
  )

  const latestRef = useRef({ project, hasSite, geoPhotos, geoReports })
  useEffect(() => {
    latestRef.current = { project, hasSite, geoPhotos, geoReports }
  })

  useEffect(() => {
    if (!hasAny || !elRef.current) return
    let map: LeafletMap | null = null
    let cancelled = false

    loadLeaflet()
      .then((L) => {
        if (cancelled || !elRef.current) return
        const { project: p, hasSite: siteOk, geoPhotos: photos, geoReports: rpts } = latestRef.current
        map = L.map(elRef.current, { scrollWheelZoom: false })
        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
          attribution: '&copy; OpenStreetMap contributors',
          maxZoom: 19,
        }).addTo(map)

        const points: [number, number][] = []

        if (siteOk && p.latitude != null && p.longitude != null) {
          const sitePt: [number, number] = [p.latitude, p.longitude]
          points.push(sitePt)

          // 300 m verification ring
          L.circle(sitePt, {
            radius: 300,
            color: '#1f4fb3',
            weight: 1.5,
            dashArray: '6 5',
            fillColor: '#1f4fb3',
            fillOpacity: 0.08,
          }).addTo(map)

          L.marker(sitePt, { icon: makePinIcon(L, '#1f4fb3', 'bi-cone-striped', 34) })
            .addTo(map)
            .bindPopup(
              `<div class="os-map-popup">
                <div class="fw-semibold">${escHtml(p.title)}</div>
                <div class="small text-muted">${escHtml(p.location || 'Project site')}</div>
                <div class="small mt-1">Budget: <b>${escHtml(peso(p.budget))}</b> · ${p.progress}%</div>
                <a class="small d-inline-block mt-1" href="${mapsLink(p.latitude, p.longitude)}" target="_blank" rel="noreferrer">Open in Google Maps</a>
              </div>`,
            )
        }

        for (const f of photos) {
          if (f.latitude == null || f.longitude == null) continue
          const pt: [number, number] = [f.latitude, f.longitude]
          points.push(pt)
          const away =
            siteOk && p.latitude != null && p.longitude != null
              ? Math.round(distanceM(f.latitude, f.longitude, p.latitude, p.longitude))
              : null
          const far = away != null && away > 300
          const color = far ? '#b91c1c' : '#15803d'
          const distText = away == null ? '' : away < 1000 ? `${away} m from site` : `${(away / 1000).toFixed(2)} km from site`
          L.marker(pt, { icon: makePinIcon(L, color, 'bi-camera-fill', 28) })
            .addTo(map)
            .bindPopup(
              `<div class="os-map-popup">
                <a href="${escHtml(f.file_url)}" target="_blank" rel="noreferrer">
                  <img src="${escHtml(f.file_url)}" alt="" class="os-map-thumb" />
                </a>
                <div class="fw-semibold small mt-1">${escHtml(f.title || kindLabel(f.kind))}</div>
                ${f.caption ? `<div class="small text-muted">${escHtml(f.caption)}</div>` : ''}
                ${distText ? `<div class="small ${far ? 'text-danger fw-semibold' : 'text-success'}">${escHtml(distText)}</div>` : ''}
                <div class="small text-muted">${escHtml(fmtDateTime(f.taken_at || f.created_at))}</div>
              </div>`,
              { maxWidth: 240 },
            )
        }

        for (const r of rpts) {
          if (r.latitude == null || r.longitude == null) continue
          const pt: [number, number] = [r.latitude, r.longitude]
          points.push(pt)
          L.marker(pt, { icon: makePinIcon(L, '#d97706', 'bi-flag-fill', 26) })
            .addTo(map)
            .bindPopup(
              `<div class="os-map-popup">
                <div class="fw-semibold small">Citizen report (${escHtml(r.status.replace('_', ' '))})</div>
                <div class="small text-muted">${escHtml(r.reason.replace(/_/g, ' '))}</div>
                <div class="small mt-1">${escHtml(r.details.slice(0, 120))}</div>
              </div>`,
            )
        }

        if (points.length === 1) {
          map.setView(points[0], 16)
        } else if (points.length > 1) {
          map.fitBounds(points, { padding: [36, 36], maxZoom: 17 })
        } else {
          map.setView(TALAMPAS_CENTER, 15)
        }
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Map could not load.')
      })

    return () => {
      cancelled = true
      map?.remove()
    }
  }, [hasAny, dataKey])

  if (!hasAny) {
    return (
      <div className="panel">
        <div className="panel-head"><h2>Site &amp; geotag map</h2></div>
        <p className="small text-muted mb-0">
          No GPS coordinates on this project yet. Add site coordinates in <strong>Edit details</strong> or upload a geotagged photo to plot it on the map.
        </p>
      </div>
    )
  }

  const farCount =
    hasSite && project.latitude != null && project.longitude != null
      ? geoPhotos.filter((f) => distanceM(f.latitude!, f.longitude!, project.latitude!, project.longitude!) > 300).length
      : 0

  return (
    <div className="panel">
      <div className="panel-head flex-wrap gap-2">
        <div>
          <h2>Site &amp; geotagged photo map</h2>
          <p className="small text-muted mb-0">
            {geoPhotos.length} geotagged photo{geoPhotos.length === 1 ? '' : 's'}
            {hasSite ? ' · dashed ring = 300 m site radius' : ''}
            {farCount > 0 ? ` · ${farCount} photo${farCount > 1 ? 's' : ''} outside 300 m!` : ''}
          </p>
        </div>
        {hasSite && project.latitude != null && project.longitude != null && (
          <a href={mapsLink(project.latitude, project.longitude)} target="_blank" rel="noreferrer" className="btn btn-line btn-sm">
            <i className="bi bi-geo-alt"></i> Google Maps
          </a>
        )}
      </div>

      {error ? (
        <div className="note note-warn">{error}</div>
      ) : (
        <div ref={elRef} className="os-map" style={{ height }} />
      )}

      <div className="os-map-legend mt-2">
        {hasSite && <span><i className="os-dot" style={{ background: '#1f4fb3' }} /> Project site (300 m radius)</span>}
        <span><i className="os-dot" style={{ background: '#15803d' }} /> Photo ≤ 300 m</span>
        <span><i className="os-dot" style={{ background: '#b91c1c' }} /> Photo &gt; 300 m away</span>
        {geoReports.length > 0 && <span><i className="os-dot" style={{ background: '#d97706' }} /> Citizen report</span>}
      </div>
    </div>
  )
}

/** Overview map of all barangay projects that have GPS coordinates. */
export function ProjectsOverviewMap({
  projects,
  linkBase = '/projects',
  height = 340,
}: {
  projects: Project[]
  linkBase?: '/projects' | '/admin/projects' | '/dpwh/projects'
  height?: number
}) {
  const elRef = useRef<HTMLDivElement>(null)
  const [error, setError] = useState('')
  const mapped = useMemo(
    () => projects.filter((p) => p.latitude != null && p.longitude != null),
    [projects],
  )

  const dataKey = useMemo(
    () =>
      JSON.stringify(
        mapped.map((p) => [p.id, p.latitude, p.longitude, p.title, p.location, p.budget, p.progress, p.verification_status]),
      ),
    [mapped],
  )

  const mappedRef = useRef(mapped)
  useEffect(() => {
    mappedRef.current = mapped
  })

  useEffect(() => {
    if (!mappedRef.current.length || !elRef.current) return
    let map: LeafletMap | null = null
    let cancelled = false

    const colorFor: Record<Project['verification_status'], string> = {
      verified: '#15803d',
      submitted: '#1f4fb3',
      needs_revision: '#d97706',
      flagged: '#b91c1c',
      draft: '#6b7280',
    }

    loadLeaflet()
      .then((L) => {
        if (cancelled || !elRef.current) return
        const items = mappedRef.current
        map = L.map(elRef.current, { scrollWheelZoom: false })
        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
          attribution: '&copy; OpenStreetMap contributors',
          maxZoom: 19,
        }).addTo(map)

        const points: [number, number][] = []
        for (const p of items) {
          if (p.latitude == null || p.longitude == null) continue
          const pt: [number, number] = [p.latitude, p.longitude]
          points.push(pt)
          const meta = projectVerificationMeta[p.verification_status]
          L.marker(pt, { icon: makePinIcon(L, colorFor[p.verification_status], 'bi-cone-striped', 32) })
            .addTo(map)
            .bindPopup(
              `<div class="os-map-popup">
                <div class="fw-semibold">${escHtml(p.title)}</div>
                <div class="small text-muted">${escHtml(p.location || 'Barangay Talampas')}</div>
                <div class="small mt-1">${escHtml(peso(p.budget))} · ${p.progress}% · <b>${escHtml(meta.label)}</b></div>
                <a class="small fw-semibold d-inline-block mt-1" href="${linkBase}/${escHtml(p.id)}">Inspect project &rarr;</a>
              </div>`,
            )
        }

        if (points.length === 1) map.setView(points[0], 16)
        else map.fitBounds(points, { padding: [36, 36], maxZoom: 16 })
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Map could not load.')
      })

    return () => {
      cancelled = true
      map?.remove()
    }
  }, [dataKey, linkBase])

  if (!mapped.length) return null

  return (
    <div className="panel">
      <div className="panel-head flex-wrap gap-2">
        <div>
          <h2>Barangay Talampas project map</h2>
          <p className="small text-muted mb-0">Click any pin to inspect budget, progress, geotagged photos, and DPWH status.</p>
        </div>
        <div className="os-map-legend">
          <span><i className="os-dot" style={{ background: '#15803d' }} /> DPWH verified</span>
          <span><i className="os-dot" style={{ background: '#1f4fb3' }} /> Awaiting DPWH</span>
          <span><i className="os-dot" style={{ background: '#b91c1c' }} /> Flagged</span>
          <span><i className="os-dot" style={{ background: '#6b7280' }} /> Draft</span>
        </div>
      </div>
      {error ? <div className="note note-warn">{error}</div> : <div ref={elRef} className="os-map" style={{ height }} />}
    </div>
  )
}

/** Compact single-pin map for Community Concerns GPS coordinates. */
export function SinglePinMap({ lat, lng, label, height = 210 }: { lat: number; lng: number; label: string; height?: number }) {
  const elRef = useRef<HTMLDivElement>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!elRef.current) return
    let map: LeafletMap | null = null
    let cancelled = false

    loadLeaflet()
      .then((L) => {
        if (cancelled || !elRef.current) return
        map = L.map(elRef.current, { scrollWheelZoom: false }).setView([lat, lng], 16)
        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
          attribution: '&copy; OpenStreetMap contributors',
          maxZoom: 19,
        }).addTo(map)
        L.marker([lat, lng], { icon: makePinIcon(L, '#b91c1c', 'bi-geo-alt-fill', 30) })
          .addTo(map)
          .bindPopup(`<div class="os-map-popup"><div class="fw-semibold small">${escHtml(label)}</div></div>`)
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Map unavailable')
      })

    return () => {
      cancelled = true
      map?.remove()
    }
  }, [lat, lng, label])

  if (error) return null
  return <div ref={elRef} className="os-map" style={{ height }} />
}
