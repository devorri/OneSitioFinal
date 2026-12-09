import { useEffect, useRef, useState, type RefObject } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import Lenis from 'lenis'
import 'lenis/dist/lenis.css'
import { homeFor, useAuth } from '../auth/context'
import { useClock } from '../lib/clock'
import { useSettings } from '../lib/settings'
import DateSimulator from '../components/DateSimulator'

const NAV = [
  { id: 'home', label: 'Home' },
  { id: 'tracker', label: 'Track' },
  { id: 'announcements', label: 'Announcements' },
  { id: 'services', label: 'Services' },
  { id: 'transparency', label: 'Transparency' },
  { id: 'cadena', label: 'CADENA' },
  { id: 'projects', label: 'Projects' },
  { id: 'how', label: 'How it works' },
  { id: 'faq', label: 'FAQ' },
]

/** Buttery mouse-wheel / trackpad scrolling for the public site (touch scrolling stays native). */
function useSmoothScroll() {
  const lenis = useRef<Lenis | null>(null)
  useEffect(() => {
    const l = new Lenis({ autoRaf: true, lerp: 0.09, wheelMultiplier: 1, anchors: false })
    lenis.current = l
    return () => {
      l.destroy()
      lenis.current = null
    }
  }, [])
  return lenis
}

/** Smooth-scrolls to #section on every nav click (React Router doesn't do this on its own). */
function useHashScroll(lenis: RefObject<Lenis | null>) {
  const location = useLocation()
  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      const l = lenis.current
      if (!location.hash) {
        if (l) l.scrollTo(0, { immediate: true })
        else window.scrollTo({ top: 0 })
        return
      }
      const el = document.getElementById(location.hash.slice(1))
      if (!el) return
      if (l) {
        // .screen has scroll-margin-top = header height, so Lenis already stops right under the header
        l.scrollTo(el, { duration: 1.1, easing: (t) => 1 - Math.pow(1 - t, 4) })
      } else {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' })
      }
    })
    return () => cancelAnimationFrame(raf)
  }, [location.pathname, location.hash, location.key, lenis])
}

/** Highlights the nav link of the section currently on screen (home page only). */
function useActiveSection(enabled: boolean) {
  const [active, setActive] = useState<string>('home')
  useEffect(() => {
    if (!enabled) return
    const els = NAV.map((n) => document.getElementById(n.id)).filter(Boolean) as HTMLElement[]
    const obs = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => b.intersectionRatio - a.intersectionRatio)
        if (visible[0]) setActive(visible[0].target.id)
      },
      { rootMargin: '-40% 0px -50% 0px', threshold: [0, 0.25, 0.5, 1] },
    )
    els.forEach((el) => obs.observe(el))
    return () => obs.disconnect()
  }, [enabled])
  return active
}

export default function PublicLayout() {
  const { session, profile } = useAuth()
  const { now } = useClock()
  const { settings } = useSettings()
  const location = useLocation()
  const onHome = location.pathname === '/'
  const [menuOpen, setMenuOpen] = useState(false)

  const lenis = useSmoothScroll()
  useHashScroll(lenis)
  const active = useActiveSection(onHome)

  return (
    <div className="d-flex flex-column min-vh-100">
      <header className="site-header">
        <div className="container site-header-inner">
          <Link to="/#home" className="brand">
            <img src="/images/talampas-logo.png" alt="Barangay Talampas seal" />
            <span>
              <span className="brand-name d-block">OneSitio</span>
              <span className="brand-sub d-none d-sm-block d-xl-none d-xxl-block">Barangay Talampas, Bustos, Bulacan</span>
            </span>
          </Link>

          <nav className={`site-nav ${menuOpen ? 'open' : ''}`} aria-label="Main" onClick={() => setMenuOpen(false)}>
            {NAV.map((n) => (
              <Link key={n.id} to={`/#${n.id}`} className={onHome && active === n.id ? 'active' : ''}>
                {n.label}
              </Link>
            ))}
            <NavLink to="/transparency" className="d-xl-none">Full ledger</NavLink>
          </nav>

          <div className="d-flex align-items-center gap-2 flex-shrink-0">
            <DateSimulator className="d-none d-xxl-inline-flex" />
            {session ? (
              <Link to={homeFor(profile?.role)} className="btn btn-ink btn-sm text-nowrap">
                Open workspace <i className="bi bi-arrow-right"></i>
              </Link>
            ) : (
              <>
                <Link to="/login" className="btn btn-ghost btn-sm text-nowrap">Log in</Link>
                <Link to="/register" className="btn btn-ink btn-sm text-nowrap">Register</Link>
              </>
            )}
            <button
              type="button"
              className="icon-btn nav-toggle"
              aria-label="Menu"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((v) => !v)}
            >
              <i className={`bi ${menuOpen ? 'bi-x-lg' : 'bi-list'}`}></i>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-grow-1">
        <Outlet />
      </main>

      <footer className={`site-footer ${onHome ? 'mt-0' : ''}`}>
        <div className="container">
          <div className="row g-4">
            <div className="col-lg-4">
              <Link to="/#home" className="brand mb-3">
                <img src="/images/talampas-logo.png" alt="" />
                <span className="brand-name">OneSitio</span>
              </Link>
              <p className="mb-0" style={{ maxWidth: 340 }}>
                Online barangay services and a public, tamper-evident record of how Barangay Talampas uses its funds.
              </p>
            </div>
            <div className="col-6 col-lg-2">
              <h4>Services</h4>
              <ul>
                <li><Link to="/#services">Documents</Link></li>
                <li><Link to="/#tracker">Track a request</Link></li>
                <li><Link to="/register">Register</Link></li>
                <li><Link to="/login">Log in</Link></li>
              </ul>
            </div>
            <div className="col-6 col-lg-2">
              <h4>Transparency</h4>
              <ul>
                <li><Link to="/transparency">Public ledger</Link></li>
                <li><Link to="/#projects">Projects</Link></li>
                <li><Link to="/#faq">FAQ</Link></li>
              </ul>
            </div>
            <div className="col-lg-4">
              <h4>Barangay Hall</h4>
              <ul>
                <li>{settings.hall_address}</li>
                <li>{settings.office_hours_label}</li>
                {settings.contact_phone && <li>Tel: {settings.contact_phone}</li>}
                {settings.contact_email && <li>Email: {settings.contact_email}</li>}
              </ul>
            </div>
          </div>
          <div className="footer-bottom">
            <span>© {now.getFullYear()} OneSitio · {settings.barangay_name}</span>
            <span>A student project inspired by the CADENA Act (SB 1506). Not an official government service.</span>
          </div>
        </div>
      </footer>
    </div>
  )
}
