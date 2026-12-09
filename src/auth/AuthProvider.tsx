import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase } from '../supabaseClient'
import { flushPendingRegistrationUpload } from '../lib/pendingUpload'
import { useRealtimeTables } from '../lib/realtime'
import type { Profile } from '../lib/types'
import { AuthContext, STAFF_ROLES } from './context'

async function fetchProfile(userId: string): Promise<Profile | null> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data } = await supabase.from('profiles').select('*').eq('id', userId).maybeSingle()
    if (data) return data as Profile
    // profile row is created by a database trigger right after sign-up
    await new Promise((r) => setTimeout(r, 600))
  }
  return null
}

export default function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [sessionReady, setSessionReady] = useState(false)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [profileFor, setProfileFor] = useState<string | null>(null)
  const [isRecovery, setIsRecovery] = useState(false)

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session)
      setSessionReady(true)
    })
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      setSession(s)
      setSessionReady(true)
      if (event === 'PASSWORD_RECOVERY') {
        setIsRecovery(true)
      } else if (event === 'SIGNED_OUT') {
        setIsRecovery(false)
      }
    })
    return () => sub.subscription.unsubscribe()
  }, [])

  const clearRecovery = useCallback(() => setIsRecovery(false), [])

  const userId = session?.user.id ?? null

  useEffect(() => {
    if (!userId || profileFor === userId) return
    let cancelled = false
    fetchProfile(userId).then(async (p) => {
      if (cancelled) return
      let resolved = p
      if (resolved && resolved.role === 'resident' && resolved.verification_status === 'unverified' && !resolved.id_image_path) {
        const flushed = await flushPendingRegistrationUpload(resolved)
        if (!cancelled && flushed === 'uploaded') {
          resolved = await fetchProfile(userId)
        }
      }
      if (cancelled) return
      setProfile(resolved)
      setProfileFor(userId)
    })
    return () => {
      cancelled = true
    }
  }, [userId, profileFor])

  const primeAuth = useCallback((nextSession: Session, nextProfile: Profile | null) => {
    setSession(nextSession)
    setSessionReady(true)
    if (nextProfile && nextProfile.id === nextSession.user.id) {
      setProfile(nextProfile)
      setProfileFor(nextSession.user.id)
    }
  }, [])

  const refreshProfile = useCallback(async () => {
    if (!userId) return
    const p = await fetchProfile(userId)
    setProfile(p)
    setProfileFor(userId)
  }, [userId])

  // Keep the signed-in user's profile synced in real time (ID verification, name change approval, role update)
  useRealtimeTables(['profiles'], refreshProfile, {
    enabled: Boolean(userId),
    filter: userId ? `id=eq.${userId}` : undefined,
  })

  const signOut = useCallback(async () => {
    await supabase.auth.signOut()
    setProfile(null)
    setProfileFor(null)
  }, [])

  const currentProfile = userId && profileFor === userId ? profile : null
  const loading = !sessionReady || (!!userId && profileFor !== userId)

  const value = useMemo(
    () => ({
      session,
      user: session?.user ?? null,
      profile: currentProfile,
      loading,
      isStaff: !!currentProfile && (STAFF_ROLES as readonly string[]).includes(currentProfile.role),
      isDpwh: currentProfile?.role === 'dpwh',
      isRecovery,
      clearRecovery,
      primeAuth,
      refreshProfile,
      signOut,
    }),
    [session, currentProfile, loading, isRecovery, clearRecovery, primeAuth, refreshProfile, signOut],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
