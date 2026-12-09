-- =====================================================================
-- OneSitio • Notifications (Resident, Staff/Admin, DPWH) & Date Simulation
-- Run AFTER schema.sql, address_format.sql, dpwh_verification.sql, paymongo.sql.
-- Safe to re-run (idempotent).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. GLOBAL DATE SIMULATION CLOCK (app_settings + app_now())
--    time_offset_seconds = 0 means real time.
--    When staff/admin/DPWH jumps forward/backward, all new timestamps
--    (requests, events, payments, ledger blocks, verifications, reports,
--    notifications) use app_now() so demos & testing work end-to-end
--    without waiting in real time, while keeping SHA-256 hashes valid.
-- ---------------------------------------------------------------------
create table if not exists public.app_settings (
  id                  int primary key default 1 check (id = 1),
  time_offset_seconds bigint not null default 0,
  updated_by          uuid references public.profiles (id),
  updated_at          timestamptz not null default now()
);

insert into public.app_settings (id, time_offset_seconds)
values (1, 0)
on conflict (id) do nothing;

alter table public.app_settings enable row level security;

drop policy if exists "app_settings: public read" on public.app_settings;
create policy "app_settings: public read" on public.app_settings
  for select to anon, authenticated using (true);

create or replace function public.app_now()
returns timestamptz language sql stable security definer set search_path = public as $$
  select now() + make_interval(secs => coalesce((select time_offset_seconds from public.app_settings where id = 1), 0));
$$;

create or replace function public.set_time_offset(p_offset_seconds bigint)
returns bigint language plpgsql security definer set search_path = public as $$
declare
  v_clamped bigint;
begin
  if not (public.is_staff() or public.is_dpwh()) then
    raise exception 'Only barangay staff or DPWH verifiers can change the global simulation clock.';
  end if;
  -- Clamp to +/- 10 years for safety
  v_clamped := greatest(-315360000::bigint, least(315360000::bigint, coalesce(p_offset_seconds, 0)));
  update public.app_settings
     set time_offset_seconds = v_clamped,
         updated_by = auth.uid(),
         updated_at = now()
   where id = 1;
  return v_clamped;
end $$;

grant execute on function public.app_now() to anon, authenticated;
grant execute on function public.set_time_offset(bigint) to authenticated;

-- ---------------------------------------------------------------------
-- 2. NOTIFICATIONS TABLE + RLS + HELPER RPCs
-- ---------------------------------------------------------------------
create table if not exists public.notifications (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles (id) on delete cascade,
  kind        text not null default 'system' check (kind in ('verification', 'request', 'payment', 'project', 'report', 'system')),
  tone        text not null default 'blue' check (tone in ('blue', 'green', 'amber', 'red', 'gray')),
  title       text not null,
  body        text,
  link        text,
  read_at     timestamptz,
  created_at  timestamptz not null default public.app_now()
);

create index if not exists notifications_user_created_idx on public.notifications (user_id, created_at desc);
create index if not exists notifications_user_unread_idx on public.notifications (user_id) where read_at is null;

alter table public.notifications enable row level security;

drop policy if exists "notifications: read own" on public.notifications;
create policy "notifications: read own" on public.notifications
  for select to authenticated using (user_id = auth.uid());

drop policy if exists "notifications: update own" on public.notifications;
create policy "notifications: update own" on public.notifications
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "notifications: delete own" on public.notifications;
create policy "notifications: delete own" on public.notifications
  for delete to authenticated using (user_id = auth.uid());

-- Helper to notify one user
create or replace function public.notify_user(
  p_user_id uuid,
  p_kind text,
  p_tone text,
  p_title text,
  p_body text default null,
  p_link text default null
) returns void language plpgsql security definer set search_path = public as $$
begin
  if p_user_id is null then return; end if;
  insert into public.notifications (user_id, kind, tone, title, body, link, created_at)
  values (p_user_id, p_kind, p_tone, p_title, p_body, p_link, public.app_now());
end $$;

-- Helper to notify all barangay staff/admin (excluding the actor if desired)
create or replace function public.notify_staff(
  p_kind text,
  p_tone text,
  p_title text,
  p_body text default null,
  p_link text default null,
  p_exclude_user uuid default null
) returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.notifications (user_id, kind, tone, title, body, link, created_at)
  select p.id, p_kind, p_tone, p_title, p_body, p_link, public.app_now()
    from public.profiles p
   where p.role::text in ('secretary', 'treasurer', 'captain', 'admin')
     and (p_exclude_user is null or p.id <> p_exclude_user);
end $$;

-- Helper to notify all DPWH verifiers
create or replace function public.notify_dpwh(
  p_kind text,
  p_tone text,
  p_title text,
  p_body text default null,
  p_link text default null,
  p_exclude_user uuid default null
) returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.notifications (user_id, kind, tone, title, body, link, created_at)
  select p.id, p_kind, p_tone, p_title, p_body, p_link, public.app_now()
    from public.profiles p
   where p.role::text = 'dpwh'
     and (p_exclude_user is null or p.id <> p_exclude_user);
end $$;

create or replace function public.mark_all_notifications_read()
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.notifications
     set read_at = public.app_now()
   where user_id = auth.uid() and read_at is null;
end $$;

grant execute on function public.mark_all_notifications_read() to authenticated;

-- ---------------------------------------------------------------------
-- 3. UPGRADE EXISTING TRIGGERS & RPCs TO USE app_now() + HARDENING
-- ---------------------------------------------------------------------

-- Keep is_staff() safe even if schema.sql was re-run
create or replace function public.is_staff()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role::text in ('secretary', 'treasurer', 'captain', 'admin')
  );
$$;

-- Harden protect_profile_fields(): lock legal name & birth_date on server when pending/verified
create or replace function public.protect_profile_fields()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.updated_at := public.app_now();
  new.resident_code := old.resident_code;

  if auth.uid() is null then
    return new;
  end if;

  if not public.is_staff() then
    new.role := old.role;
    new.verified_at := old.verified_at;
    new.verified_by := old.verified_by;
    new.verification_note := old.verification_note;

    -- lock verified / pending identity fields server-side
    if old.verification_status in ('verified', 'pending') then
      new.first_name := old.first_name;
      new.middle_name := old.middle_name;
      new.last_name := old.last_name;
      new.suffix := old.suffix;
      new.birth_date := old.birth_date;
    end if;

    -- a resident may only submit for review (unverified/rejected -> pending)
    if not (new.verification_status = 'pending' and old.verification_status in ('unverified', 'rejected')) then
      new.verification_status := old.verification_status;
    end if;
  else
    if new.role is distinct from old.role and not public.is_admin() then
      new.role := old.role;
    end if;
    if new.verification_status is distinct from old.verification_status
       and new.verification_status in ('verified', 'rejected') then
      new.verified_at := public.app_now();
      new.verified_by := auth.uid();
    end if;
  end if;
  return new;
end $$;

-- Document requests: use app_now()
create or replace function public.before_request_insert()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_fee numeric;
  v_profile public.profiles;
begin
  select fee into v_fee from public.document_types where code = new.document_type and active;
  if v_fee is null then
    raise exception 'Unknown or inactive document type';
  end if;

  select * into v_profile from public.profiles where id = new.requester_id;
  if v_profile.verification_status <> 'verified' and not public.is_staff() then
    raise exception 'Your account must be verified by the Barangay Secretary before requesting documents.';
  end if;

  if new.household_member_id is not null then
    if not exists (select 1 from public.household_members
                   where id = new.household_member_id and head_id = new.requester_id) then
      raise exception 'Household member not found';
    end if;
    select full_name into new.beneficiary_name from public.household_members where id = new.household_member_id;
  else
    new.beneficiary_name := trim(concat_ws(' ', v_profile.first_name, v_profile.middle_name, v_profile.last_name, v_profile.suffix));
  end if;

  new.fee := v_fee;
  new.status := 'pending';
  new.payment_status := case when v_fee = 0 then 'waived'::public.payment_status else 'unpaid'::public.payment_status end;
  new.staff_note := null;
  new.created_at := public.app_now();
  new.updated_at := public.app_now();
  return new;
end $$;

create or replace function public.before_request_update()
returns trigger language plpgsql as $$
begin
  new.updated_at := public.app_now();
  new.reference_code := old.reference_code;
  new.requester_id := old.requester_id;
  new.fee := old.fee;

  if new.status = 'ready' and new.payment_status not in ('paid', 'waived') then
    raise exception 'Request must be paid before it can be marked ready for release.';
  end if;
  if new.status = 'released' and old.status <> 'released' then
    if new.payment_status not in ('paid', 'waived') then
      raise exception 'Request must be paid before release.';
    end if;
    new.released_at := public.app_now();
  end if;
  return new;
end $$;

create or replace function public.log_request_event()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    insert into public.request_events (request_id, status, note, actor_id, created_at)
    values (new.id, new.status, 'Request submitted', auth.uid(), public.app_now());
  elsif new.status is distinct from old.status then
    insert into public.request_events (request_id, status, note, actor_id, created_at)
    values (new.id, new.status, new.staff_note, auth.uid(), public.app_now());
  end if;
  return null;
end $$;

-- Ledger chain: use app_now() while keeping SHA-256 deterministic & verifiable
create or replace function public.ledger_chain()
returns trigger language plpgsql security definer set search_path = public, extensions as $$
declare
  v_prev public.ledger_blocks;
begin
  perform pg_advisory_xact_lock(424242);
  select * into v_prev from public.ledger_blocks order by block_number desc limit 1;

  new.block_number := coalesce(v_prev.block_number, 0) + 1;
  new.prev_hash := coalesce(v_prev.hash, repeat('0', 64));
  new.created_at := date_trunc('milliseconds', public.app_now());
  new.created_by := coalesce(new.created_by, auth.uid());
  new.amount := round(coalesce(new.amount, 0), 2);
  new.payload := concat_ws('|',
    new.block_number::text,
    new.prev_hash,
    new.entry_type::text,
    new.fund::text,
    new.title,
    coalesce(new.description, ''),
    to_char(new.amount, 'FM999999999990.00'),
    coalesce(new.reference, ''),
    coalesce(new.project_id::text, ''),
    to_char(new.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  );
  new.hash := encode(digest(new.payload, 'sha256'), 'hex');
  return new;
end $$;

-- Cash payment: guard against rejected/cancelled requests + use app_now()
create or replace function public.record_cash_payment(p_request_id uuid)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare
  r public.document_requests;
  v_ref text;
  v_now timestamptz := public.app_now();
begin
  if not public.is_staff() then
    raise exception 'Staff only.';
  end if;

  select * into r from public.document_requests where id = p_request_id for update;
  if r.id is null then raise exception 'Request not found.'; end if;
  if r.status in ('rejected', 'cancelled') then raise exception 'Cannot record payment for a closed request.'; end if;
  if r.payment_status <> 'unpaid' then raise exception 'Request is already paid.'; end if;

  v_ref := 'CASH-' || to_char(v_now, 'YYMMDD') || '-' || upper(substr(encode(gen_random_bytes(4), 'hex'), 1, 8));

  insert into public.payments (request_id, payer_id, amount, method, reference_no, recorded_by, created_at)
  values (r.id, r.requester_id, r.fee, 'cash', v_ref, auth.uid(), v_now);

  update public.document_requests set payment_status = 'paid' where id = r.id;

  insert into public.request_events (request_id, status, note, actor_id, created_at)
  values (r.id, r.status, 'Cash payment ₱' || to_char(r.fee, 'FM999990.00') || ' recorded • Ref ' || v_ref, auth.uid(), v_now);

  insert into public.ledger_blocks (entry_type, fund, title, description, amount, reference)
  values ('collection', 'general', 'Document fee: ' || r.reference_code, 'Cash at Barangay Hall', r.fee, v_ref);
  return v_ref;
end $$;

-- Online payment confirmation: use app_now()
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
  v_now timestamptz := public.app_now();
begin
  select * into c from public.paymongo_checkouts where id = p_checkout_id for update;
  if c.id is null then raise exception 'Unknown checkout %', p_checkout_id; end if;
  if c.status = 'paid' then return 'already_paid'; end if;

  select * into r from public.document_requests where id = c.request_id for update;
  if r.payment_status in ('paid', 'waived') then
    update public.paymongo_checkouts set status = 'paid', payment_id = p_payment_id, method = p_method, paid_at = v_now where id = c.id;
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

  insert into public.payments (request_id, payer_id, amount, method, reference_no, created_at)
  values (r.id, r.requester_id, r.fee, v_method, p_payment_id, v_now);

  update public.document_requests
     set payment_status = 'paid',
         status = case when status = 'approved' then 'ready'::public.request_status else status end
   where id = r.id;

  update public.paymongo_checkouts
     set status = 'paid', payment_id = p_payment_id, method = p_method, livemode = p_livemode, paid_at = v_now
   where id = c.id;

  insert into public.request_events (request_id, status, note, actor_id, created_at)
  values (r.id,
          case when r.status = 'approved' then 'ready'::public.request_status else r.status end,
          'Paid ₱' || to_char(r.fee, 'FM999990.00') || ' via ' || upper(v_method::text) || ' (PayMongo' ||
            case when p_livemode then '' else ' test' end || ') • Ref ' || p_payment_id ||
            case when r.status = 'approved' then ' • Automatically marked Ready for pickup' else '' end,
          r.requester_id, v_now);

  insert into public.ledger_blocks (entry_type, fund, title, description, amount, reference, created_by)
  values ('collection', 'digital_revenue', 'Document fee: ' || r.reference_code,
          'Paid via ' || upper(v_method::text) || ' through PayMongo' || case when p_livemode then '' else ' (test mode)' end,
          r.fee, p_payment_id, r.requester_id);

  return 'paid';
end $$;

revoke all on function public.confirm_online_payment(text, text, text, bigint, boolean) from public, anon, authenticated;
grant execute on function public.confirm_online_payment(text, text, text, bigint, boolean) to service_role;

-- Projects & DPWH timestamps: use app_now()
create or replace function public.log_project_change()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    new.updated_at := public.app_now();
    if new.status is distinct from old.status or new.progress is distinct from old.progress then
      insert into public.ledger_blocks (entry_type, fund, title, description, amount, project_id)
      values ('project_update', 'development', 'Project update: ' || new.title,
              'Status: ' || new.status::text || ' • Progress: ' || new.progress || '%', 0, new.id);
    end if;
  end if;
  return new;
end $$;

create or replace function public.submit_project_for_verification(p_project_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_missing text[];
  v_title text;
  v_now timestamptz := public.app_now();
begin
  if not public.is_staff() then
    raise exception 'Only barangay staff can submit projects.';
  end if;
  v_missing := public.project_missing_requirements(p_project_id);
  if array_length(v_missing, 1) > 0 then
    raise exception 'Missing requirements: %', array_to_string(v_missing, ', ');
  end if;

  perform set_config('onesitio.verifying', '1', true);
  update public.projects
     set verification_status = 'submitted', submitted_at = v_now, verification_remarks = null
   where id = p_project_id
   returning title into v_title;

  insert into public.ledger_blocks (entry_type, fund, title, description, amount, project_id)
  values ('project_update', 'development', 'Submitted to DPWH for verification: ' || v_title,
          'All required documents and geotagged photos were filed.', 0, p_project_id);
end $$;

create or replace function public.verify_project(
  p_project_id uuid,
  p_verdict text,
  p_remarks text,
  p_site_inspected boolean default false,
  p_inspection_date date default null,
  p_checklist jsonb default '{}'::jsonb
) returns void language plpgsql security definer set search_path = public as $$
declare
  v_title text;
  v_now timestamptz := public.app_now();
begin
  if not public.is_dpwh() then
    raise exception 'Only DPWH verifiers can verify projects.';
  end if;
  if p_verdict not in ('verified', 'needs_revision', 'flagged') then
    raise exception 'Invalid verdict.';
  end if;
  if p_verdict <> 'verified' and coalesce(trim(p_remarks), '') = '' then
    raise exception 'Remarks are required when a project is not verified.';
  end if;
  if p_verdict = 'verified' and array_length(public.project_missing_requirements(p_project_id), 1) > 0 then
    raise exception 'Cannot verify: required documents or geotagged photos are missing.';
  end if;

  insert into public.project_verifications (project_id, verifier_id, verdict, remarks, site_inspected, inspection_date, checklist, created_at)
  values (p_project_id, auth.uid(), p_verdict, nullif(trim(p_remarks), ''), p_site_inspected, p_inspection_date, coalesce(p_checklist, '{}'::jsonb), v_now);

  perform set_config('onesitio.verifying', '1', true);
  update public.projects
     set verification_status = p_verdict,
         verified_at = v_now,
         verified_by = auth.uid(),
         verification_remarks = nullif(trim(p_remarks), '')
   where id = p_project_id
   returning title into v_title;

  insert into public.ledger_blocks (entry_type, fund, title, description, amount, project_id)
  values ('project_update', 'development',
          'DPWH ' || replace(p_verdict, '_', ' ') || ': ' || v_title,
          coalesce(nullif(trim(p_remarks), ''), 'No remarks') || case when p_site_inspected then ' • Site inspected ' || coalesce(p_inspection_date::text, '') else '' end,
          0, p_project_id);
end $$;

create or replace function public.before_report_write()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_now timestamptz := public.app_now();
begin
  if auth.uid() is null then return new; end if;
  if tg_op = 'INSERT' then
    if exists (
      select 1 from public.project_reports
       where project_id = new.project_id
         and reporter_id = auth.uid()
         and created_at > v_now - interval '24 hours'
    ) then
      raise exception 'You can only file one report per project every 24 hours. Please try again tomorrow.';
    end if;
    new.reporter_id := auth.uid();
    new.status := 'open';
    new.response := null;
    new.handled_by := null;
    new.handled_at := null;
    new.created_at := v_now;
  else
    new.project_id := old.project_id;
    new.reporter_id := old.reporter_id;
    new.reason := old.reason;
    new.details := old.details;
    new.evidence_path := old.evidence_path;
    new.created_at := old.created_at;
    if new.status is distinct from old.status or new.response is distinct from old.response then
      new.handled_by := auth.uid();
      new.handled_at := public.app_now();
    end if;
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------
-- 4. AUTOMATIC NOTIFICATION TRIGGERS (RESIDENT <-> STAFF <-> DPWH)
-- ---------------------------------------------------------------------

-- A. Resident verification submitted / approved / rejected
create or replace function public.trg_notify_profile_verification()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_name text := nullif(trim(concat_ws(' ', new.first_name, new.last_name)), '');
begin
  if new.verification_status is not distinct from old.verification_status then
    return null;
  end if;

  if new.verification_status = 'pending' then
    perform public.notify_staff(
      'verification', 'amber',
      'New ID verification: ' || coalesce(v_name, new.email, 'Resident'),
      coalesce(new.id_type, 'Valid ID') || ' submitted for review.',
      '/staff/residents',
      new.id
    );
  elsif new.verification_status = 'verified' then
    perform public.notify_user(
      new.id, 'verification', 'green',
      'Account verified!',
      'Your ID has been approved by the Barangay Secretary. You can now request barangay documents.',
      '/app/request'
    );
  elsif new.verification_status = 'rejected' then
    perform public.notify_user(
      new.id, 'verification', 'red',
      'ID verification returned',
      coalesce(new.verification_note, 'Please upload a clearer ID and selfie under Profile & ID.'),
      '/app/profile'
    );
  end if;
  return null;
end $$;

drop trigger if exists trg_profiles_notify on public.profiles;
create trigger trg_profiles_notify after update on public.profiles
  for each row execute function public.trg_notify_profile_verification();

-- B. Document requests created / updated / cancelled
create or replace function public.trg_notify_document_request()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_doc text;
  v_title text;
  v_body text;
  v_tone text := 'blue';
begin
  select name into v_doc from public.document_types where code = new.document_type;
  v_doc := coalesce(v_doc, new.document_type);

  if tg_op = 'INSERT' then
    perform public.notify_staff(
      'request', 'blue',
      'New request ' || new.reference_code || ' · ' || v_doc,
      'Requested for ' || new.beneficiary_name || ' (' || new.purpose || ').',
      '/staff/requests?open=' || new.id::text,
      new.requester_id
    );
    return null;
  end if;

  if new.status is not distinct from old.status then
    return null;
  end if;

  if new.status = 'cancelled' then
    perform public.notify_staff(
      'request', 'gray',
      'Request ' || new.reference_code || ' cancelled',
      v_doc || ' for ' || new.beneficiary_name || ' was cancelled by the resident.',
      '/staff/requests?open=' || new.id::text,
      new.requester_id
    );
    return null;
  end if;

  if new.status = 'under_review' then
    v_title := new.reference_code || ' is now under review';
    v_body := 'Barangay staff started reviewing your ' || v_doc || ' request.';
    v_tone := 'blue';
  elsif new.status = 'approved' then
    if new.payment_status = 'unpaid' and new.fee > 0 then
      v_title := new.reference_code || ' approved — payment needed';
      v_body := 'Pay ₱' || to_char(new.fee, 'FM999990.00') || ' online via QR Ph / e-wallet or in cash at the Barangay Hall.';
      v_tone := 'amber';
    else
      v_title := new.reference_code || ' approved';
      v_body := 'Your ' || v_doc || ' request is approved and being prepared.';
      v_tone := 'green';
    end if;
  elsif new.status = 'ready' then
    v_title := new.reference_code || ' is ready for pickup!';
    v_body := 'Claim your ' || v_doc || ' at the Barangay Hall (Mon–Fri, 8 AM–5 PM). Bring a valid ID.';
    v_tone := 'green';
  elsif new.status = 'released' then
    v_title := new.reference_code || ' released';
    v_body := 'Your ' || v_doc || ' has been marked released. Thank you!';
    v_tone := 'green';
  elsif new.status = 'rejected' then
    v_title := new.reference_code || ' was rejected';
    v_body := coalesce(new.staff_note, 'Check your request details for more information.');
    v_tone := 'red';
  else
    return null;
  end if;

  perform public.notify_user(
    new.requester_id, 'request', v_tone,
    v_title, v_body, '/app/requests/' || new.id::text
  );
  return null;
end $$;

drop trigger if exists trg_requests_notify on public.document_requests;
create trigger trg_requests_notify after insert or update on public.document_requests
  for each row execute function public.trg_notify_document_request();

-- C. Payment received (online or cash)
create or replace function public.trg_notify_payment()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_ref text;
  v_doc text;
begin
  select r.reference_code, d.name
    into v_ref, v_doc
    from public.document_requests r
    left join public.document_types d on d.code = r.document_type
   where r.id = new.request_id;

  -- Resident confirmation
  perform public.notify_user(
    new.payer_id, 'payment', 'green',
    'Payment received for ' || coalesce(v_ref, 'your request'),
    '₱' || to_char(new.amount, 'FM999990.00') || ' via ' || upper(new.method::text) || ' · Ref ' || new.reference_no,
    '/app/requests/' || new.request_id::text
  );

  -- Staff alert when paid online (so staff knows to prepare & mark ready)
  if new.method <> 'cash' then
    perform public.notify_staff(
      'payment', 'green',
      'Online payment received: ' || coalesce(v_ref, ''),
      coalesce(v_doc, 'Document') || ' paid ₱' || to_char(new.amount, 'FM999990.00') || ' via ' || upper(new.method::text) || '. Ready to prepare.',
      '/staff/requests?open=' || new.request_id::text,
      new.payer_id
    );
  end if;
  return null;
end $$;

drop trigger if exists trg_payments_notify on public.payments;
create trigger trg_payments_notify after insert on public.payments
  for each row execute function public.trg_notify_payment();

-- D. Project submitted to DPWH
create or replace function public.trg_notify_project_submit()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.verification_status = 'submitted' and old.verification_status is distinct from 'submitted' then
    perform public.notify_dpwh(
      'project', 'blue',
      'Project submitted for review: ' || new.title,
      coalesce(new.location, 'Barangay Talampas') || ' · All required documents and geotagged photos filed.',
      '/dpwh/projects/' || new.id::text
    );
  end if;
  return null;
end $$;

drop trigger if exists trg_projects_notify_submit on public.projects;
create trigger trg_projects_notify_submit after update on public.projects
  for each row execute function public.trg_notify_project_submit();

-- E. DPWH verdict recorded
create or replace function public.trg_notify_project_verdict()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_title text;
  v_tone text := case new.verdict when 'verified' then 'green' when 'flagged' then 'red' else 'amber' end;
  v_label text := case new.verdict when 'verified' then 'Verified' when 'flagged' then 'Flagged' else 'Needs revision' end;
begin
  select title into v_title from public.projects where id = new.project_id;
  perform public.notify_staff(
    'project', v_tone,
    'DPWH verdict (' || v_label || '): ' || coalesce(v_title, 'Project'),
    coalesce(new.remarks, 'Review completed by DPWH.'),
    '/staff/projects/' || new.project_id::text
  );
  return null;
end $$;

drop trigger if exists trg_project_verifications_notify on public.project_verifications;
create trigger trg_project_verifications_notify after insert on public.project_verifications
  for each row execute function public.trg_notify_project_verdict();

-- F. Citizen project report filed / updated
create or replace function public.trg_notify_project_report()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_title text;
begin
  select title into v_title from public.projects where id = new.project_id;

  if tg_op = 'INSERT' then
    perform public.notify_staff(
      'report', 'red',
      'New citizen report on ' || coalesce(v_title, 'project'),
      'Reason: ' || replace(new.reason, '_', ' ') || ' (reporter anonymous).',
      '/staff/reports'
    );
    perform public.notify_dpwh(
      'report', 'red',
      'New citizen report on ' || coalesce(v_title, 'project'),
      'Reason: ' || replace(new.reason, '_', ' ') || ' (reporter anonymous).',
      '/dpwh/reports'
    );
  elsif new.status is distinct from old.status or new.response is distinct from old.response then
    perform public.notify_user(
      new.reporter_id, 'report',
      case new.status when 'resolved' then 'green' when 'dismissed' then 'gray' else 'blue' end,
      'Update on your report: ' || coalesce(v_title, 'Project'),
      'Status: ' || replace(new.status, '_', ' ') || case when new.response is not null then ' — ' || new.response else '' end,
      '/app/reports'
    );
  end if;
  return null;
end $$;

drop trigger if exists trg_reports_notify on public.project_reports;
create trigger trg_reports_notify after insert or update on public.project_reports
  for each row execute function public.trg_notify_project_report();

-- Storage policy fix: allow staff to update/upsert project cover images
drop policy if exists "project-images: staff update" on storage.objects;
create policy "project-images: staff update" on storage.objects
  for update to authenticated
  using (bucket_id = 'project-images' and public.is_staff());

-- Enable Realtime for live notifications and global simulated clock sync
do $$ begin
  alter publication supabase_realtime add table public.notifications;
exception when duplicate_object then null; when undefined_object then null; end $$;

do $$ begin
  alter publication supabase_realtime add table public.app_settings;
exception when duplicate_object then null; when undefined_object then null; end $$;
