// POST /functions/v1/paymongo-webhook   (called by PayMongo, not by the app)
// Deploy with:  supabase functions deploy paymongo-webhook --no-verify-jwt
// Subscribe the webhook to: payment.paid (in-app QR Ph) and checkout_session.payment.paid (hosted checkout)
import { adminClient, settleCheckout, settleIntent } from '../_shared/paymongo.ts'

const enc = new TextEncoder()

async function hmacHex(secret: string, message: string) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message))
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, '0')).join('')
}

function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

/** Paymongo-Signature: t=<timestamp>,te=<test sig>,li=<live sig>; sig = HMAC-SHA256(secret, `${t}.${rawBody}`) */
async function verifySignature(header: string | null, rawBody: string, livemode: boolean) {
  const secret = Deno.env.get('PAYMONGO_WEBHOOK_SECRET')
  if (!secret || !header) return false
  const parts = Object.fromEntries(
    header.split(',').map((kv) => {
      const i = kv.indexOf('=')
      return [kv.slice(0, i).trim(), kv.slice(i + 1).trim()]
    }),
  )
  const t = parts.t
  const expected = livemode ? parts.li : parts.te
  if (!t || !expected) return false
  // reject replays older than 10 minutes
  if (Math.abs(Date.now() / 1000 - Number(t)) > 600) return false
  return safeEqual(await hmacHex(secret, `${t}.${rawBody}`), expected)
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 })

  const raw = await req.text() // raw body: must not be re-serialized before checking the signature
  interface PaymongoWebhookEvent {
    data?: {
      attributes?: {
        type?: string
        livemode?: boolean
        data?: {
          id?: string
          attributes?: { payment_intent_id?: string }
        }
      }
    }
  }
  let event: PaymongoWebhookEvent
  try {
    event = JSON.parse(raw)
  } catch {
    return new Response('Bad JSON', { status: 400 })
  }
  const attrs = event?.data?.attributes ?? {}

  if (!(await verifySignature(req.headers.get('Paymongo-Signature'), raw, !!attrs.livemode))) {
    return new Response('Invalid signature', { status: 401 })
  }

  try {
    if (attrs.type === 'checkout_session.payment.paid') {
      // hosted checkout (GCash, Maya, card)
      const checkoutId: string | undefined = attrs.data?.id
      if (checkoutId) {
        const result = await settleCheckout(adminClient(), checkoutId)
        console.log('checkout', checkoutId, result)
      }
    } else if (attrs.type === 'payment.paid') {
      // in-app QR Ph. Hosted checkouts also fire this, but their intents aren't in our table, so they're skipped here.
      const intentId: string | undefined = attrs.data?.attributes?.payment_intent_id
      if (intentId) {
        const admin = adminClient()
        const { data: row } = await admin.from('paymongo_checkouts').select('id').eq('id', intentId).eq('kind', 'qrph').maybeSingle()
        if (row) {
          const result = await settleIntent(admin, intentId)
          console.log('qrph', intentId, result)
        }
      }
    }
  } catch (e) {
    // signature was valid: answer 200 so PayMongo doesn't retry forever; the app's
    // "verify" call on return will settle it again if this failed
    console.error('webhook processing failed', e)
  }
  return new Response(JSON.stringify({ received: true }), { headers: { 'Content-Type': 'application/json' } })
})
