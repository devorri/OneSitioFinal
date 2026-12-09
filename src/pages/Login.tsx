import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { usePageTitle } from '../usePageTitle'
import { homeFor, STAFF_ROLES, useAuth } from '../auth/context'
import { useClock } from '../lib/clock'
import { forgetAccount, getRecentAccounts, rememberAccount, type RecentAccount } from '../lib/recent'
import { fullName } from '../lib/format'
import { flushPendingRegistrationUpload } from '../lib/pendingUpload'
import { useCooldown, useStrikeLockout } from '../lib/rateLimit'
import type { Profile } from '../lib/types'
import SocialButtons from '../components/SocialButtons'
import Avatar from '../components/Avatar'
import { PageLoader } from '../components/ui'
import './Login.css'

type Lang = 'fil' | 'en'
const LANG_KEY = 'onesitio-lang'

function loadLang(): Lang {
  try {
    return localStorage.getItem(LANG_KEY) === 'en' ? 'en' : 'fil'
  } catch {
    return 'fil'
  }
}

function saveLang(lang: Lang) {
  try {
    localStorage.setItem(LANG_KEY, lang)
  } catch {
    /* ignore */
  }
}

const languages: { code: Lang; label: string }[] = [
  { code: 'fil', label: 'Filipino' },
  { code: 'en', label: 'English' },
]

const text = {
  fil: {
    pageTitle: 'Mag-log in • OneSitio',
    eyebrow: 'Mabuhay, Talampas!',
    taglineStart: 'Serbisyong barangay, ',
    taglineBlue: 'nasa kamay',
    taglineRed: 'mo',
    credit: (
      <>
        Hango sa <strong>CADENA Act</strong> (Citizen Access and Disclosure of Expenditures for National Accountability),
        na kilala rin bilang &ldquo;Blockchain the Budget&rdquo; bill &mdash; Senate Bill No. 1506, na pangunahing inakda ni
        Sen. Bam Aquino. Isang proyekto ng mag-aaral; hindi kaanib o inendorso ng Senado o ni Sen. Aquino.
      </>
    ),
    loginTitle: 'Mag-log in sa OneSitio',
    manage: 'Pamahalaan ang mga account',
    done: 'Tapos na',
    residentSub: 'Residente',
    staffSub: 'Barangay Admin',
    dpwhSub: 'DPWH Verifier',
    useAnother: 'Gumamit ng ibang account',
    back: 'Bumalik',
    email: 'Email',
    password: 'Password',
    showPassword: 'Ipakita ang password',
    submit: 'Mag-log in',
    submitting: 'Nagla-log in…',
    or: 'o',
    google: 'Magpatuloy gamit ang Google',
    forgot: 'Nakalimutan ang password?',
    resetSent: 'Nagpadala kami ng reset link at 6-digit code sa iyong email.',
    enterResetCode: 'May 6-digit reset code ka na? Ilagay dito',
    needEmail: 'Ilagay muna ang iyong email sa itaas.',
    errEmpty: 'Ilagay ang iyong email at password.',
    errInvalid: 'Mali ang email o password.',
    errUnconfirmed: 'Hindi pa kumpirmado ang email mo. Tingnan ang iyong inbox.',
    resendConfirm: 'Ipadala muli ang verification email',
    resendSent: 'Nagpadala kami ng bagong verification link sa iyong email.',
    createAccount: 'Gumawa ng bagong account',
    footer: [
      { label: 'Magrehistro', to: '/register' },
      { label: 'Home', to: '/' },
      { label: 'Mga Serbisyo', to: '/#services' },
      { label: 'Subaybayan ang Request', to: '/#tracker' },
      { label: 'Transparency Ledger', to: '/transparency' },
      { label: 'Mga Proyekto', to: '/#projects' },
      { label: 'FAQ', to: '/#faq' },
      { label: 'Data Privacy (RA 10173)', to: '/#faq' },
    ],
  },
  en: {
    pageTitle: 'Log in • OneSitio',
    eyebrow: 'Mabuhay, Talampas!',
    taglineStart: 'Barangay services, ',
    taglineBlue: 'right in your',
    taglineRed: 'hands',
    credit: (
      <>
        Inspired by the <strong>CADENA Act</strong> (Citizen Access and Disclosure of Expenditures for National
        Accountability), also known as the &ldquo;Blockchain the Budget&rdquo; bill &mdash; Senate Bill No. 1506,
        principally authored by Sen. Bam Aquino. A student project; not affiliated with or endorsed by the Senate or
        Sen. Aquino.
      </>
    ),
    loginTitle: 'Log in to OneSitio',
    manage: 'Manage accounts',
    done: 'Done',
    residentSub: 'Resident',
    staffSub: 'Barangay Admin',
    dpwhSub: 'DPWH Verifier',
    useAnother: 'Use another account',
    back: 'Back',
    email: 'Email',
    password: 'Password',
    showPassword: 'Show password',
    submit: 'Log in',
    submitting: 'Logging in…',
    or: 'or',
    google: 'Continue with Google',
    forgot: 'Forgot password?',
    resetSent: 'We sent a password reset link and 6-digit code to your email.',
    enterResetCode: 'Have a 6-digit reset code? Enter it here',
    needEmail: 'Enter your email above first.',
    errEmpty: 'Please enter your email and password.',
    errInvalid: 'Incorrect email or password.',
    errUnconfirmed: 'Your email isn’t confirmed yet. Please check your inbox.',
    resendConfirm: 'Resend verification email',
    resendSent: 'We sent a fresh verification link to your email.',
    createAccount: 'Create new account',
    footer: [
      { label: 'Sign up', to: '/register' },
      { label: 'Home', to: '/' },
      { label: 'Services', to: '/#services' },
      { label: 'Track Request', to: '/#tracker' },
      { label: 'Transparency Ledger', to: '/transparency' },
      { label: 'Projects', to: '/#projects' },
      { label: 'FAQ', to: '/#faq' },
      { label: 'Data Privacy (RA 10173)', to: '/#faq' },
    ],
  },
}

type MsgKey = 'errEmpty' | 'errInvalid' | 'errUnconfirmed' | 'needEmail' | 'resetSent' | 'resendSent'

function PhSun({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 100 100" className={className} aria-hidden="true">
      {Array.from({ length: 8 }, (_, i) => (
        <path key={i} d="M50 4 L55 26 L50 32 L45 26 Z" transform={`rotate(${i * 45} 50 50)`} fill="currentColor" />
      ))}
      <circle cx="50" cy="50" r="17" fill="currentColor" />
    </svg>
  )
}

function PhStar({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path d="M12 2l2.9 6.6 7.1.6-5.4 4.7 1.6 7-6.2-3.8-6.2 3.8 1.6-7L2 9.2l7.1-.6z" fill="currentColor" />
    </svg>
  )
}

export default function Login() {
  const navigate = useNavigate()
  const location = useLocation()
  const { session, profile, loading, primeAuth } = useAuth()
  const { now } = useClock()
  const passwordRef = useRef<HTMLInputElement>(null)

  const [lang, setLang] = useState<Lang>(loadLang)
  const t = text[lang]
  usePageTitle(t.pageTitle)

  useEffect(() => {
    document.documentElement.lang = lang === 'fil' ? 'fil' : 'en'
  }, [lang])

  const [recent, setRecent] = useState<RecentAccount[]>(getRecentAccounts)
  const [view, setView] = useState<'accounts' | 'form'>(() => (getRecentAccounts().length ? 'accounts' : 'form'))
  const [editing, setEditing] = useState(false)

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<MsgKey | string | null>(null)
  const [info, setInfo] = useState<MsgKey | null>(null)
  const [resendingConfirm, setResendingConfirm] = useState(false)
  const resendCd = useCooldown('auth-resend-confirm', 60)
  const loginLock = useStrikeLockout('login-password', 3, 60)

  const from = (location.state as { from?: string } | null)?.from

  if (loading && !submitting) return <PageLoader fullscreen />
  if (session && !submitting) return <Navigate to={from ?? homeFor(profile?.role)} replace />

  const changeLang = (l: Lang) => {
    setLang(l)
    saveLang(l)
  }

  const pick = (acc: RecentAccount) => {
    if (editing) {
      forgetAccount(acc.email)
      const next = getRecentAccounts()
      setRecent(next)
      if (next.length === 0) {
        setEditing(false)
        setView('form')
      }
      return
    }
    setEmail(acc.email)
    setPassword('')
    setError(null)
    setView('form')
    setTimeout(() => passwordRef.current?.focus(), 50)
  }

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault()
    setInfo(null)
    if (loginLock.locked) {
      setError(
        lang === 'fil'
          ? `Hindi namin maproseso ang iyong request ngayon. Masyadong maraming maling password (3/3). Subukan ulit pagkatapos ng ${loginLock.label}.`
          : `We cannot process your request right now. Too many failed password attempts (3/3). Please try again in ${loginLock.label}.`,
      )
      return
    }
    if (!email.trim() || !password) {
      setError('errEmpty')
      return
    }
    setSubmitting(true)
    setError(null)
    // Preload the most likely dashboard chunk while authenticating so navigation doesn't stall on Suspense
    const picked = recent.find((r) => r.email.toLowerCase() === email.trim().toLowerCase())
    if (picked?.staff) void import('./staff/StaffDashboard')
    else if (picked?.role === 'dpwh') void import('./dpwh/DpwhDashboard')
    else void import('./app/Dashboard')

    const { data, error: authError } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
    if (authError || !data.user || !data.session) {
      const errText = authError?.message ?? ''
      if (/not confirmed/i.test(errText)) {
        setError('errUnconfirmed')
      } else {
        const res = loginLock.recordFailure()
        if (res.locked) {
          setError(
            lang === 'fil'
              ? 'Hindi namin maproseso ang iyong request ngayon. 3 sunod-sunod na maling password — subukan ulit pagkatapos ng 1 minuto.'
              : 'We cannot process your request right now. 3 consecutive wrong passwords — please try again in 1 minute.',
          )
        } else {
          const base = /invalid login/i.test(errText) || !errText ? t.errInvalid : errText
          setError(
            lang === 'fil'
              ? `${base} (${res.attemptsLeft} na lang bago mag-1 minutong timeout)`
              : `${base} (${res.attemptsLeft} attempt${res.attemptsLeft === 1 ? '' : 's'} left before 1-minute timeout)`,
          )
        }
      }
      setSubmitting(false)
      return
    }
    loginLock.reset()
    const { data: prof } = await supabase.from('profiles').select('*').eq('id', data.user.id).maybeSingle()
    let fullProf = (prof as Profile | null) ?? null

    // If this resident just confirmed their email after registering in this browser, auto-submit their queued ID & selfie now
    if (fullProf && fullProf.role === 'resident' && fullProf.verification_status === 'unverified' && !fullProf.id_image_path) {
      const flushed = await flushPendingRegistrationUpload(fullProf)
      if (flushed === 'uploaded') {
        const { data: fresh } = await supabase.from('profiles').select('*').eq('id', data.user.id).maybeSingle()
        if (fresh) fullProf = fresh as Profile
      }
    }

    const staff = !!fullProf && (STAFF_ROLES as readonly string[]).includes(fullProf.role)
    const home = homeFor(fullProf?.role)
    // Start loading the exact target chunk immediately if it differed from our guess
    if (staff) void import('./staff/StaffDashboard')
    else if (fullProf?.role === 'dpwh') void import('./dpwh/DpwhDashboard')
    else void import('./app/Dashboard')

    // Prime AuthProvider immediately so RequireStaff/RequireAuth don't flash the fullscreen splash or refetch profiles
    primeAuth(data.session, fullProf)
    rememberAccount({ email: email.trim(), name: fullProf ? fullName(fullProf) || email.trim() : email.trim(), staff, role: fullProf?.role ?? null, avatar: fullProf?.avatar_url ?? null })
    navigate(from ?? home, { replace: true })
  }

  const forgot = () => {
    const q = email.trim() ? `?email=${encodeURIComponent(email.trim())}` : ''
    navigate(`/reset-password${q}`)
  }

  const resendVerification = async () => {
    if (resendCd.active) return
    if (!email.trim()) {
      setInfo('needEmail')
      return
    }
    setResendingConfirm(true)
    const { error: resendErr } = await supabase.auth.resend({
      type: 'signup',
      email: email.trim(),
      options: { emailRedirectTo: `${window.location.origin}/auth/callback` },
    })
    setResendingConfirm(false)
    if (resendErr) {
      setError(resendErr.message)
    } else {
      resendCd.trigger()
      setError(null)
      setInfo('resendSent')
    }
  }

  const msg = (k: MsgKey | string) => (k in t ? (t[k as MsgKey] as string) : k)

  return (
    <div className="os-login">
      <div className="os-login-main">
        {/* LEFT */}
        <section className="os-login-hero">
          <Link to="/" className="os-login-logo" aria-label="OneSitio Home">
            <img src="/images/talampas-logo.png" alt="Barangay Talampas Seal" />
            <span>OneSitio</span>
          </Link>

          <div className="os-collage-wrap" aria-hidden="true">
            <div className="os-hero-figure">
              <div className="os-sunburst"></div>
              <PhStar className="os-star os-star-1" />
              <PhStar className="os-star os-star-2" />
              <PhStar className="os-star os-star-3" />
              <img src="/images/login-hero.webp" alt="" className="os-hero-img" decoding="async" fetchPriority="high" />
            </div>
          </div>

          <div className="os-tagline-wrap">
            <div className="os-eyebrow">
              <PhSun className="os-eyebrow-sun" /> {t.eyebrow}
            </div>
            <h1 className="os-tagline">
              {t.taglineStart}
              <span className="os-accent-blue">{t.taglineBlue}</span> <span className="os-accent-red">{t.taglineRed}</span>.
            </h1>
            <p className="os-credit">{t.credit}</p>
          </div>
        </section>

        {/* RIGHT */}
        <aside className="os-login-panel">
          <div className="os-panel-inner">
            {view === 'accounts' ? (
              <>
                <div className="os-panel-head">
                  <h2>{t.loginTitle}</h2>
                  <button
                    type="button"
                    className={`os-icon-btn ${editing ? 'active' : ''}`}
                    title={editing ? t.done : t.manage}
                    onClick={() => setEditing((v) => !v)}
                  >
                    <i className={`bi ${editing ? 'bi-check-lg' : 'bi-gear-fill'}`}></i>
                  </button>
                </div>

                <ul className="os-profile-list">
                  {recent.map((a) => (
                    <li key={a.email}>
                      <button type="button" className="os-profile-row" onClick={() => pick(a)}>
                        <span className="os-profile-avatar-wrap"><Avatar url={a.avatar} name={a.name} size={60} /></span>
                        <span className="os-profile-text">
                          <span className="os-profile-name">{a.name}</span>
                          <span className="os-profile-sub">{a.role === 'dpwh' ? t.dpwhSub : a.staff ? t.staffSub : t.residentSub} · {a.email}</span>
                        </span>
                        <i className={`bi ${editing ? 'bi-x-circle-fill text-danger' : 'bi-chevron-right'} os-profile-chevron`}></i>
                      </button>
                    </li>
                  ))}
                </ul>

                <button type="button" className="os-btn os-btn-soft" onClick={() => { setEmail(''); setView('form') }}>
                  {t.useAnother}
                </button>
              </>
            ) : (
              <>
                <div className="os-panel-head">
                  {recent.length > 0 && (
                    <button type="button" className="os-icon-btn" title={t.back} onClick={() => setView('accounts')}>
                      <i className="bi bi-arrow-left"></i>
                    </button>
                  )}
                  <h2 className="flex-grow-1">{t.loginTitle}</h2>
                </div>

                {loginLock.locked && (
                  <div className="alert alert-danger py-2 px-3 small d-flex align-items-start gap-2 mb-3" role="alert">
                    <i className="bi bi-exclamation-octagon-fill mt-1 flex-shrink-0"></i>
                    <div>
                      {lang === 'fil' ? (
                        <><strong>Hindi namin maproseso ang iyong request ngayon.</strong> 3 sunod-sunod na maling password. Subukan ulit pagkatapos ng <strong>{loginLock.label}</strong>.</>
                      ) : (
                        <><strong>We cannot process your request right now.</strong> Too many failed password attempts (3/3). Please try again in <strong>{loginLock.label}</strong>.</>
                      )}
                    </div>
                  </div>
                )}
                {error && !loginLock.locked && (
                  <div className="alert alert-danger py-2 px-3 small d-flex align-items-start gap-2 mb-3">
                    <i className="bi bi-exclamation-circle mt-1"></i>
                    <div>
                      <div>{msg(error)}</div>
                      {error === 'errUnconfirmed' && (
                        <button
                          type="button"
                          className="btn btn-link btn-sm p-0 mt-1 text-danger fw-semibold"
                          onClick={resendVerification}
                          disabled={resendingConfirm || resendCd.active}
                        >
                          {resendingConfirm ? 'Sending…' : resendCd.active ? `${t.resendConfirm} (${resendCd.label})` : t.resendConfirm}
                        </button>
                      )}
                    </div>
                  </div>
                )}
                {info && (
                  <div className="alert alert-light border py-2 px-3 small d-flex align-items-start gap-2 mb-3">
                    <i className="bi bi-info-circle mt-1"></i>
                    <div>
                      <div>{msg(info)}</div>
                      {info === 'resetSent' && (
                        <Link
                          to={`/reset-password?email=${encodeURIComponent(email.trim())}`}
                          className="d-inline-block mt-1 fw-semibold"
                        >
                          {t.enterResetCode} &rarr;
                        </Link>
                      )}
                    </div>
                  </div>
                )}

                <form onSubmit={handleLogin}>
                  <input
                    type="email"
                    className="os-input"
                    placeholder={t.email}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    autoComplete="email"
                    required
                  />
                  <div className="os-input-wrap">
                    <input
                      ref={passwordRef}
                      type={showPassword ? 'text' : 'password'}
                      className="os-input"
                      placeholder={t.password}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      autoComplete="current-password"
                      required
                    />
                    <button type="button" className="os-eye" onClick={() => setShowPassword((v) => !v)} title={t.showPassword}>
                      <i className={`bi ${showPassword ? 'bi-eye-slash' : 'bi-eye'}`}></i>
                    </button>
                  </div>

                  <button type="submit" className="os-btn os-btn-primary mt-2" disabled={submitting || loginLock.locked}>
                    {submitting ? (
                      <>
                        <span className="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>
                        {t.submitting}
                      </>
                    ) : loginLock.locked ? (
                      lang === 'fil' ? `Maghintay ng ${loginLock.label}` : `Locked · wait ${loginLock.label}`
                    ) : (
                      t.submit
                    )}
                  </button>
                </form>

                <div className="text-center mt-3">
                  <button type="button" className="os-link-btn" onClick={forgot}>
                    {t.forgot}
                  </button>
                </div>

                <div className="os-divider"><span>{t.or}</span></div>
                <SocialButtons googleLabel={t.google} />
              </>
            )}

            <Link to="/register" className="os-btn os-btn-outline">
              {t.createAccount}
            </Link>
          </div>
        </aside>
      </div>

      <footer className="os-login-footer">
        <div className="os-footer-row">
          {languages.map((l) => (
            <button
              type="button"
              key={l.code}
              className={`os-footer-lang ${lang === l.code ? 'active' : ''}`}
              onClick={() => changeLang(l.code)}
              aria-pressed={lang === l.code}
            >
              {l.label}
            </button>
          ))}
        </div>
        <div className="os-footer-row">
          {t.footer.map((l) => (
            <Link key={l.label} to={l.to}>{l.label}</Link>
          ))}
        </div>
        <div className="os-footer-copy">
          <PhSun className="os-footer-sun" /> OneSitio &copy; {now.getFullYear()} &bull; Sangguniang Barangay ng Talampas, Bustos, Bulacan
        </div>
      </footer>
    </div>
  )
}
