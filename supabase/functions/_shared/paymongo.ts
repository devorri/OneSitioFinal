// Shared helpers for the PayMongo edge functions (Deno).
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'

export const PAYMONGO_API = 'https://api.paymongo.com/v1'

export const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

export function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
}

function secretKey() {
  const k = Deno.env.get('PAYMONGO_SECRET_KEY')
  if (!k) throw new Error('PAYMONGO_SECRET_KEY is not set. Run: supabase secrets set PAYMONGO_SECRET_KEY=sk_test_...')
  return k
}

export interface PaymongoPayment {
  id: string
  attributes?: {
    status?: string
    amount?: number
    source?: { type?: string }
  }
}

export interface PaymongoIntentResponse {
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

export interface PaymongoCheckoutResponse {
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

/** Call the PayMongo REST API with the secret key (Basic auth, key as username, empty password). */
export async function paymongo<T = Record<string, unknown>>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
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

/** Supabase client with the service role key — bypasses RLS. Server-side only. */
export function adminClient(): SupabaseClient {
  return createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}

/** Records a paid PayMongo payment in the database (idempotent). */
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

/**
 * Re-reads a QR Ph payment intent from PayMongo and, if it's paid, records it.
 * Never trusts the browser or the webhook body.
 */
export async function settleIntent(admin: SupabaseClient, intentId: string) {
  const pi = await paymongo<PaymongoIntentResponse>(`/payment_intents/${encodeURIComponent(intentId)}`)
  const attrs = pi?.data?.attributes ?? {}
  const payments: PaymongoPayment[] = attrs.payments ?? []
  const paid = payments.find((p) => p?.attributes?.status === 'paid')
  if (!paid || paid.attributes?.amount == null) return { status: 'pending' as const }

  const method: string = paid.attributes?.source?.type ?? 'qrph'
  const result = await confirm(admin, intentId, paid.id, method, paid.attributes.amount, !!attrs.livemode)
  return { status: 'paid' as const, result, paymentId: paid.id, method }
}

/** Settles one row of paymongo_checkouts, whichever kind it is. */
export async function settleRow(admin: SupabaseClient, row: { id: string; kind?: string | null }) {
  return row.kind === 'qrph' ? settleIntent(admin, row.id) : settleCheckout(admin, row.id)
}

/** Finds a key anywhere inside a PayMongo response (used for test_url, whose location isn't documented). */
export function findKey(obj: unknown, key: string, depth = 0): unknown {
  if (!obj || typeof obj !== 'object' || depth > 6) return undefined
  const o = obj as Record<string, unknown>
  if (key in o) return o[key]
  for (const v of Object.values(o)) {
    const hit = findKey(v, key, depth + 1)
    if (hit !== undefined) return hit
  }
  return undefined
}

/**
 * Re-reads a checkout session from PayMongo (never trusts the browser or the webhook body)
 * and, if it has a paid payment, records it in the database.
 */
export async function settleCheckout(admin: SupabaseClient, checkoutId: string) {
  const cs = await paymongo<PaymongoCheckoutResponse>(`/checkout_sessions/${encodeURIComponent(checkoutId)}`)
  const attrs = cs?.data?.attributes ?? {}
  const payments: PaymongoPayment[] = attrs.payments ?? []
  const paid = payments.find((p) => p?.attributes?.status === 'paid')
  if (!paid || paid.attributes?.amount == null) return { status: 'pending' as const }

  const method: string = attrs.payment_method_used ?? paid.attributes?.source?.type ?? 'qrph'
  const result = await confirm(admin, checkoutId, paid.id, method, paid.attributes.amount, !!attrs.livemode)
  return { status: 'paid' as const, result, paymentId: paid.id, method }
}
