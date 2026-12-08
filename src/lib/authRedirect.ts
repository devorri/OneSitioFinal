/**
 * Captures Supabase auth callback parameters synchronously at module load time,
 * BEFORE `createClient()` / GoTrueClient._initialize() clears `window.location.hash`
 * or strips `?code=` from the address bar.
 */

export interface AuthCallbackParams {
  pathname: string
  search: string
  hash: string
  code: string | null
  tokenHash: string | null
  type: string | null
  accessToken: string | null
  refreshToken: string | null
  error: string | null
  errorCode: string | null
  errorDescription: string | null
  hasAuthParams: boolean
}

export function parseAuthParams(
  pathname: string,
  search: string,
  hash: string,
): AuthCallbackParams {
  const q = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search)
  const rawHash = hash.startsWith('#') ? hash.slice(1) : hash
  // Ignore plain section hashes like #services or #projects (no '=' sign)
  const h = rawHash.includes('=') ? new URLSearchParams(rawHash) : new URLSearchParams()

  const pick = (key: string) => h.get(key) || q.get(key) || null

  const code = pick('code')
  const tokenHash = pick('token_hash')
  const type = pick('type')
  const accessToken = h.get('access_token') || null
  const refreshToken = h.get('refresh_token') || null
  const error = pick('error')
  const errorCode = pick('error_code')
  const errorDescription = pick('error_description')

  const hasAuthParams = Boolean(
    code ||
      tokenHash ||
      accessToken ||
      error ||
      errorCode ||
      errorDescription ||
      (type && ['signup', 'email', 'recovery', 'invite', 'magiclink', 'email_change'].includes(type)),
  )

  return {
    pathname,
    search,
    hash,
    code,
    tokenHash,
    type,
    accessToken,
    refreshToken,
    error,
    errorCode,
    errorDescription,
    hasAuthParams,
  }
}

let initialSnapshot: AuthCallbackParams | null =
  typeof window !== 'undefined'
    ? parseAuthParams(window.location.pathname, window.location.search, window.location.hash)
    : null

/** Returns the initial URL auth params captured at app boot (before GoTrue strips them). */
export function getInitialAuthParams(): AuthCallbackParams | null {
  return initialSnapshot
}

/** Clears the boot snapshot once handled so subsequent navigations don't re-trigger it. */
export function clearInitialAuthParams() {
  initialSnapshot = null
}

/** Reads live auth params merged with the initial boot snapshot (if on the same path or forwarded). */
export function readCallbackParams(): AuthCallbackParams {
  const live =
    typeof window !== 'undefined'
      ? parseAuthParams(window.location.pathname, window.location.search, window.location.hash)
      : parseAuthParams('', '', '')

  if (live.hasAuthParams) return live
  if (initialSnapshot?.hasAuthParams) return initialSnapshot
  return live
}

/** Formats Supabase callback errors into a clear, human-readable message. */
export function friendlyAuthError(params: Pick<AuthCallbackParams, 'error' | 'errorCode' | 'errorDescription'>): string | null {
  const raw = params.errorDescription || params.error || params.errorCode
  if (!raw) return null
  if (params.errorCode === 'otp_expired' || /expired|invalid/i.test(raw)) {
    return 'This verification link has expired or was already used. If you already clicked it, try logging in — otherwise request a fresh link below.'
  }
  if (/access_denied/i.test(raw)) {
    return 'Sign-in was cancelled or the link is no longer valid. Please try again.'
  }
  return raw.replace(/\+/g, ' ')
}
