// POST /functions/v1/forgot-password-otp
//   1. { action: "request", email }
//      Generates a 6-digit OTP valid for 15 minutes, stores its SHA-256 hash in
//      public.password_reset_otps, and emails it using EmailJS (template_155u3fg).
//   2. { action: "verify", email, code, password }
//      Verifies the 6-digit OTP (15-min TTL, max 5 attempts) and updates the
//      user's password via Supabase Auth Admin API.
//
// Deploy with: supabase functions deploy forgot-password-otp --no-verify-jwt
// Optional secrets (defaults match OneSitio's EmailJS setup):
//   EMAILJS_SERVICE_ID, EMAILJS_OTP_TEMPLATE_ID, EMAILJS_PUBLIC_KEY, EMAILJS_PRIVATE_KEY
import { createClient } from 'npm:@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

function adminClient() {
  return createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

function randomSixDigitCode(): string {
  const arr = new Uint32Array(1)
  crypto.getRandomValues(arr)
  return String(100000 + (arr[0] % 900000))
}

function formatManilaTime(date: Date): string {
  return (
    new Intl.DateTimeFormat('en-PH', {
      timeZone: 'Asia/Manila',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(date) + ' PHT'
  )
}

function validatePassword(pw: string): string | null {
  if (pw.length < 8) return 'Password must be at least 8 characters.'
  if (!/[a-z]/.test(pw)) return 'Password must include a lowercase letter.'
  if (!/[A-Z]/.test(pw)) return 'Password must include an uppercase letter.'
  if (!/\d/.test(pw)) return 'Password must include a number.'
  if (!/[^A-Za-z0-9]/.test(pw)) return 'Password must include a special symbol.'
  return null
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  try {
    const body = (await req.json().catch(() => ({}))) as {
      action?: string
      email?: string
      code?: string
      password?: string
    }

    const email = (body.email ?? '').trim().toLowerCase()
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return json({ error: 'Please enter a valid email address.' }, 400)
    }

    const admin = adminClient()

    if (body.action === 'request') {
      const now = new Date()
      const oneMinAgo = new Date(now.getTime() - 60_000).toISOString()
      const oneDayAgo = new Date(now.getTime() - 24 * 60 * 60_000).toISOString()

      const { data: recent } = await admin
        .from('password_reset_otps')
        .select('id, created_at')
        .eq('email', email)
        .gte('created_at', oneDayAgo)
        .order('created_at', { ascending: false })

      const list = recent ?? []
      if (list.some((r) => r.created_at >= oneMinAgo)) {
        return json({ error: 'Please wait 1 minute before requesting another OTP.' }, 429)
      }
      if (list.length >= 5) {
        return json({ error: 'Too many OTP requests today. Please try the Supabase reset link below instead.' }, 429)
      }

      // Check whether this email exists in profiles (case-insensitive)
      const { data: prof } = await admin
        .from('profiles')
        .select('id, email')
        .ilike('email', email)
        .limit(1)
        .maybeSingle()

      const expiresAt = new Date(now.getTime() + 15 * 60_000)

      // Always return a generic success if account doesn't exist to avoid email enumeration
      if (!prof) {
        return json({ ok: true, expires_at: expiresAt.toISOString() })
      }

      const code = randomSixDigitCode()
      const codeHash = await sha256Hex(`${email}:${code}`)

      const { data: inserted, error: insErr } = await admin
        .from('password_reset_otps')
        .insert({
          email,
          code_hash: codeHash,
          expires_at: expiresAt.toISOString(),
        })
        .select('id')
        .single()

      if (insErr) {
        return json({ error: `Could not create OTP (${insErr.message}). Use the Supabase reset link below.` }, 500)
      }

      const serviceId = Deno.env.get('EMAILJS_SERVICE_ID') || 'service_jl18cfe'
      const templateId = Deno.env.get('EMAILJS_OTP_TEMPLATE_ID') || 'template_155u3fg'
      const publicKey = Deno.env.get('EMAILJS_PUBLIC_KEY') || 'z4V2oHC-yy1Lc9nfY'
      const privateKey = Deno.env.get('EMAILJS_PRIVATE_KEY') || ''

      const payload: Record<string, unknown> = {
        service_id: serviceId,
        template_id: templateId,
        user_id: publicKey,
        template_params: {
          passcode: code,
          time: formatManilaTime(expiresAt),
          email: prof.email || email,
          to_email: prof.email || email,
        },
      }
      if (privateKey) payload.accessToken = privateKey

      const ejRes = await fetch('https://api.emailjs.com/api/v1.0/email/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })

      if (!ejRes.ok) {
        const txt = await ejRes.text().catch(() => '')
        await admin.from('password_reset_otps').delete().eq('id', inserted.id)
        return json(
          {
            error:
              'Could not send EmailJS OTP right now. Click "Didn’t receive the OTP?" below to reset via Supabase email link.',
            detail: txt.slice(0, 180),
          },
          502,
        )
      }

      return json({ ok: true, expires_at: expiresAt.toISOString() })
    }

    if (body.action === 'verify') {
      const code = (body.code ?? '').trim()
      const password = body.password ?? ''

      if (!/^\d{6}$/.test(code)) {
        return json({ error: 'Enter the 6-digit OTP code from your email.' }, 400)
      }
      const pwErr = validatePassword(password)
      if (pwErr) return json({ error: pwErr }, 400)

      const { data: row } = await admin
        .from('password_reset_otps')
        .select('*')
        .eq('email', email)
        .is('used_at', null)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()

      if (!row) {
        return json({ error: 'No active OTP found for this email. Request a new 6-digit code first.' }, 400)
      }
      if (new Date(row.expires_at).getTime() < Date.now()) {
        return json({ error: 'This OTP has expired (15-minute limit). Please request a new code.' }, 400)
      }
      if (row.attempts >= 5) {
        return json({ error: 'Too many wrong attempts. Please request a new OTP code.' }, 429)
      }

      const expectedHash = await sha256Hex(`${email}:${code}`)
      if (expectedHash !== row.code_hash) {
        await admin
          .from('password_reset_otps')
          .update({ attempts: row.attempts + 1 })
          .eq('id', row.id)
        return json({ error: 'Incorrect OTP code. Please check your email and try again.' }, 400)
      }

      const { data: prof } = await admin
        .from('profiles')
        .select('id')
        .ilike('email', email)
        .limit(1)
        .maybeSingle()

      if (!prof) {
        return json({ error: 'Account not found.' }, 404)
      }

      const { error: upErr } = await admin.auth.admin.updateUserById(prof.id, { password })
      if (upErr) {
        return json({ error: upErr.message }, 400)
      }

      await admin
        .from('password_reset_otps')
        .update({ used_at: new Date().toISOString() })
        .eq('id', row.id)

      return json({ ok: true })
    }

    return json({ error: 'Invalid action.' }, 400)
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : 'Unexpected error' }, 500)
  }
})
