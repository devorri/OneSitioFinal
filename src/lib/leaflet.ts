// Lightweight on-demand loader for Leaflet 1.9.4 + OpenStreetMap tiles (free, zero API key).

export interface LeafletLayer {
  addTo(map: LeafletMap): this
  bindPopup(html: string, opts?: Record<string, unknown>): this
}

export interface LeafletMap {
  setView(center: [number, number], zoom: number): this
  fitBounds(bounds: [number, number][], opts?: { padding?: [number, number]; maxZoom?: number }): this
  remove(): void
}

export interface LeafletLib {
  map(el: HTMLElement, opts?: Record<string, unknown>): LeafletMap
  tileLayer(url: string, opts?: Record<string, unknown>): LeafletLayer
  marker(latlng: [number, number], opts?: Record<string, unknown>): LeafletLayer
  circle(latlng: [number, number], opts?: Record<string, unknown>): LeafletLayer
  divIcon(opts: Record<string, unknown>): unknown
}

declare global {
  interface Window {
    L?: LeafletLib
  }
}

const LEAFLET_CSS = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css'
const LEAFLET_JS = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js'

let loaderPromise: Promise<LeafletLib> | null = null

export function loadLeaflet(): Promise<LeafletLib> {
  if (typeof window === 'undefined') return Promise.reject(new Error('Browser only'))
  if (window.L) return Promise.resolve(window.L)
  if (loaderPromise) return loaderPromise

  loaderPromise = new Promise<LeafletLib>((resolve, reject) => {
    if (!document.querySelector(`link[href="${LEAFLET_CSS}"]`)) {
      const link = document.createElement('link')
      link.rel = 'stylesheet'
      link.href = LEAFLET_CSS
      document.head.appendChild(link)
    }

    const existing = document.querySelector<HTMLScriptElement>(`script[src="${LEAFLET_JS}"]`)
    if (existing) {
      existing.addEventListener('load', () => (window.L ? resolve(window.L) : reject(new Error('Leaflet failed to load'))))
      existing.addEventListener('error', () => reject(new Error('Could not load Leaflet map library.')))
      return
    }

    const script = document.createElement('script')
    script.src = LEAFLET_JS
    script.async = true
    script.onload = () => (window.L ? resolve(window.L) : reject(new Error('Leaflet unavailable')))
    script.onerror = () => {
      loaderPromise = null
      reject(new Error('Could not load OpenStreetMap / Leaflet. Check your internet connection.'))
    }
    document.head.appendChild(script)
  })

  return loaderPromise
}

export const TALAMPAS_CENTER: [number, number] = [14.9571, 120.9183]

export function escHtml(s: string | null | undefined): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function makePinIcon(L: LeafletLib, color: string, iconClass: string, size = 30) {
  return L.divIcon({
    className: 'os-map-pin-wrap',
    html: `<div class="os-map-pin" style="background:${color};width:${size}px;height:${size}px;"><i class="bi ${iconClass}"></i></div>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    popupAnchor: [0, -size / 2],
  })
}
