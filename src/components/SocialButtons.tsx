import { useState } from 'react'
import { signInWithProvider, type OAuthProvider } from '../lib/oauth'
import { errMsg } from '../lib/format'

export default function SocialButtons({ googleLabel }: { googleLabel: string }) {
  const [busy, setBusy] = useState<OAuthProvider | null>(null)
  const [error, setError] = useState('')

  const go = async (p: OAuthProvider) => {
    setError('')
    setBusy(p)
    try {
      await signInWithProvider(p) // browser redirects away on success
    } catch (e) {
      setError(errMsg(e))
      setBusy(null)
    }
  }

  return (
    <div className="d-grid gap-2">
      <button type="button" className="btn btn-line social-btn" onClick={() => go('google')} disabled={!!busy}>
        {busy === 'google' ? <span className="spinner-border spinner-border-sm" aria-hidden="true"></span> : <i className="bi bi-google" style={{ color: '#4285F4' }}></i>}
        {googleLabel}
      </button>
      {error && <div className="field-error text-center">{error}</div>}
    </div>
  )
}
