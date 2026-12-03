# PayMongo setup (in-app QR Ph + GCash, Maya, card)

Residents pay by scanning a **dynamic QR Ph code shown inside OneSitio**. The QR has the exact fee already filled in, works with GCash, Maya and any bank app, and expires after 15 minutes. The modal detects the payment by itself. GCash / Maya / card through PayMongo's hosted page are still there as a fallback ("GCash / Maya / card instead").

The **secret key (`sk_...`) must never go in `.env` with a `VITE_` prefix or in any file in `src/`**. Everything in the React app is public. The key lives only in Supabase secrets, where the edge functions use it. The public key (`pk_...`) isn't needed.

## 1. Database
Supabase → SQL Editor → run `supabase/paymongo.sql` (safe to re-run; it also upgrades an older copy).

## 2. Install the Supabase CLI and link the project (once)
```bash
npm i -g supabase
supabase login
supabase link --project-ref <your-project-ref>      # the xxxx in https://xxxx.supabase.co
```

## 3. Secrets
```bash
supabase secrets set PAYMONGO_SECRET_KEY=sk_test_xxxxxxxx
supabase secrets set SITE_URLS=http://localhost:5173,https://your-site.netlify.app
```
`SITE_URLS` = where the hosted checkout may send residents back to (the first one is the default).

## 4. Deploy the functions
```bash
supabase functions deploy paymongo-checkout
supabase functions deploy paymongo-webhook --no-verify-jwt
```

## 5. Create the webhook (once)
PayMongo Dashboard → Developers → Webhooks → Add, **or**:
```bash
curl -u sk_test_xxxxxxxx: https://api.paymongo.com/v1/webhooks \
  -H "Content-Type: application/json" \
  -d '{"data":{"attributes":{"url":"https://<your-project-ref>.supabase.co/functions/v1/paymongo-webhook","events":["payment.paid","checkout_session.payment.paid"]}}}'
```
Copy the `secret_key` (starts with `whsk_`) from the response, then:
```bash
supabase secrets set PAYMONGO_WEBHOOK_SECRET=whsk_xxxxxxxx
```
If you already made a webhook with only `checkout_session.payment.paid`, edit it to add `payment.paid`.
Without the webhook it still works while the QR window is open (the app polls the server, and the server checks with PayMongo). The webhook covers residents who close the tab right after paying.

## 6. Test
1. Resident requests a document → staff approves it.
2. Resident opens the request → **Pay with QR** → the QR appears with a 15-minute countdown.
3. **Test mode: don't scan and pay the QR.** PayMongo test QRs are real QR Ph codes and would move real money. Click **Simulate payment (test)** instead. If that button doesn't show up, test the QR *generation* only and test paying with the hosted fallback (GCash/Maya → **Authorize Test Payment**, or card `4343 4343 4343 4345`, any future expiry, any CVC).
4. Within a few seconds the modal shows "Payment received", the request is **Paid**, and the ledger has a *Document fee* block.
5. Staff → **Mark ready for pickup**.

Logs: Supabase Dashboard → Edge Functions → paymongo-checkout / paymongo-webhook → Logs.

## Going live
Swap to `sk_live_...` with `supabase secrets set`, create a live-mode webhook (same two events), and set its new `whsk_` secret. Rotate any key that was ever pasted into a chat, commit, or screenshot.
