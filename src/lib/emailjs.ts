// Browser-side EmailJS integration via the official EmailJS REST API (no extra package required).
// Configure in `.env` (and Netlify Environment Variables):
//   VITE_EMAILJS_SERVICE_ID=service_xxxxxxx
//   VITE_EMAILJS_TEMPLATE_ID=template_xxxxxxx
//   VITE_EMAILJS_PUBLIC_KEY=xxxxxxxxxxxxxxx
//   VITE_EMAILJS_ADMIN_EMAIL=barangay.talampas@example.com   (optional — receives staff alerts)
import { appNow } from './clock'
import { fmtDateTime } from './format'

const EMAILJS_ENDPOINT = 'https://api.emailjs.com/api/v1.0/email/send'

const SERVICE_ID = (import.meta.env.VITE_EMAILJS_SERVICE_ID as string | undefined)?.trim() ?? ''
const TEMPLATE_ID = (import.meta.env.VITE_EMAILJS_TEMPLATE_ID as string | undefined)?.trim() ?? ''
const OTP_TEMPLATE_ID = (import.meta.env.VITE_EMAILJS_OTP_TEMPLATE_ID as string | undefined)?.trim() ?? ''
const PUBLIC_KEY = (import.meta.env.VITE_EMAILJS_PUBLIC_KEY as string | undefined)?.trim() ?? ''
const ADMIN_EMAIL = (import.meta.env.VITE_EMAILJS_ADMIN_EMAIL as string | undefined)?.trim() ?? ''

export function isEmailJsConfigured(): boolean {
  return Boolean(SERVICE_ID && TEMPLATE_ID && PUBLIC_KEY)
}

export function isOtpEmailConfigured(): boolean {
  return Boolean(SERVICE_ID && OTP_TEMPLATE_ID && PUBLIC_KEY)
}

export function getAdminAlertEmail(): string {
  return ADMIN_EMAIL
}

export interface EmailPayload {
  toEmail: string | null | undefined
  toName: string
  subject: string
  title: string
  message: string
  referenceCode?: string | null
  status?: string | null
  actionPath?: string | null
}

/**
 * Sends a transactional email via EmailJS.
 * Never throws when called in background flows unless `strict: true` is passed (used by the Admin Test button).
 */
export async function sendEmailNotification(
  payload: EmailPayload,
  opts: { strict?: boolean } = {},
): Promise<{ sent: boolean; reason?: string }> {
  const to = payload.toEmail?.trim()
  if (!to) return { sent: false, reason: 'Recipient has no email address.' }
  if (!isEmailJsConfigured()) {
    const reason = 'EmailJS is not configured yet (missing VITE_EMAILJS_* variables in .env).'
    if (opts.strict) throw new Error(reason)
    return { sent: false, reason }
  }

  const origin = typeof window !== 'undefined' ? window.location.origin : ''
  const actionUrl = payload.actionPath
    ? payload.actionPath.startsWith('http')
      ? payload.actionPath
      : `${origin}${payload.actionPath}`
    : origin

  const template_params = {
    to_email: to,
    to_name: payload.toName || 'Resident',
    subject: payload.subject,
    title: payload.title,
    message: payload.message,
    reference_code: payload.referenceCode || '—',
    status: payload.status || 'Update',
    action_url: actionUrl,
    sent_at: fmtDateTime(appNow().toISOString()),
    barangay_name: 'Sangguniang Barangay ng Talampas, Bustos, Bulacan',
  }

  try {
    const res = await fetch(EMAILJS_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        service_id: SERVICE_ID,
        template_id: TEMPLATE_ID,
        user_id: PUBLIC_KEY,
        template_params,
      }),
    })
    if (!res.ok) {
      const txt = (await res.text().catch(() => '')) || `HTTP ${res.status}`
      if (opts.strict) throw new Error(`EmailJS error: ${txt}`)
      console.warn('EmailJS send failed:', txt)
      return { sent: false, reason: txt }
    }
    return { sent: true }
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Network error'
    if (opts.strict) throw new Error(msg, { cause: e })
    console.warn('EmailJS send error:', msg)
    return { sent: false, reason: msg }
  }
}

/** Sends an email to the Barangay Staff inbox when VITE_EMAILJS_ADMIN_EMAIL is configured. */
export async function sendAdminEmail(payload: Omit<EmailPayload, 'toEmail' | 'toName'>) {
  if (!ADMIN_EMAIL) return { sent: false, reason: 'VITE_EMAILJS_ADMIN_EMAIL not set.' }
  return sendEmailNotification({
    ...payload,
    toEmail: ADMIN_EMAIL,
    toName: 'Barangay Talampas Admin',
  })
}

/** Generates a cryptographically random 6-digit numeric OTP code. */
export function generateOtpCode(): string {
  const buf = new Uint32Array(1)
  crypto.getRandomValues(buf)
  return String(100000 + (buf[0] % 900000))
}

/**
 * Sends a 15-minute One-Time Password (OTP) email using the dedicated EmailJS OTP template
 * (`VITE_EMAILJS_OTP_TEMPLATE_ID`, expecting {{passcode}}, {{time}}, and {{email}}).
 */
export async function sendOtpEmail(params: {
  toEmail: string
  passcode: string
  expiresAt: Date
}): Promise<void> {
  const to = params.toEmail.trim()
  if (!to) throw new Error('Account has no email address.')
  if (!isOtpEmailConfigured()) {
    throw new Error('EmailJS OTP is not configured yet. Add VITE_EMAILJS_PUBLIC_KEY in .env (and Netlify env vars).')
  }
  const timeLabel = new Intl.DateTimeFormat('en-PH', {
    timeZone: 'Asia/Manila',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(params.expiresAt)

  const res = await fetch(EMAILJS_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      service_id: SERVICE_ID,
      template_id: OTP_TEMPLATE_ID,
      user_id: PUBLIC_KEY,
      template_params: {
        email: to,
        to_email: to,
        passcode: params.passcode,
        time: timeLabel,
      },
    }),
  })
  if (!res.ok) {
    const txt = (await res.text().catch(() => '')) || `HTTP ${res.status}`
    throw new Error(`Could not send OTP email: ${txt}`)
  }
}
