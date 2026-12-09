import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { homeFor, useAuth } from '../auth/context'
import { clearInitialAuthParams, friendlyAuthError, readCallbackParams, type AuthCallbackParams } from '../lib/authRedirect'
import { errMsg } from '../lib/format'
import { useCooldown } from '../lib/rateLimit'
import { PageLoader, TimeoutAlert } from '../components/ui'
import PasswordField from '../components/PasswordField'
import { passwordError } from '../lib/password'

const recoveryPromises = new Map<string, Promise<string | null>>()

function ensureRecoverySession(params: AuthCallbackParams): Promise<string | null> {
  const key = params.tokenHash
    ? `rec-otp:${params.tokenHash}`
    : params.code
      ? `rec-code:${params.code}`
      : params.accessToken
        ? `rec-hash:${params.accessToken.slice(0, 24)}`
        : ''
  if (!key) return Promise.resolve(null)

  const existing = recoveryPromises.get(key)
  if (existing) return existing

  const task = (async (): Promise<string | null> => {
    try {
      if (params.tokenHash) {
        const { error } = await supabase.auth.verifyOtp({ token_hash: params.tokenHash, type: 'recovery' })
        if (error) return error.message
        window.history.replaceState({}, '', '/reset-password')
        return null
      }
      if (params.code) {
        const stillInUrl = new URLSearchParams(window.location.search).has('code')
        const { data: cur } = await supabase.auth.getSession()
        if (stillInUrl || !cur.session) {
          const { error } = await supabase.auth.exchangeCodeForSession(params.code)
          if (error) return error.message
        }
        window.history.replaceState({}, '', '/reset-password')
        return null
      }
      if (params.accessToken && params.refreshToken) {
        const stillInHash = window.location.hash.includes('access_token=')
        const { data: cur } = await supabase.auth.getSession()
        if (stillInHash || !cur.session) {
          const { error } = await supabase.auth.setSession({
            access_token: params.accessToken,
            refresh_token: params.refreshToken,
          })
          if (error) return error.message
        }
        if (window.location.hash) window.history.replaceState({}, '', '/reset-password')
      }
      return null
    } catch (e) {
      return errMsg(e)
    }
  })()

  recoveryPromises.set(key, task)
  return task
}

export default function ResetPassword() {
  const { session, profile, loading, clearRecovery } = useAuth()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const [cbParams] = useState<AuthCallbackParams>(() => readCallbackParams())
  const urlError = friendlyAuthError(cbParams)
  const needsExchange = !urlError && Boolean(cbParams.tokenHash || cbParams.code || (cbParams.accessToken && cbParams.refreshToken))

  const [exchanging, setExchanging] = useState(needsExchange)
  const [exchangeErr, setExchangeErr] = useState<string | null>(null)

  // Primary: 15-min EmailJS OTP via Edge Function
  const [otpEmail, setOtpEmail] = useState(() => searchParams.get('email') ?? '')
  const [otpCode, setOtpCode] = useState('')
  const [sendingCode, setSendingCode] = useState(false)
  const [otpExpiresAt, setOtpExpiresAt] = useState<number | null>(null)
  const [tick, setTick] = useState(() => Date.now())
  const [codeSentNote, setCodeSentNote] = useState('')
  const otpCd = useCooldown('reset-send-otp', 60)

  // Fallback: Supabase Auth reset email link
  const [sendingFallback, setSendingFallback] = useState(false)
  const [fallbackSentNote, setFallbackSentNote] = useState('')
  const fallbackCd = useCooldown('reset-supabase-link', 60)

  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    clearInitialAuthParams()
    if (urlError && (window.location.search || window.location.hash)) {
      window.history.replaceState({}, '', '/reset-password')
    }
  }, [urlError])

  useEffect(() => {
    if (!needsExchange) return
    let cancelled = false
    ensureRecoverySession(cbParams).then((err) => {
      if (cancelled) return
      if (err) setExchangeErr(err)
      setExchanging(false)
    })
    return () => {
      cancelled = true
    }
  }, [cbParams, needsExchange])

  useEffect(() => {
    if (!otpExpiresAt) return
    const t = window.setInterval(() => setTick(Date.now()), 1000)
    return () => window.clearInterval(t)
  }, [otpExpiresAt])

  if (loading || exchanging) return <PageLoader label="Verifying reset link…" />

  const msLeft = otpExpiresAt ? Math.max(0, otpExpiresAt - tick) : 0
  const expired = otpExpiresAt !== null && msLeft <= 0
  const mm = String(Math.floor(msLeft / 60000)).padStart(2, '0')
  const ss = String(Math.floor((msLeft % 60000) / 1000)).padStart(2, '0')

  const sendOtpCode = async () => {
    if (otpCd.active) return
    setError('')
    setCodeSentNote('')
    const trimmed = otpEmail.trim()
    if (!trimmed) return setError('Enter your registered email address first.')
    setSendingCode(true)
    try {
      const { data, error: fnErr } = await supabase.functions.invoke('forgot-password-otp', {
        body: { action: 'request', email: trimmed },
      })
      if (fnErr || (data && typeof data === 'object' && 'error' in data && data.error)) {
        const msg =
          (data && typeof data === 'object' && 'error' in data && typeof data.error === 'string' && data.error) ||
          'OTP service is unavailable right now. Click “Didn’t receive the OTP?” below to send a Supabase reset link instead.'
        setError(msg)
        return
      }
      otpCd.trigger()
      const exp =
        data && typeof data === 'object' && 'expires_at' in data && typeof data.expires_at === 'string'
          ? new Date(data.expires_at).getTime()
          : Date.now() + 15 * 60_000
      setOtpExpiresAt(exp)
      setTick(Date.now())
      setCodeSentNote(`Sent a 6-digit OTP to ${trimmed} (valid for 15 minutes). Check your inbox and Spam folder.`)
    } catch {
      setError('Could not send OTP right now. Click “Didn’t receive the OTP?” below to send a Supabase reset link instead.')
    } finally {
      setSendingCode(false)
    }
  }

  const sendSupabaseResetLink = async () => {
    if (fallbackCd.active) return
    setError('')
    setFallbackSentNote('')
    const trimmed = otpEmail.trim()
    if (!trimmed) return setError('Enter your registered email address above first.')
    setSendingFallback(true)
    const { error: sendErr } = await supabase.auth.resetPasswordForEmail(trimmed, {
      redirectTo: `${window.location.origin}/reset-password`,
    })
    setSendingFallback(false)
    if (sendErr) return setError(errMsg(sendErr))
    fallbackCd.trigger()
    setFallbackSentNote(`Sent a Supabase password reset link to ${trimmed}. Open your inbox and click the link to set your new password.`)
  }

  const saveWithOtp = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    const trimmed = otpEmail.trim()
    const token = otpCode.trim()
    if (!trimmed) return setError('Enter your email address.')
    if (!/^\d{6,8}$/.test(token)) return setError('Enter the 6-digit code from your email.')
    const pwErr = passwordError(password)
    if (pwErr) return setError(pwErr + '.')
    if (password !== confirm) return setError('Passwords don’t match.')

    setSaving(true)
    try {
      // 1) Try our 15-min EmailJS OTP Edge Function first
      const { data, error: fnErr } = await supabase.functions.invoke('forgot-password-otp', {
        body: { action: 'verify', email: trimmed, code: token, password },
      })
      if (!fnErr && data && typeof data === 'object' && 'ok' in data && data.ok) {
        clearRecovery()
        clearInitialAuthParams()
        navigate('/login', { replace: true })
        return
      }
      // If the Edge Function returned a specific validation error (wrong code / expired), surface it —
      // unless the user entered a Supabase Auth recovery OTP, so fall back to verifyOtp when applicable.
      const serverErr =
        data && typeof data === 'object' && 'error' in data && typeof data.error === 'string' ? data.error : null

      const { error: verErr } = await supabase.auth.verifyOtp({ email: trimmed, token, type: 'recovery' })
      if (verErr) {
        setError(serverErr || errMsg(verErr))
        return
      }
      const { error: upErr } = await supabase.auth.updateUser({ password })
      if (upErr) {
        setError(errMsg(upErr))
        return
      }
      clearRecovery()
      clearInitialAuthParams()
      navigate('/login', { replace: true })
    } finally {
      setSaving(false)
    }
  }

  const saveWithSession = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    const pwErr = passwordError(password)
    if (pwErr) return setError(pwErr + '.')
    if (password !== confirm) return setError('Passwords don’t match.')
    setSaving(true)
    const { error: err } = await supabase.auth.updateUser({ password })
    setSaving(false)
    if (err) return setError(errMsg(err))
    clearRecovery()
    clearInitialAuthParams()
    navigate(homeFor(profile?.role), { replace: true })
  }

  // Logged-out password reset: primary 15-min Email OTP + fallback Supabase reset link
  if (!session) {
    return (
      <div className="container py-5" style={{ maxWidth: 480 }}>
        <div className="panel">
          <div className="d-flex justify-content-between align-items-baseline gap-2 mb-1">
            <h1 className="h4 mb-0">Reset password</h1>
            <span className="small text-muted">15-min Email OTP</span>
          </div>
          <p className="small text-muted mb-3">
            Enter your email to get a 6-digit OTP code (valid for 15 minutes), then set a new password.
          </p>

          {(otpCd.active || fallbackCd.active) && (
            <TimeoutAlert
              label={otpCd.active ? otpCd.label : fallbackCd.label}
              detail="Request timeout active to prevent duplicate reset emails."
            />
          )}

          {(urlError || exchangeErr) && (
            <div className="note note-warn py-2 mb-3">
              <i className="bi bi-exclamation-triangle"></i>
              <span className="small">{urlError || exchangeErr} — request a new OTP or reset link below.</span>
            </div>
          )}

          <form onSubmit={saveWithOtp} className="d-grid gap-3">
            <div>
              <label className="form-label">Email</label>
              <div className="input-group">
                <input
                  type="email"
                  className="form-control"
                  placeholder="you@gmail.com"
                  value={otpEmail}
                  onChange={(e) => setOtpEmail(e.target.value)}
                  required
                />
                <button type="button" className="btn btn-line" onClick={sendOtpCode} disabled={sendingCode || otpCd.active}>
                  {sendingCode ? 'Sending…' : otpCd.active ? `Wait ${otpCd.label}` : 'Send OTP'}
                </button>
              </div>
              {codeSentNote && (
                <div className="small mt-1 d-flex justify-content-between align-items-center gap-2" style={{ color: 'var(--ok)' }}>
                  <span>{codeSentNote}</span>
                  {otpExpiresAt !== null && (
                    <span className={`mono fw-semibold flex-shrink-0 ${expired ? 'text-danger' : ''}`}>
                      {expired ? 'Expired' : `${mm}:${ss}`}
                    </span>
                  )}
                </div>
              )}
            </div>

            <div>
              <label className="form-label">6-digit OTP code</label>
              <input
                className="form-control mono"
                inputMode="numeric"
                maxLength={8}
                placeholder="e.g. 482910"
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 8))}
                required
              />
            </div>

            <PasswordField label="New password" value={password} onChange={setPassword} placeholder="e.g. Talampas@2026" showRules />
            <PasswordField label="Confirm password" value={confirm} onChange={setConfirm} placeholder="Type your password again" matchWith={password} />

            {error && <div className="field-error">{error}</div>}
            <button className="btn btn-ink" disabled={saving || expired}>
              {saving && <span className="spinner-border spinner-border-sm" aria-hidden="true"></span>}
              Verify OTP &amp; reset password
            </button>
          </form>

          <hr className="my-3" />

          <div className="text-center small">
            <span className="text-muted">Didn’t receive the OTP? </span>
            <button
              type="button"
              className="linkish fw-semibold"
              onClick={sendSupabaseResetLink}
              disabled={sendingFallback || fallbackCd.active}
            >
              {sendingFallback
                ? 'Sending reset link…'
                : fallbackCd.active
                  ? `Reset link sent (wait ${fallbackCd.label})`
                  : 'Click here to reset password via email link'}
            </button>
            {fallbackSentNote && (
              <div className="note note-ok text-start py-2 mt-2">
                <i className="bi bi-envelope-check"></i>
                <span className="small">{fallbackSentNote}</span>
              </div>
            )}
          </div>

          <div className="text-center mt-3">
            <Link
              to="/login"
              className="small text-muted"
              onClick={() => {
                clearRecovery()
                clearInitialAuthParams()
              }}
            >
              Back to login
            </Link>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="container py-5" style={{ maxWidth: 460 }}>
      <div className="panel">
        <h1 className="h4 mb-3">Set a new password</h1>
        <form onSubmit={saveWithSession} className="d-grid gap-3">
          <PasswordField label="New password" value={password} onChange={setPassword} placeholder="e.g. Talampas@2026" showRules />
          <PasswordField label="Confirm password" value={confirm} onChange={setConfirm} placeholder="Type your password again" matchWith={password} />
          {error && <div className="field-error">{error}</div>}
          <button className="btn btn-ink" disabled={saving}>Save password</button>
        </form>
      </div>
    </div>
  )
}
