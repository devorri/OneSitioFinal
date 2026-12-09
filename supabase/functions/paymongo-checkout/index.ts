// POST /functions/v1/paymongo-checkout
//   { action: "qr", request_id, fresh? } → { intent_id, qr_image, expires_at, amount, test_url? }
//       Dynamic QR Ph shown inside OneSitio. Reuses the current QR if it still has time left,
//       unless fresh: true.
//   { action: "create", request_id }     → { checkout_url }
//       PayMongo hosted checkout page (QR Ph, GCash, Maya, card).
//   { action: "verify", request_id }     → { status: "paid" | "pending" | "none" }
// Requires the resident's Supabase login (Authorization: Bearer <jwt>).
// Self-contained single file — works via BOTH Supabase CLI and Supabase Dashboard Web Editor!
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'

const PAYMONGO_API = 'https://api.paymongo.com/v1'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
}

function secretKey() {
  const k = Deno.env.get('PAYMONGO_SECRET_KEY')
  if (!k) throw new Error('PAYMONGO_SECRET_KEY is not set in Supabase Edge Function Secrets.')
  return k.trim()
}

interface PaymongoPayment {
  id: string
  attributes?: {
    status?: string
    amount?: number
    source?: { type?: string }
  }
}

interface PaymongoIntentResponse {
  data: {
    id: string
    attributes: {
      client_key?: string
      livemode?: boolean
      payments?: PaymongoPayment[]
      next_action?: { code?: { image_url?: string } }
    }
  }
}

interface PaymongoCheckoutResponse {
  data: {
    id: string
    attributes: {
      checkout_url?: string
      livemode?: boolean
      payment_method_used?: string
      payments?: PaymongoPayment[]
    }
  }
}

async function paymongo<T = Record<string, unknown>>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`${PAYMONGO_API}${path}`, {
    method: init.method ?? 'GET',
    headers: {
      Authorization: `Basic ${btoa(`${secretKey()}:`)}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: init.body ? JSON.stringify(init.body) : undefined,
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const detail = data?.errors?.map((e: { detail?: string }) => e.detail).filter(Boolean).join('; ')
    throw new Error(`PayMongo ${res.status}: ${detail || res.statusText}`)
  }
  return data as T
}

function adminClient(): SupabaseClient {
  return createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}

async function confirm(admin: SupabaseClient, rowId: string, paymentId: string, method: string, centavos: number, livemode: boolean) {
  const { data, error } = await admin.rpc('confirm_online_payment', {
    p_checkout_id: rowId,
    p_payment_id: paymentId,
    p_method: method,
    p_amount_centavos: centavos,
    p_livemode: livemode,
  })
  if (error) throw new Error(error.message)
  return data as string
}

async function settleIntent(admin: SupabaseClient, intentId: string) {
  const pi = await paymongo<PaymongoIntentResponse>(`/payment_intents/${encodeURIComponent(intentId)}`)
  const attrs = pi?.data?.attributes ?? {}
  const payments: PaymongoPayment[] = attrs.payments ?? []
  const paid = payments.find((p) => p?.attributes?.status === 'paid')
  if (!paid || paid.attributes?.amount == null) return { status: 'pending' as const }

  const method: string = paid.attributes?.source?.type ?? 'qrph'
  const result = await confirm(admin, intentId, paid.id, method, paid.attributes.amount, !!attrs.livemode)
  return { status: 'paid' as const, result, paymentId: paid.id, method }
}

async function settleCheckout(admin: SupabaseClient, checkoutId: string) {
  const cs = await paymongo<PaymongoCheckoutResponse>(`/checkout_sessions/${encodeURIComponent(checkoutId)}`)
  const attrs = cs?.data?.attributes ?? {}
  const payments: PaymongoPayment[] = attrs.payments ?? []
  const paid = payments.find((p) => p?.attributes?.status === 'paid')
  if (!paid || paid.attributes?.amount == null) return { status: 'pending' as const }

  const method: string = attrs.payment_method_used ?? paid.attributes?.source?.type ?? 'qrph'
  const result = await confirm(admin, checkoutId, paid.id, method, paid.attributes.amount, !!attrs.livemode)
  return { status: 'paid' as const, result, paymentId: paid.id, method }
}

function settleRow(admin: SupabaseClient, row: { id: string; kind?: string | null }) {
  return row.kind === 'qrph' ? settleIntent(admin, row.id) : settleCheckout(admin, row.id)
}

function findKey(obj: unknown, key: string, depth = 0): unknown {
  if (!obj || typeof obj !== 'object' || depth > 6) return undefined
  const o = obj as Record<string, unknown>
  if (key in o) return o[key]
  for (const v of Object.values(o)) {
    const hit = findKey(v, key, depth + 1)
    if (hit !== undefined) return hit
  }
  return undefined
}

// How long a QR stays valid. PayMongo allows 60–9000 s (default 1800).
const QR_EXPIRY_SECONDS = 900
// Don't hand out a reused QR that's about to die.
const QR_MIN_REMAINING_MS = 2 * 60 * 1000

// Where PayMongo may send the resident back to. Prevents open redirects.
function allowedOrigin(origin: string | null) {
  const list = (Deno.env.get('SITE_URLS') ?? 'https://onesitio.netlify.app,http://localhost:5173')
    .split(',')
    .map((s) => s.trim().replace(/\/$/, ''))
    .filter(Boolean)
  if (origin && list.includes(origin.replace(/\/$/, ''))) return origin.replace(/\/$/, '')
  return list[0]
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  try {
    // who is calling?
    const userClient = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
      auth: { persistSession: false },
    })
    const { data: auth } = await userClient.auth.getUser()
    const user = auth?.user
    if (!user) return json({ error: 'Please sign in again.' }, 401)

    const { action, request_id, fresh } = await req.json().catch(() => ({}))
    if (!request_id || !['create', 'qr', 'verify'].includes(action)) return json({ error: 'Bad request' }, 400)

    const admin = adminClient()
    let { data: r, error: rErr } = await admin
      .from('document_requests')
      .select('id, reference_code, requester_id, fee, status, payment_status, purpose, beneficiary_name, document_type')
      .eq('id', request_id)
      .maybeSingle()
    if (!r && !rErr) {
      const fb = await userClient
        .from('document_requests')
        .select('id, reference_code, requester_id, fee, status, payment_status, purpose, beneficiary_name, document_type')
        .eq('id', request_id)
        .maybeSingle()
      if (fb.data) r = fb.data
      else if (fb.error) rErr = fb.error
    }
    if (rErr) return json({ error: `Could not load request: ${rErr.message}` }, 500)
    if (!r) return json({ error: `Request not found (${String(request_id).slice(0, 8)}).` }, 404)
    if (r.requester_id !== user.id) {
      return json({ error: `This request belongs to a different account. Sign in as the resident who filed ${r.reference_code} to pay online.` }, 403)
    }

    // ---------------- verify: polling from the QR modal, or back from hosted checkout ----------------
    if (action === 'verify') {
      if (r.payment_status === 'paid' || r.payment_status === 'waived') return json({ status: 'paid' })
      const { data: last } = await admin
        .from('paymongo_checkouts')
        .select('id, kind')
        .eq('request_id', r.id) // includes 'expired' QRs: someone may have paid one right before it was replaced
        .neq('status', 'paid')
        .order('created_at', { ascending: false })
        .limit(3)
      if (!last?.length) return json({ status: 'none' })
      for (const row of last) {
        const s = await settleRow(admin, row)
        if (s.status === 'paid') return json({ status: 'paid' })
      }
      return json({ status: 'pending' })
    }

    // ---------------- both create paths need an approved, unpaid, non-free request ----------------
    if (r.status !== 'approved' || !['unpaid', 'cash_pending'].includes(r.payment_status)) {
      return json({ error: 'This request is not waiting for payment.' }, 409)
    }
    const fee = Number(r.fee)
    if (!(fee > 0)) return json({ error: 'This document is free.' }, 409)
    const centavos = Math.round(fee * 100)
    const { data: dt } = await admin.from('document_types').select('name').eq('code', r.document_type).maybeSingle()
    const docName = (dt as { name?: string } | null)?.name ?? 'Barangay document'

    // ---------------- qr: dynamic QR Ph inside OneSitio ----------------
    if (action === 'qr') {
      if (centavos < 100) return json({ error: 'QR Ph needs at least ₱1.00.' }, 409)

      // reuse the latest QR if it still has time left (avoids a new QR every time the modal opens)
      if (!fresh) {
        const { data: open } = await admin
          .from('paymongo_checkouts')
          .select('id, amount, qr_image, test_url, expires_at')
          .eq('request_id', r.id)
          .eq('kind', 'qrph')
          .eq('status', 'pending')
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle()
        if (
          open?.qr_image &&
          open.expires_at &&
          Number(open.amount) === fee &&
          new Date(open.expires_at).getTime() - Date.now() > QR_MIN_REMAINING_MS
        ) {
          return json({ intent_id: open.id, qr_image: open.qr_image, expires_at: open.expires_at, amount: fee, test_url: open.test_url })
        }
      }

      // 1. payment intent (QR Ph only)
      const pi = await paymongo<PaymongoIntentResponse>('/payment_intents', {
        method: 'POST',
        body: {
          data: {
            attributes: {
              amount: centavos,
              currency: 'PHP',
              payment_method_allowed: ['qrph'],
              description: `${docName} • ${r.reference_code}`.slice(0, 255),
              statement_descriptor: 'Barangay Talampas',
              metadata: { request_id: r.id, reference_code: r.reference_code },
            },
          },
        },
      })
      const intentId: string = pi.data.id
      const clientKey: string = pi.data.attributes.client_key ?? ''

      // 2. QR Ph payment method
      const pm = await paymongo<{ data: { id: string } }>('/payment_methods', {
        method: 'POST',
        body: { data: { attributes: { type: 'qrph', expiry_seconds: QR_EXPIRY_SECONDS } } },
      })

      // 3. attach → response carries the QR image
      const attached = await paymongo<PaymongoIntentResponse>(`/payment_intents/${intentId}/attach`, {
        method: 'POST',
        body: { data: { attributes: { payment_method: pm.data.id, client_key: clientKey } } },
      })
      const a = attached?.data?.attributes ?? {}
      const qrImage: string | undefined = a.next_action?.code?.image_url
      if (!qrImage) throw new Error('PayMongo did not return a QR code. Is QR Ph enabled on your PayMongo account?')

      const livemode = !!a.livemode
      // test mode QRs are REAL QR Ph codes; PayMongo gives a test_url to simulate paying instead
      const testUrl = livemode ? null : ((findKey(attached, 'test_url') as string | undefined) ?? null)
      const expiresAt = new Date(Date.now() + QR_EXPIRY_SECONDS * 1000).toISOString()

      const { error: insErr } = await admin.from('paymongo_checkouts').insert({
        id: intentId,
        kind: 'qrph',
        request_id: r.id,
        amount: fee,
        qr_image: qrImage,
        test_url: testUrl,
        expires_at: expiresAt,
        livemode,
        created_by: user.id,
      })
      if (insErr) throw new Error(insErr.message)

      // older unpaid QRs for this request are dead now
      await admin
        .from('paymongo_checkouts')
        .update({ status: 'expired' })
        .eq('request_id', r.id)
        .eq('kind', 'qrph')
        .eq('status', 'pending')
        .neq('id', intentId)

      return json({ intent_id: intentId, qr_image: qrImage, expires_at: expiresAt, amount: fee, test_url: testUrl })
    }

    // ---------------- create: hosted checkout page (GCash, Maya, card) ----------------
    const site = allowedOrigin(req.headers.get('Origin'))
    const cs = await paymongo<PaymongoCheckoutResponse>('/checkout_sessions', {
      method: 'POST',
      body: {
        data: {
          attributes: {
            line_items: [
              {
                name: docName,
                description: `For ${r.beneficiary_name} • ${r.reference_code}`.slice(0, 255),
                amount: centavos,
                currency: 'PHP',
                quantity: 1,
              },
            ],
            payment_method_types: ['qrph', 'gcash', 'paymaya', 'card'],
            description: `Barangay Talampas document fee • ${r.reference_code}`,
            reference_number: r.reference_code,
            metadata: { request_id: r.id, reference_code: r.reference_code },
            send_email_receipt: true,
            show_description: true,
            show_line_items: true,
            success_url: `${site}/app/requests/${r.id}?payment=success`,
            cancel_url: `${site}/app/requests/${r.id}?payment=cancelled`,
          },
        },
      },
    })

    const id: string = cs.data.id
    const checkoutUrl: string = cs.data.attributes.checkout_url ?? ''
    const { error: insErr } = await admin.from('paymongo_checkouts').insert({
      id,
      kind: 'checkout',
      request_id: r.id,
      amount: fee,
      checkout_url: checkoutUrl,
      livemode: !!cs.data.attributes.livemode,
      created_by: user.id,
    })
    if (insErr) throw new Error(insErr.message)

    return json({ checkout_url: checkoutUrl })
  } catch (e) {
    console.error(e)
    return json({ error: e instanceof Error ? e.message : 'Payment error' }, 500)
  }
})
