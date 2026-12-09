import { createContext, useContext } from 'react'
import type { Session, User } from '@supabase/supabase-js'
import type { Profile } from '../lib/types'

export interface AuthState {
  session: Session | null
  user: User | null
  profile: Profile | null
  loading: boolean
  isStaff: boolean
  isDpwh: boolean
  isRecovery: boolean
  clearRecovery: () => void
  primeAuth: (session: Session, profile: Profile | null) => void
  refreshProfile: () => Promise<void>
  signOut: () => Promise<void>
}

export const AuthContext = createContext<AuthState | null>(null)

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>')
  return ctx
}

export const STAFF_ROLES = ['secretary', 'treasurer', 'captain', 'admin'] as const

/** Where an account lands after signing in. */
export function homeFor(role: string | null | undefined) {
  if (role === 'dpwh') return '/dpwh'
  if (role && (STAFF_ROLES as readonly string[]).includes(role)) return '/admin'
  return '/app'
}

/** Google accounts start without address/birthday — they finish it on the profile page. */
export function profileIncomplete(p: Profile | null) {
  return !p || !p.first_name || !p.last_name || !p.birth_date || !p.purok || !p.street_address
}
