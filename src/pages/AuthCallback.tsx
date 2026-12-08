import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import type { EmailOtpType } from '@supabase/supabase-js'
import { supabase } from '../supabaseClient'
import { homeFor, profileIncomplete, STAFF_ROLES, useAuth } from '../auth/context'
import { clearInitialAuthParams, friendlyAuthError, readCallbackParams, type AuthCallbackParams } from '../lib/authRedirect'
import { clearPendingUpload, loadPendingUpload } from '../lib/pendingUpload'
import { uploadResidentFile } from '../lib/storage'
import { sendAdminEmail, sendEmailNotification } from '../lib/emailjs'
import { rememberAccount } from '../lib/recent'
import { errMsg, fullName } from '../lib/format'
import { PageLoader } from '../components/ui'

const VALID_OTP_TYPES = new Set<EmailOtpType>(['signup', 'email', 'recovery', 'invite', 'magiclink', 'email_change'])

/** Deduplicates single-use token verification across React StrictMode double-mounts. */
const tokenPromises = new Map<string, Promise<string | null>>()

function runTokenExchange(params: AuthCallbackParams): Promise<string | null> {
  const key = params.tokenHash
    ? `otp:${params.tokenHash}:${params.type ?? 'email'}`
    : params.code
      ? `code:${params.code}`
      : params.accessToken
        ? `hash:${params.accessToken.slice(0, 24)}`
        : ''

  if (!key) return Promise.resolve(null)

  const existing = tokenPromises.get(key)
  if (existing) return existing

  const task = (async (): Promise<string | null> => {
    try {
      if (params.tokenHash) {
        const otpType: EmailOtpType =
          params.type && VALID_OTP_TYPES.has(params.type as EmailOtpType)
            ? (params.type as EmailOtpType)
            : 'email'
        const { error } = await supabase.auth.verifyOtp({
          token_hash: params.tokenHash,
          type: otpType,
        })
        if (error) return error.message
        window.history.replaceState({}, '', '/auth/callback')
        return null
      }

      if (params.code) {
        const stillInUrl = new URLSearchParams(window.location.search).has('code')
        const { data: cur } = await supabase.auth.getSession()
        if (stillInUrl || !cur.session) {
          const { error } = await supabase.auth.exchangeCodeForSession(params.code)
          if (error) {
            if (/verifier|pkce/i.test(error.message)) {
              return 'This link was opened in a different browser or device than where you signed up. If your email is already confirmed, you can log in directly — or request a fresh link below.'
            }
            return error.message
          }
        }
        window.history.replaceState({}, '', '/auth/callback')
        return null
      }

      if (params.accessToken && params.refreshToken) {
        // GoTrue detectSessionInUrl clears window.location.hash after consuming tokens;
        // if tokens are still in the hash (or no session exists yet), apply them explicitly.
        const stillInHash = window.location.hash.includes('access_token=')
        const { data: cur } = await supabase.auth.getSession()
        if (stillInHash || !cur.session) {
          const { error } = await supabase.auth.setSession({
            access_token: params.accessToken,
            refresh_token: params.refreshToken,
          })
          if (error) return error.message
        }
        if (window.location.hash) {
          window.history.replaceState({}, '', '/auth/callback')
        }
        return null
      }

      return null
    } catch (e) {
      return errMsg(e)
    }
  })()

  tokenPromises.set(key, task)
  return task
}

/** Landing page after email verification, password reset, or Google / Facebook sign-in. */
export default function AuthCallback() {
  const { session, profile, loading, isRecovery, refreshProfile } = useAuth()
  const navigate = useNavigate()

  const [cbParams] = useState<AuthCallbackParams>(() => readCallbackParams())
  const urlError = friendlyAuthError(cbParams)

  const needsExchange = !urlError && Boolean(cbParams.tokenHash || cbParams.code || (cbParams.accessToken && cbParams.refreshToken))
  const [exchangeDone, setExchangeDone] = useState(!needsExchange)
  const [exchangeError, setExchangeError] = useState<string | null>(null)
  const [timedOut, setTimedOut] = useState(false)
  const [statusLabel, setStatusLabel] = useState(
    cbParams.type === 'signup' || cbParams.type === 'email' ? 'Verifying your email…' : 'Signing you in…',
  )

  // Inline resend verification form on error screen
  const [resendEmail, setResendEmail] = useState('')
  const [resending, setResending] = useState(false)
  const [resendMsg, setResendMsg] = useState('')
  const [resendErr, setResendErr] = useState('')

  const finalizingRef = useRef(false)

  // Step 1: Exchange URL token_hash / code / hash tokens if present
  useEffect(() => {
    if (!needsExchange) return
    let cancelled = false
    runTokenExchange(cbParams).then((err) => {
      if (cancelled) return
      if (err) setExchangeError(err)
      setExchangeDone(true)
    })
    return () => {
      cancelled = true
    }
  }, [cbParams, needsExchange])

  // Step 2: Timeout guard if no session arrives
  useEffect(() => {
    if (urlError || exchangeError) return
    const t = setTimeout(() => setTimedOut(true), 10000)
    return () => clearTimeout(t)
  }, [urlError, exchangeError])

  // Step 3: Remember signed-in account
  useEffect(() => {
    if (session && profile?.email) {
      rememberAccount({
        email: profile.email,
        name: fullName(profile) || profile.email,
        staff: (STAFF_ROLES as readonly string[]).includes(profile.role),
        role: profile.role,
        avatar: profile.avatar_url,
      })
    }
  }, [session, profile])

  // Step 4: Finalize post-verification routing (recovery, pending ID upload, or dashboard)
  useEffect(() => {
    if (urlError || exchangeError || !exchangeDone || loading || !session) return
    if (finalizingRef.current) return
    finalizingRef.current = true

    const finish = async () => {
      clearInitialAuthParams()

      // Password reset flow -> send straight to /reset-password
      if (cbParams.type === 'recovery' || isRecovery) {
        navigate('/reset-password', { replace: true })
        return
      }

      const isEmailVerify = cbParams.type === 'signup' || cbParams.type === 'email' || cbParams.type === 'email_change'

      // If this resident registered while "Confirm email" was ON, finish their queued ID + selfie upload automatically
      if (profile && profile.role === 'resident' && profile.verification_status === 'unverified' && !profile.id_image_path) {
        const pending = await loadPendingUpload(profile.email)
        if (pending) {
          setStatusLabel('Email verified! Submitting your ID and selfie…')
          try {
            const idPath = await uploadResidentFile(profile.id, 'id', pending.idFile, pending.idExt)
            const selfiePath = await uploadResidentFile(profile.id, 'selfie', pending.selfie, 'jpg')
            const { error: upErr } = await supabase
              .from('profiles')
              .update({ id_image_path: idPath, selfie_path: selfiePath, verification_status: 'pending' })
              .eq('id', profile.id)
            if (upErr) throw upErr

            await clearPendingUpload(profile.email)
            const full = [pending.firstName, pending.lastName].filter(Boolean).join(' ') || profile.email || 'Resident'
            void sendEmailNotification({
              toEmail: profile.email,
              toName: full,
              subject: '[OneSitio] Email Verified & ID Received',
              title: 'Your ID is under review',
              message: 'Your email is verified and your valid ID and selfie have been forwarded to the Barangay Secretary for review.',
              referenceCode: profile.resident_code,
              status: 'Pending review',
              actionPath: '/app/profile',
            })
            void sendAdminEmail({
              subject: `[OneSitio] New ID Verification: ${full}`,
              title: 'New resident ID submitted',
              message: `${full} (${pending.purok}) verified their email and submitted a ${pending.idType} and selfie for verification.`,
              referenceCode: profile.resident_code,
              status: 'Pending review',
              actionPath: `/staff/residents/${profile.id}`,
            })
            await refreshProfile()
            navigate('/app?verified_email=submitted', { replace: true })
            return
          } catch {
            // Keep graceful fallback — let resident upload on Profile & ID
            await clearPendingUpload(profile.email)
            navigate('/app/profile?verified_email=upload_failed', { replace: true })
            return
          }
        }

        // Confirmed on another device/browser (no saved files): take straight to Profile & ID to upload ID/selfie
        if (isEmailVerify) {
          navigate(profileIncomplete(profile) ? '/app/profile?setup=1&verified_email=1' : '/app/profile?verified_email=1', { replace: true })
          return
        }
      }

      if (profile && profile.role === 'resident' && profileIncomplete(profile)) {
        navigate('/app/profile?setup=1', { replace: true })
        return
      }

      const dest = homeFor(profile?.role)
      navigate(isEmailVerify ? `${dest}?verified_email=1` : dest, { replace: true })
    }

    void finish()
  }, [cbParams.type, exchangeDone, exchangeError, isRecovery, loading, navigate, profile, refreshProfile, session, urlError])

  const handleResend = async (e: FormEvent) => {
    e.preventDefault()
    setResendErr('')
    setResendMsg('')
    const trimmed = resendEmail.trim()
    if (!trimmed) {
      setResendErr('Enter the email address you registered with.')
      return
    }
    setResending(true)
    try {
      const { error } = await supabase.auth.resend({
        type: 'signup',
        email: trimmed,
        options: { emailRedirectTo: `${window.location.origin}/auth/callback` },
      })
      if (error) throw error
      setResendMsg(`We sent a new verification link to ${trimmed}. Please check your inbox (and Spam folder).`)
    } catch (err) {
      setResendErr(errMsg(err))
    } finally {
      setResending(false)
    }
  }

  const finalError = urlError || exchangeError || (timedOut ? 'The verification or sign-in link may have expired or already been used. Try logging in, or request a new link below.' : null)

  if (finalError) {
    return (
      <div className="container py-5" style={{ maxWidth: 520 }}>
        <div className="panel text-center p-4 p-md-5">
          <i className="bi bi-exclamation-circle fs-2 text-danger"></i>
          <h1 className="h4 mt-3">Verification link couldn’t complete</h1>
          <p className="text-muted small mb-4">{finalError}</p>

          <div className="d-flex justify-content-center gap-2 mb-4">
            <Link to="/login" className="btn btn-ink">Go to login</Link>
            <Link to="/" className="btn btn-line">Home</Link>
          </div>

          <hr className="my-3" />

          <form onSubmit={handleResend} className="text-start">
            <label className="form-label small fw-medium">Need a new email verification link?</label>
            <div className="input-group">
              <input
                type="email"
                className="form-control"
                placeholder="you@gmail.com"
                value={resendEmail}
                onChange={(e) => setResendEmail(e.target.value)}
                required
              />
              <button type="submit" className="btn btn-line" disabled={resending}>
                {resending ? 'Sending…' : 'Resend link'}
              </button>
            </div>
            {resendMsg && <div className="alert alert-success py-2 px-3 small mt-2 mb-0">{resendMsg}</div>}
            {resendErr && <div className="field-error mt-2">{resendErr}</div>}
          </form>
        </div>
      </div>
    )
  }

  return <PageLoader fullscreen label={statusLabel} />
}
