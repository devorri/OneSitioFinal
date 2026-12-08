import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { homeFor, useAuth } from '../auth/context'
import { errMsg } from '../lib/format'
import { PageLoader } from '../components/ui'
import PasswordField from '../components/PasswordField'
import { passwordError } from '../lib/password'

export default function ResetPassword() {
  const { session, profile, loading } = useAuth()
  const navigate = useNavigate()
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  if (loading) return <PageLoader />

  if (!session) {
    return (
      <div className="container py-5 text-center" style={{ maxWidth: 520 }}>
        <h1 className="h4">Reset link expired</h1>
        <p className="text-muted">Request a new link from the login page.</p>
        <Link to="/login" className="btn btn-ink">Back to login</Link>
      </div>
    )
  }

  const save = async (e: FormEvent) => {
    e.preventDefault()
    const pwErr = passwordError(password)
    if (pwErr) return setError(pwErr + '.')
    if (password !== confirm) return setError('Passwords don’t match.')
    setSaving(true)
    const { error: err } = await supabase.auth.updateUser({ password })
    setSaving(false)
    if (err) return setError(errMsg(err))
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
