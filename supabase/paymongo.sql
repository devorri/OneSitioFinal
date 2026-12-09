-- =====================================================================
-- OneSitio • Real online payments through PayMongo (QR Ph, GCash, Maya, card)
-- Run after schema.sql. Safe to re-run (also upgrades an older copy of this file).
--
-- Two ways to pay, both tracked in paymongo_checkouts:
--   kind = 'qrph'     → dynamic QR Ph shown INSIDE OneSitio (Payment Intent API).
--                       id = pi_...  The QR has the exact fee and expires.
--   kind = 'checkout' → PayMongo hosted checkout page (GCash, Maya, card).
--                       id = cs_...
--
-- Flow:
--   1. Resident clicks Pay → edge function "paymongo-checkout" creates the
--      QR (or checkout session) and a row here
--   2. Resident pays → PayMongo calls "paymongo-webhook", and the app also
--      polls "paymongo-checkout" (action verify) while the QR is open
--   3. The edge function re-reads the payment from PayMongo and calls
--      confirm_online_payment() with the service role → request becomes Paid,
--      payment + timeline + ledger entries are written
-- =====================================================================

create table if not exists public.paymongo_checkouts (
  id            text primary key,                 -- cs_... (checkout) or pi_... (qrph)
  request_id    uuid not null references public.document_requests (id) on delete cascade,
  amount        numeric(10, 2) not null,
  checkout_url  text,
  status        text not null default 'pending' check (status in ('pending', 'paid', 'expired')),
  payment_id    text,                              -- pay_... from PayMongo
  method        text,
  livemode      boolean not null default false,
  created_by    uuid references public.profiles (id),
  created_at    timestamptz not null default now(),
  paid_at       timestamptz
);
-- upgrade older copies of this table
alter table public.paymongo_checkouts alter column checkout_url drop not null;
alter table public.paymongo_checkouts add column if not exists kind text not null default 'checkout';
alter table public.paymongo_checkouts add column if not exists qr_image text;          -- base64 data URI of the QR
alter table public.paymongo_checkouts add column if not exists test_url text;          -- test mode only: simulate the payment
alter table public.paymongo_checkouts add column if not exists expires_at timestamptz;
alter table public.paymongo_checkouts drop constraint if exists paymongo_checkouts_kind_check;
alter table public.paymongo_checkouts add constraint paymongo_checkouts_kind_check check (kind in ('checkout', 'qrph'));

create index if not exists paymongo_checkouts_request_idx on public.paymongo_checkouts (request_id, created_at desc);

alter table public.paymongo_checkouts enable row level security;

drop policy if exists "checkouts: read own or staff" on public.paymongo_checkouts;
create policy "checkouts: read own or staff" on public.paymongo_checkouts
  for select to authenticated using (created_by = auth.uid() or public.is_staff());
-- no insert/update policies: only the edge functions (service role) write here

-- ---------------------------------------------------------------------
-- Called ONLY by the edge functions with the service role key.
-- Idempotent: the webhook and the "verify" call can both arrive.
-- ---------------------------------------------------------------------
create or replace function public.confirm_online_payment(
  p_checkout_id text,
  p_payment_id text,
  p_method text,
  p_amount_centavos bigint,
  p_livemode boolean default false
) returns text language plpgsql security definer set search_path = public as $$
declare
  c public.paymongo_checkouts;
  r public.document_requests;
  v_method public.payment_method;
begin
  select * into c from public.paymongo_checkouts where id = p_checkout_id for update;
  if c.id is null then raise exception 'Unknown checkout %', p_checkout_id; end if;
  if c.status = 'paid' then return 'already_paid'; end if;

  select * into r from public.document_requests where id = c.request_id for update;
  if r.payment_status in ('paid', 'waived') then
    update public.paymongo_checkouts set status = 'paid', payment_id = p_payment_id, method = p_method, paid_at = now() where id = c.id;
    return 'already_paid';
  end if;

  if p_amount_centavos <> round(r.fee * 100)::bigint then
    raise exception 'Amount mismatch: paid % centavos, fee is %', p_amount_centavos, r.fee;
  end if;

  v_method := case lower(coalesce(p_method, ''))
                when 'gcash' then 'gcash'
                when 'paymaya' then 'maya'
                when 'maya' then 'maya'
                when 'card' then 'card'
                else 'qrph'
              end::public.payment_method;

  insert into public.payments (request_id, payer_id, amount, method, reference_no)
  values (r.id, r.requester_id, r.fee, v_method, p_payment_id);

  update public.document_requests
     set payment_status = 'paid',
         status = case when status = 'approved' then 'ready'::public.request_status else status end
   where id = r.id;

  update public.paymongo_checkouts
     set status = 'paid', payment_id = p_payment_id, method = p_method, livemode = p_livemode, paid_at = now()
   where id = c.id;

  insert into public.request_events (request_id, status, note, actor_id)
  values (r.id,
          case when r.status = 'approved' then 'ready'::public.request_status else r.status end,
          'Paid ₱' || to_char(r.fee, 'FM999990.00') || ' via ' || upper(v_method::text) || ' (PayMongo' ||
            case when p_livemode then '' else ' test' end || ') • Ref ' || p_payment_id ||
            case when r.status = 'approved' then ' • Automatically marked Ready for pickup' else '' end,
          r.requester_id);

  insert into public.ledger_blocks (entry_type, fund, title, description, amount, reference, created_by)
  values ('collection', 'digital_revenue', 'Document fee: ' || r.reference_code,
          'Paid via ' || upper(v_method::text) || ' through PayMongo' || case when p_livemode then '' else ' (test mode)' end,
          r.fee, p_payment_id, r.requester_id);

  return 'paid';
end $$;

revoke all on function public.confirm_online_payment(text, text, text, bigint, boolean) from public, anon, authenticated;
grant execute on function public.confirm_online_payment(text, text, text, bigint, boolean) to service_role;

-- ---------------------------------------------------------------------
-- The old simulated payment is switched off: online payments must go
-- through PayMongo, otherwise anyone could mark a request paid for free.
-- ---------------------------------------------------------------------
create or replace function public.pay_request(p_request_id uuid, p_method public.payment_method)
returns text language plpgsql security definer set search_path = public as $$
begin
  raise exception 'Online payments now go through PayMongo checkout. Please refresh the page.';
end $$;
