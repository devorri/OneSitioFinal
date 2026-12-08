import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { homeFor, useAuth } from '../auth/context'
import { clearInitialAuthParams, friendlyAuthError, readCallbackParams, type AuthCallbackParams } from '../lib/authRedirect'
import { errMsg } from '../lib/format'
import { PageLoader } from '../components/ui'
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
  const [cbParams] = useState<AuthCallbackParams>(() => readCallbackParams())
  const urlError = friendlyAuthError(cbParams)
  const needsExchange = !urlError && Boolean(cbParams.tokenHash || cbParams.code || (cbParams.accessToken && cbParams.refreshToken))

  const [exchanging, setExchanging] = useState(needsExchange)
  const [exchangeErr, setExchangeErr] = useState<string | null>(null)
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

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

  if (loading || exchanging) return <PageLoader label="Verifying reset link…" />

  if (urlError || exchangeErr || !session) {
    return (
      <div className="container py-5 text-center" style={{ maxWidth: 520 }}>
        <div className="panel p-4 p-md-5">
          <i className="bi bi-exclamation-circle fs-2 text-danger"></i>
          <h1 className="h4 mt-3">Reset link expired</h1>
          <p className="text-muted small">{urlError || exchangeErr || 'Request a new link from the login page.'}</p>
          <Link to="/login" className="btn btn-ink">Back to login</Link>
        </div>
      </div>
    )
  }

  const save = async (e: FormEvent) => {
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

  return (
    <div className="container py-5" style={{ maxWidth: 460 }}>
      <div className="panel">
        <h1 className="h4 mb-3">Set a new password</h1>
        <form onSubmit={save} className="d-grid gap-3">
          <PasswordField label="New password" value={password} onChange={setPassword} placeholder="e.g. Talampas@2026" showRules />
          <PasswordField label="Confirm password" value={confirm} onChange={setConfirm} placeholder="Type your password again" matchWith={password} />
          {error && <div className="field-error">{error}</div>}
          <button className="btn btn-ink" disabled={saving}>Save password</button>
        </form>
      </div>
    </div>
  )
}
