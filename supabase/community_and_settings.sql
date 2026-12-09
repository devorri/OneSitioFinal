-- =====================================================================
-- OneSitio • Dynamic Barangay Settings, Announcements, Community Concerns
--            & Seed Project Coordinates for Interactive Map
-- Recommended order: Run AFTER schema.sql, address_format.sql,
-- dpwh_verification.sql, paymongo.sql, notifications_and_simulation.sql,
-- and ai_and_admin.sql.
-- Hardened & idempotent: safe to re-run (and won't crash on missing
-- optional prerequisites).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 0. PREREQUISITE GUARDS (app_settings, app_now(), project coordinates)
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

do $$ begin
  if to_regprocedure('public.app_now()') is null then
    execute $fn$
      create function public.app_now()
      returns timestamptz language sql stable security definer set search_path = public as $b$
        select now() + make_interval(secs => coalesce((select time_offset_seconds from public.app_settings where id = 1), 0));
      $b$;
    $fn$;
    grant execute on function public.app_now() to anon, authenticated;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 1. EDITABLE BARANGAY SETTINGS & FAQS (public.app_settings)
-- ---------------------------------------------------------------------
alter table public.app_settings add column if not exists barangay_name      text not null default 'Sangguniang Barangay ng Talampas';
alter table public.app_settings add column if not exists hall_address       text not null default 'Barangay Talampas, Bustos, Bulacan 3007';
alter table public.app_settings add column if not exists office_hours_label text not null default 'Monday – Friday, 8:00 AM – 5:00 PM';
alter table public.app_settings add column if not exists open_hour          int  not null default 8  check (open_hour between 0 and 23);
alter table public.app_settings add column if not exists close_hour         int  not null default 17 check (close_hour between 1 and 24);
alter table public.app_settings add column if not exists contact_phone      text;
alter table public.app_settings add column if not exists contact_email      text;
alter table public.app_settings add column if not exists captain_name       text not null default 'Hon. Punong Barangay';
alter table public.app_settings add column if not exists secretary_name     text not null default 'Barangay Secretary';
alter table public.app_settings add column if not exists treasurer_name     text not null default 'Barangay Treasurer';
alter table public.app_settings add column if not exists faqs               jsonb not null default '[
  {"q":"Sino ang maaaring gumawa ng OneSitio account?","a":"Lahat ng residente ng Barangay Talampas na 15 taong gulang pataas. Para sa edad 15–17, puwede ang School ID. Ang head of household ay puwedeng mag-request para sa mga anak o nakatatandang kasama sa bahay."},
  {"q":"Paano nabe-verify ang aking account?","a":"I-upload ang litrato ng valid ID at isang selfie. Babasahin ng OCR ang ID para mapabilis ang pag-check, pero ang Kalihim ng Barangay pa rin ang mag-aapruba bago ka makapag-request."},
  {"q":"Paano magbayad?","a":"Kapag naaprubahan ang request, puwede kang magbayad online (GCash, Maya, QR Ph, o card) o ng cash sa Barangay Hall. Libre ang Certificate of Indigency."},
  {"q":"Ano ang “tamper-evident” ledger?","a":"Bawat alokasyon, koleksyon, at gastos ay naitatala bilang sunod-sunod na block na may SHA-256 hash ng nauna. Kapag may binago, masisira ang chain — at puwede itong i-check ng kahit sino sa Transparency page."}
]'::jsonb;

-- Ensure open_hour < close_hour and auto-stamp updated_at / updated_by
alter table public.app_settings drop constraint if exists app_settings_hours_order_check;
alter table public.app_settings add constraint app_settings_hours_order_check
  check (open_hour < close_hour);

create or replace function public.before_app_settings_write()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.id := 1;
  new.updated_at := now();
  if auth.uid() is not null then
    new.updated_by := auth.uid();
  end if;
  return new;
end $$;

drop trigger if exists trg_app_settings_write on public.app_settings;
create trigger trg_app_settings_write before update on public.app_settings
  for each row execute function public.before_app_settings_write();

drop policy if exists "app_settings: staff update" on public.app_settings;
create policy "app_settings: staff update" on public.app_settings
  for update to authenticated using (public.is_staff()) with check (public.is_staff());

grant select on public.app_settings to anon, authenticated;
grant update on public.app_settings to authenticated;

-- Ensure projects table has coordinate columns (even if dpwh_verification.sql wasn't run yet)
alter table public.projects add column if not exists latitude  double precision;
alter table public.projects add column if not exists longitude double precision;

-- Give seeded sample projects real Barangay Talampas, Bustos, Bulacan coordinates
-- (only if latitude/longitude are currently null) so the interactive map works immediately
update public.projects
   set latitude = 14.9584, longitude = 120.9168
 where title like 'Flood Mitigation%' and latitude is null;

update public.projects
   set latitude = 14.9562, longitude = 120.9204
 where title like 'Solar Streetlighting%' and latitude is null;

update public.projects
   set latitude = 14.9571, longitude = 120.9183
 where title like 'Health Center%' and latitude is null;

-- Expand notifications.kind check constraint for announcements & concerns (if notifications table exists)
do $$ begin
  if to_regclass('public.notifications') is not null then
    alter table public.notifications drop constraint if exists notifications_kind_check;
    alter table public.notifications add constraint notifications_kind_check
      check (kind in ('verification', 'request', 'payment', 'project', 'report', 'announcement', 'concern', 'system'));
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 2. BARANGAY ANNOUNCEMENTS & ADVISORIES
-- ---------------------------------------------------------------------
create table if not exists public.announcements (
  id          uuid primary key default gen_random_uuid(),
  title       text not null check (char_length(trim(title)) > 0),
  body        text not null check (char_length(trim(body)) > 0),
  category    text not null default 'general' check (category in ('general', 'advisory', 'emergency', 'event', 'health', 'assistance')),
  pinned      boolean not null default false,
  published   boolean not null default true,
  expires_at  timestamptz,
  created_by  uuid references public.profiles (id) default auth.uid(),
  created_at  timestamptz not null default public.app_now(),
  updated_at  timestamptz not null default public.app_now()
);
create index if not exists announcements_pub_idx on public.announcements (published, pinned desc, created_at desc);

alter table public.announcements enable row level security;

drop policy if exists "announcements: public read published" on public.announcements;
create policy "announcements: public read published" on public.announcements
  for select to anon, authenticated using (published = true or public.is_staff());

drop policy if exists "announcements: staff manage" on public.announcements;
create policy "announcements: staff manage" on public.announcements
  for all to authenticated using (public.is_staff()) with check (public.is_staff());

grant select on public.announcements to anon, authenticated;
grant insert, update, delete on public.announcements to authenticated;

create or replace function public.before_announcement_write()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.created_at := coalesce(new.created_at, public.app_now());
    new.updated_at := new.created_at;
    new.created_by := coalesce(new.created_by, auth.uid());
  else
    new.created_at := old.created_at;
    new.created_by := old.created_by;
    new.updated_at := public.app_now();
  end if;
  return new;
end $$;

drop trigger if exists trg_announcements_write on public.announcements;
create trigger trg_announcements_write before insert or update on public.announcements
  for each row execute function public.before_announcement_write();

-- Notify all residents whenever staff publishes a new announcement
create or replace function public.trg_notify_announcement()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_tone text := case new.category
                   when 'emergency' then 'red'
                   when 'advisory'  then 'amber'
                   when 'health'    then 'green'
                   else 'blue'
                 end;
begin
  if to_regclass('public.notifications') is null then
    return null;
  end if;
  if new.published and (tg_op = 'INSERT' or old.published = false) then
    insert into public.notifications (user_id, kind, tone, title, body, link, created_at)
    select p.id, 'announcement', v_tone,
           'Barangay ' || initcap(new.category) || ': ' || new.title,
           left(new.body, 160),
           '/app/announcements',
           public.app_now()
      from public.profiles p
     where p.role::text = 'resident';
  end if;
  return null;
end $$;

drop trigger if exists trg_announcements_notify on public.announcements;
create trigger trg_announcements_notify after insert or update on public.announcements
  for each row execute function public.trg_notify_announcement();

-- Seed initial announcements only when empty
do $$ begin
  if not exists (select 1 from public.announcements) then
    insert into public.announcements (title, body, category, pinned, published)
    values
      ('Online Document Requests Now Open 24/7',
       'Maaari nang mag-request ng Barangay Clearance, Certificate of Indigency, Residency, at Business Clearance online sa OneSitio. Ang pagkuha ng dokumento ay tuwing Lunes hanggang Biyernes, 8:00 AM – 5:00 PM sa Barangay Hall.',
       'advisory', true, true),
      ('Libreng Konsultasyon at Bakuna sa Health Center',
       'Inaanyayahan ang lahat ng residente ng Purok 1–7 para sa libreng check-up at bakuna tuwing Miyerkules, 8:00 AM – 12:00 NN sa Barangay Talampas Health Center.',
       'health', false, true);
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 3. RESIDENT COMMUNITY CONCERNS / HELPDESK
-- ---------------------------------------------------------------------
create sequence if not exists public.concern_code_seq start 1001;
grant usage, select on sequence public.concern_code_seq to authenticated;

create table if not exists public.community_concerns (
  id              uuid primary key default gen_random_uuid(),
  ticket_code     text not null unique default ('CON-' || lpad(nextval('public.concern_code_seq')::text, 4, '0')),
  reporter_id     uuid not null references public.profiles (id) on delete cascade default auth.uid(),
  category        text not null check (category in ('streetlight', 'drainage', 'garbage', 'road', 'peace_order', 'health', 'other')),
  priority        text not null default 'normal' check (priority in ('low', 'normal', 'urgent')),
  purok           text,
  location_detail text,
  title           text not null check (char_length(trim(title)) > 0),
  description     text not null check (char_length(trim(description)) >= 15),
  photo_path      text,
  latitude        double precision,
  longitude       double precision,
  status          text not null default 'open' check (status in ('open', 'in_progress', 'resolved', 'closed')),
  staff_response  text,
  handled_by      uuid references public.profiles (id),
  handled_at      timestamptz,
  created_at      timestamptz not null default public.app_now(),
  updated_at      timestamptz not null default public.app_now()
);
create index if not exists community_concerns_reporter_idx on public.community_concerns (reporter_id, created_at desc);
create index if not exists community_concerns_status_idx on public.community_concerns (status, created_at desc);

alter table public.community_concerns enable row level security;

drop policy if exists "concerns: read own or staff" on public.community_concerns;
create policy "concerns: read own or staff" on public.community_concerns
  for select to authenticated using (reporter_id = auth.uid() or public.is_staff());

drop policy if exists "concerns: verified residents create" on public.community_concerns;
create policy "concerns: verified residents create" on public.community_concerns
  for insert to authenticated with check (
    reporter_id = auth.uid()
    and (
      exists (select 1 from public.profiles where id = auth.uid() and verification_status = 'verified')
      or public.is_staff()
    )
  );

drop policy if exists "concerns: staff update" on public.community_concerns;
create policy "concerns: staff update" on public.community_concerns
  for update to authenticated using (public.is_staff()) with check (public.is_staff());

drop policy if exists "concerns: staff delete" on public.community_concerns;
create policy "concerns: staff delete" on public.community_concerns
  for delete to authenticated using (public.is_staff());

grant select, insert, update, delete on public.community_concerns to authenticated;

create or replace function public.before_concern_write()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_now timestamptz := public.app_now();
begin
  if auth.uid() is null then return new; end if;
  if tg_op = 'INSERT' then
    -- Anti-spam rate limit: max 1 concern every 5 minutes and 3 concerns per 24 hours per resident
    if not public.is_staff() then
      if exists (
        select 1 from public.community_concerns
         where reporter_id = auth.uid()
           and created_at > v_now - interval '5 minutes'
      ) then
        raise exception 'Please wait 5 minutes before submitting another community concern.';
      end if;
      if (
        select count(*) from public.community_concerns
         where reporter_id = auth.uid()
           and created_at > v_now - interval '24 hours'
      ) >= 3 then
        raise exception 'Daily limit reached: you can submit up to 3 community concerns per 24 hours.';
      end if;
    end if;
    new.reporter_id := auth.uid();
    new.status := 'open';
    new.staff_response := null;
    new.handled_by := null;
    new.handled_at := null;
    new.created_at := v_now;
    new.updated_at := v_now;
  else
    new.ticket_code := old.ticket_code;
    new.reporter_id := old.reporter_id;
    new.created_at := old.created_at;
    new.updated_at := v_now;
    if new.status is distinct from old.status or new.staff_response is distinct from old.staff_response then
      new.handled_by := auth.uid();
      new.handled_at := v_now;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists trg_concerns_write on public.community_concerns;
create trigger trg_concerns_write before insert or update on public.community_concerns
  for each row execute function public.before_concern_write();

create or replace function public.trg_notify_concern()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if to_regclass('public.notifications') is null then
    return null;
  end if;
  if tg_op = 'INSERT' then
    if to_regprocedure('public.notify_staff(text,text,text,text,text,uuid)') is not null then
      perform public.notify_staff(
        'concern',
        case when new.priority = 'urgent' then 'red' else 'amber' end,
        'New concern ' || new.ticket_code || ': ' || new.title,
        coalesce(new.purok || ' · ', '') || replace(new.category, '_', ' ') || ' (' || new.priority || ')',
        '/staff/concerns',
        new.reporter_id
      );
    end if;
  elsif new.status is distinct from old.status or new.staff_response is distinct from old.staff_response then
    if to_regprocedure('public.notify_user(uuid,text,text,text,text,text)') is not null then
      perform public.notify_user(
        new.reporter_id,
        'concern',
        case new.status when 'resolved' then 'green' when 'closed' then 'gray' else 'blue' end,
        new.ticket_code || ' updated: ' || replace(new.status, '_', ' '),
        coalesce(new.staff_response, new.title),
        '/app/concerns'
      );
    end if;
  end if;
  return null;
end $$;

drop trigger if exists trg_concerns_notify on public.community_concerns;
create trigger trg_concerns_notify after insert or update on public.community_concerns
  for each row execute function public.trg_notify_concern();

-- Private storage bucket for concern photos (5 MB max, images only)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('concern-photos', 'concern-photos', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "concern-photos: upload own" on storage.objects;
create policy "concern-photos: upload own" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'concern-photos' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "concern-photos: update own" on storage.objects;
create policy "concern-photos: update own" on storage.objects
  for update to authenticated
  using (bucket_id = 'concern-photos' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'concern-photos' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "concern-photos: read own or staff" on storage.objects;
create policy "concern-photos: read own or staff" on storage.objects
  for select to authenticated
  using (bucket_id = 'concern-photos' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_staff()));

drop policy if exists "concern-photos: delete own or staff" on storage.objects;
create policy "concern-photos: delete own or staff" on storage.objects
  for delete to authenticated
  using (bucket_id = 'concern-photos' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_staff()));

-- Enable Realtime on announcements, app_settings, and community_concerns
do $$ begin
  alter publication supabase_realtime add table public.announcements;
exception when duplicate_object then null; when undefined_object then null; end $$;

do $$ begin
  alter publication supabase_realtime add table public.app_settings;
exception when duplicate_object then null; when undefined_object then null; end $$;

do $$ begin
  alter publication supabase_realtime add table public.community_concerns;
exception when duplicate_object then null; when undefined_object then null; end $$;

-- ---------------------------------------------------------------------
-- 4. CITIZEN PROJECT REPORT RATE LIMIT (1 report per project / 24 hours)
-- ---------------------------------------------------------------------
do $$ begin
  if to_regclass('public.project_reports') is not null then
    execute $fn$
      create or replace function public.before_report_write()
      returns trigger language plpgsql security definer set search_path = public as $b$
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
            new.handled_at := v_now;
          end if;
        end if;
        return new;
      end $b$;
    $fn$;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 5. DOCUMENT REQUEST ANTI-SPAM RATE LIMIT (1 per 60s, max 5 per 24h)
-- ---------------------------------------------------------------------
create or replace function public.check_document_request_rate_limit()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_now timestamptz := public.app_now();
begin
  if auth.uid() is null or public.is_staff() then
    return new;
  end if;
  if exists (
    select 1 from public.document_requests
     where requester_id = auth.uid()
       and created_at > v_now - interval '60 seconds'
  ) then
    raise exception 'Please wait 1 minute before submitting another document request.';
  end if;
  if (
    select count(*) from public.document_requests
     where requester_id = auth.uid()
       and created_at > v_now - interval '24 hours'
  ) >= 5 then
    raise exception 'Daily limit reached: you can submit up to 5 document requests per 24 hours.';
  end if;
  return new;
end $$;

drop trigger if exists trg_requests_rate_limit on public.document_requests;
create trigger trg_requests_rate_limit before insert on public.document_requests
  for each row execute function public.check_document_request_rate_limit();

-- ---------------------------------------------------------------------
-- 6. PROJECT MILESTONE PROGRESS AUTO-SCALING (fixed weights = 100%)
--    Mirrors computeProjectMilestones() in src/lib/projectChecklist.ts:
--      1. Planning & budget  — 20% (5 items × 4%)
--      2. Procurement        — 15% (3 items × 5%)
--      3. Award & contract   — 20% (4 items × 5%)
--      4. Implementation     — 25% (7% + 6% + 6% + 6%)
--      5. Completion         — 20% (2 items × 10%)
-- ---------------------------------------------------------------------
create or replace function public.enforce_new_project_milestone()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- Seed scripts (auth.uid() is null) keep their values; app-created projects always start at 0% Proposed
  if auth.uid() is not null then
    new.status := 'proposed';
    new.progress := 0;
  end if;
  return new;
end $$;

drop trigger if exists trg_projects_enforce_new_zero on public.projects;
create trigger trg_projects_enforce_new_zero before insert on public.projects
  for each row execute function public.enforce_new_project_milestone();

do $$ begin
  if to_regclass('public.project_files') is not null then
    execute $fn$
      create or replace function public.sync_project_milestone_progress()
      returns trigger language plpgsql security definer set search_path = public as $b$
      declare
        v_project_id uuid := coalesce(new.project_id, old.project_id);
        v_progress int := 0;
        v_has_ongoing boolean := false;
        v_has_completion_doc boolean := false;
        v_has_completion_photo boolean := false;
        v_cur_status public.project_status;
        v_cur_progress int;
        v_next_status public.project_status;
        rec record;
      begin
        select status, progress into v_cur_status, v_cur_progress
          from public.projects where id = v_project_id;
        if v_cur_status is null then
          return coalesce(new, old);
        end if;

        for rec in
          select distinct f.kind
            from public.project_files f
           where f.project_id = v_project_id
             and (f.category = 'document' or f.latitude is not null)
        loop
          case rec.kind
            when 'program_of_work', 'bill_of_materials', 'plans_specs', 'appropriation', 'photo_before' then
              v_progress := v_progress + 4;
            when 'procurement_posting', 'abstract_of_bids', 'bac_resolution',
                 'notice_of_award', 'contract', 'notice_to_proceed', 'contractor_credentials' then
              v_progress := v_progress + 5;
              v_has_ongoing := true;
            when 'accomplishment_report' then
              v_progress := v_progress + 7;
              v_has_ongoing := true;
            when 'photo_billboard', 'photo_materials', 'photo_during' then
              v_progress := v_progress + 6;
              v_has_ongoing := true;
            when 'certificate_completion' then
              v_progress := v_progress + 10;
              v_has_ongoing := true;
              v_has_completion_doc := true;
            when 'photo_after' then
              v_progress := v_progress + 10;
              v_has_ongoing := true;
              v_has_completion_photo := true;
            else
              null;
          end case;
        end loop;

        v_progress := greatest(0, least(100, v_progress));

        v_next_status := v_cur_status;
        if v_progress >= 100 and v_has_completion_doc and v_has_completion_photo then
          v_next_status := 'completed';
        elsif v_has_ongoing then
          v_next_status := 'ongoing';
        elsif v_cur_status = 'completed' then
          v_next_status := 'ongoing';
        end if;

        if v_cur_progress is distinct from v_progress or v_cur_status is distinct from v_next_status then
          update public.projects
             set progress = v_progress,
                 status = v_next_status
           where id = v_project_id;
        end if;

        return coalesce(new, old);
      end $b$;
    $fn$;

    drop trigger if exists trg_project_files_sync_progress on public.project_files;
    create trigger trg_project_files_sync_progress
      after insert or update or delete on public.project_files
      for each row execute function public.sync_project_milestone_progress();
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 7. FORGOT-PASSWORD 15-MIN EMAIL OTP STORE (service_role only)
-- ---------------------------------------------------------------------
create table if not exists public.password_reset_otps (
  id         uuid primary key default gen_random_uuid(),
  email      text not null,
  code_hash  text not null,
  attempts   int not null default 0,
  expires_at timestamptz not null,
  used_at    timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists password_reset_otps_email_idx
  on public.password_reset_otps (lower(email), created_at desc);

alter table public.password_reset_otps enable row level security;
revoke all on public.password_reset_otps from public, anon, authenticated;
grant all on public.password_reset_otps to service_role;

-- ---------------------------------------------------------------------
-- 8. GENDER FIELD (PROFILES & HOUSEHOLD MEMBERS) + NAME CHANGE REQUESTS
-- ---------------------------------------------------------------------
alter table public.profiles add column if not exists gender text;
alter table public.household_members add column if not exists gender text;

-- Update handle_new_user() so gender from registration metadata is saved automatically
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  m jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  v_full text := coalesce(m ->> 'full_name', m ->> 'name', '');
begin
  if coalesce(m ->> 'first_name', '') = '' and v_full <> '' then
    m := m || jsonb_build_object(
      'first_name', coalesce(m ->> 'given_name', regexp_replace(v_full, '\s+\S+$', '')),
      'last_name',  coalesce(m ->> 'family_name', case when v_full ~ '\s' then regexp_replace(v_full, '^.*\s', '') else '' end)
    );
  end if;

  insert into public.profiles (
    id, email, first_name, middle_name, last_name, suffix, birth_date, gender, civil_status,
    mobile, purok, street_address, is_household_head, id_type, id_number, ocr_text, avatar_url
  ) values (
    new.id,
    new.email,
    coalesce(m ->> 'first_name', ''),
    nullif(m ->> 'middle_name', ''),
    coalesce(m ->> 'last_name', ''),
    nullif(m ->> 'suffix', ''),
    nullif(m ->> 'birth_date', '')::date,
    nullif(m ->> 'gender', ''),
    nullif(m ->> 'civil_status', ''),
    nullif(m ->> 'mobile', ''),
    nullif(m ->> 'purok', ''),
    nullif(m ->> 'street_address', ''),
    coalesce((m ->> 'is_household_head')::boolean, false),
    nullif(m ->> 'id_type', ''),
    nullif(m ->> 'id_number', ''),
    nullif(m ->> 'ocr_text', ''),
    nullif(coalesce(m ->> 'avatar_url', m ->> 'picture'), '')
  )
  on conflict (id) do nothing;
  return new;
end $$;

-- Name change requests (resident submits, Barangay Admin approves/rejects)
create table if not exists public.name_change_requests (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references public.profiles (id) on delete cascade default auth.uid(),
  old_first_name  text not null,
  old_middle_name text,
  old_last_name   text not null,
  old_suffix      text,
  new_first_name  text not null,
  new_middle_name text,
  new_last_name   text not null,
  new_suffix      text,
  reason          text not null check (char_length(trim(reason)) >= 5),
  status          text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  admin_note      text,
  reviewed_by     uuid references public.profiles (id),
  reviewed_at     timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists name_change_requests_user_idx on public.name_change_requests (user_id, created_at desc);
create index if not exists name_change_requests_status_idx on public.name_change_requests (status, created_at desc);
create unique index if not exists name_change_requests_one_pending
  on public.name_change_requests (user_id) where status = 'pending';

create or replace function public.before_name_change_insert()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_now timestamptz := public.app_now();
  v_p record;
begin
  if auth.uid() is null then return new; end if;

  if exists (
    select 1 from public.name_change_requests
     where user_id = auth.uid()
       and status = 'pending'
  ) then
    raise exception 'You already have a pending name change request awaiting admin review.';
  end if;

  if exists (
    select 1 from public.name_change_requests
     where user_id = auth.uid()
       and created_at > v_now - interval '24 hours'
  ) then
    raise exception 'Please wait 24 hours before submitting another name change request.';
  end if;

  select first_name, middle_name, last_name, suffix into v_p
    from public.profiles where id = auth.uid();

  new.user_id := auth.uid();
  new.old_first_name := coalesce(v_p.first_name, '');
  new.old_middle_name := v_p.middle_name;
  new.old_last_name := coalesce(v_p.last_name, '');
  new.old_suffix := v_p.suffix;
  new.new_first_name := trim(new.new_first_name);
  new.new_middle_name := nullif(trim(coalesce(new.new_middle_name, '')), '');
  new.new_last_name := trim(new.new_last_name);
  new.new_suffix := nullif(trim(coalesce(new.new_suffix, '')), '');
  new.reason := trim(new.reason);

  if new.new_first_name = '' or new.new_last_name = '' then
    raise exception 'First name and last name are required.';
  end if;
  if new.new_first_name = new.old_first_name
     and coalesce(new.new_middle_name, '') = coalesce(new.old_middle_name, '')
     and new.new_last_name = new.old_last_name
     and coalesce(new.new_suffix, '') = coalesce(new.old_suffix, '') then
    raise exception 'The requested name is identical to your current name.';
  end if;

  new.status := 'pending';
  new.admin_note := null;
  new.reviewed_by := null;
  new.reviewed_at := null;
  new.created_at := v_now;
  new.updated_at := v_now;
  return new;
end $$;

drop trigger if exists trg_name_change_before_insert on public.name_change_requests;
create trigger trg_name_change_before_insert before insert on public.name_change_requests
  for each row execute function public.before_name_change_insert();

create or replace function public.notify_name_change_submitted()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if to_regclass('public.notifications') is not null then
    insert into public.notifications (user_id, kind, tone, title, body, link, created_at)
    select p.id, 'system', 'amber',
           'Name change request: ' || trim(new.old_first_name || ' ' || new.old_last_name),
           'Requested: ' || trim(new.new_first_name || ' ' || coalesce(new.new_middle_name || ' ', '') || new.new_last_name || coalesce(' ' || new.new_suffix, '')),
           '/admin/residents/' || new.user_id,
           public.app_now()
      from public.profiles p
     where p.role in ('secretary', 'treasurer', 'captain', 'admin');
  end if;
  return new;
end $$;

drop trigger if exists trg_name_change_notify on public.name_change_requests;
create trigger trg_name_change_notify after insert on public.name_change_requests
  for each row execute function public.notify_name_change_submitted();

-- Admin RPC: approve or reject a name change request (atomically updates profiles on approval)
create or replace function public.review_name_change_request(
  p_request_id uuid,
  p_decision text,
  p_admin_note text default null
) returns void language plpgsql security definer set search_path = public as $$
declare
  v_req public.name_change_requests%rowtype;
  v_now timestamptz := public.app_now();
  v_new_full text;
begin
  if not public.is_staff() then
    raise exception 'Only the Barangay Admin can review name change requests.';
  end if;
  if p_decision not in ('approved', 'rejected') then
    raise exception 'Invalid decision.';
  end if;
  if p_decision = 'rejected' and coalesce(trim(p_admin_note), '') = '' then
    raise exception 'Please add an admin note explaining why the request was declined.';
  end if;

  select * into v_req from public.name_change_requests where id = p_request_id for update;
  if not found then
    raise exception 'Name change request not found.';
  end if;
  if v_req.status <> 'pending' then
    raise exception 'This name change request has already been reviewed.';
  end if;

  update public.name_change_requests
     set status = p_decision,
         admin_note = nullif(trim(coalesce(p_admin_note, '')), ''),
         reviewed_by = auth.uid(),
         reviewed_at = v_now,
         updated_at = v_now
   where id = p_request_id;

  v_new_full := trim(v_req.new_first_name || ' ' || coalesce(v_req.new_middle_name || ' ', '') || v_req.new_last_name || coalesce(' ' || v_req.new_suffix, ''));

  if p_decision = 'approved' then
    update public.profiles
       set first_name = v_req.new_first_name,
           middle_name = v_req.new_middle_name,
           last_name = v_req.new_last_name,
           suffix = v_req.new_suffix,
           updated_at = v_now
     where id = v_req.user_id;
  end if;

  if to_regclass('public.notifications') is not null then
    insert into public.notifications (user_id, kind, tone, title, body, link, created_at)
    values (
      v_req.user_id,
      'system',
      case when p_decision = 'approved' then 'green' else 'red' end,
      case when p_decision = 'approved' then 'Name change approved' else 'Name change request declined' end,
      case when p_decision = 'approved'
           then 'Your profile name has been updated to ' || v_new_full || '.'
           else coalesce(nullif(trim(p_admin_note), ''), 'Please review the admin remarks on your profile.') end,
      '/app/profile',
      v_now
    );
  end if;
end $$;

grant execute on function public.review_name_change_request(uuid, text, text) to authenticated;

alter table public.name_change_requests enable row level security;
grant select, insert, update on public.name_change_requests to authenticated;

drop policy if exists "name_change: read own or admin" on public.name_change_requests;
create policy "name_change: read own or admin" on public.name_change_requests
  for select to authenticated using (user_id = auth.uid() or public.is_staff());

drop policy if exists "name_change: insert own" on public.name_change_requests;
create policy "name_change: insert own" on public.name_change_requests
  for insert to authenticated with check (user_id = auth.uid());

drop policy if exists "name_change: admin update" on public.name_change_requests;
create policy "name_change: admin update" on public.name_change_requests
  for update to authenticated using (public.is_staff()) with check (public.is_staff());

do $$ begin
  alter publication supabase_realtime add table public.name_change_requests;
exception when duplicate_object then null; when undefined_object then null; end $$;

-- ---------------------------------------------------------------------
-- 9. ENABLE REALTIME BROADCASTS FOR ALL LIVE PORTAL TABLES
--    Idempotent: safely skips any table already in supabase_realtime.
-- ---------------------------------------------------------------------
do $$
declare
  t text;
  tables text[] := array[
    'notifications',
    'profiles',
    'household_members',
    'document_requests',
    'request_events',
    'payments',
    'ledger_blocks',
    'projects',
    'project_files',
    'project_verifications',
    'project_reports',
    'announcements',
    'app_settings',
    'community_concerns',
    'name_change_requests'
  ];
begin
  foreach t in array tables loop
    if to_regclass('public.' || t) is not null then
      begin
        execute format('alter publication supabase_realtime add table public.%I', t);
      exception
        when duplicate_object then null;
        when undefined_object then null;
      end;
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 10. ENSURE AI COLUMNS, PAYMONGO CHECKOUTS & AUTO-READY ONLINE PAYMENT
--     When QR Ph / GCash / Maya / Card payment succeeds via PayMongo,
--     automatically flip approved requests -> ready (unlike cash payment).
-- ---------------------------------------------------------------------
alter table public.profiles add column if not exists ai_verification jsonb;
alter table public.profiles add column if not exists ai_checked_at timestamptz;

create table if not exists public.paymongo_checkouts (
  id            text primary key,
  request_id    uuid not null references public.document_requests (id) on delete cascade,
  amount        numeric(10, 2) not null,
  checkout_url  text,
  kind          text not null default 'checkout' check (kind in ('checkout', 'qrph')),
  qr_image      text,
  test_url      text,
  expires_at    timestamptz,
  status        text not null default 'pending' check (status in ('pending', 'paid', 'expired')),
  payment_id    text,
  method        text,
  livemode      boolean not null default false,
  created_by    uuid references public.profiles (id),
  created_at    timestamptz not null default now(),
  paid_at       timestamptz
);
alter table public.paymongo_checkouts alter column checkout_url drop not null;
alter table public.paymongo_checkouts add column if not exists kind text not null default 'checkout';
alter table public.paymongo_checkouts add column if not exists qr_image text;
alter table public.paymongo_checkouts add column if not exists test_url text;
alter table public.paymongo_checkouts add column if not exists expires_at timestamptz;
alter table public.paymongo_checkouts drop constraint if exists paymongo_checkouts_kind_check;
alter table public.paymongo_checkouts add constraint paymongo_checkouts_kind_check check (kind in ('checkout', 'qrph'));
create index if not exists paymongo_checkouts_request_idx on public.paymongo_checkouts (request_id, created_at desc);

alter table public.paymongo_checkouts enable row level security;
drop policy if exists "checkouts: read own or staff" on public.paymongo_checkouts;
create policy "checkouts: read own or staff" on public.paymongo_checkouts
  for select to authenticated using (created_by = auth.uid() or public.is_staff());

create or replace function public.confirm_online_payment(
  p_checkout_id text,
  p_payment_id text,
  p_method text,
  p_amount_centavos bigint,
  p_livemode boolean default false
) returns text language plpgsql security definer set search_path = public, extensions as $$
declare
  c public.paymongo_checkouts;
  r public.document_requests;
  v_method public.payment_method;
  v_now timestamptz := public.app_now();
  v_next_status public.request_status;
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

  v_next_status := case when r.status = 'approved' then 'ready'::public.request_status else r.status end;

  insert into public.payments (request_id, payer_id, amount, method, reference_no, created_at)
  values (r.id, r.requester_id, r.fee, v_method, p_payment_id, v_now);

  update public.document_requests
     set payment_status = 'paid',
         status = v_next_status
   where id = r.id;

  update public.paymongo_checkouts
     set status = 'paid', payment_id = p_payment_id, method = p_method, livemode = p_livemode, paid_at = v_now
   where id = c.id;

  insert into public.request_events (request_id, status, note, actor_id, created_at)
  values (r.id, v_next_status,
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

-- ---------------------------------------------------------------------
-- 11. WALK-IN CASH PAYMENT PENDING STATUS (`cash_pending`)
--     Resident selects "Pay cash at Hall" -> payment_status = 'cash_pending'
--     Admin receives cash at counter -> record_cash_payment() marks paid & ready!
-- ---------------------------------------------------------------------
alter type public.payment_status add value if not exists 'cash_pending';

create or replace function public.select_cash_payment(p_request_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  r public.document_requests;
  v_now timestamptz := public.app_now();
begin
  select * into r from public.document_requests where id = p_request_id for update;
  if r.id is null or r.requester_id <> auth.uid() then
    raise exception 'Request not found.';
  end if;
  if r.status <> 'approved' or r.fee <= 0 then
    raise exception 'This request is not awaiting payment.';
  end if;
  if r.payment_status = 'cash_pending' then
    return;
  end if;
  if r.payment_status <> 'unpaid' then
    raise exception 'This request is already paid.';
  end if;

  update public.document_requests
     set payment_status = 'cash_pending'
   where id = r.id;

  insert into public.request_events (request_id, status, note, actor_id, created_at)
  values (r.id, r.status,
          'Resident selected walk-in cash payment (₱' || to_char(r.fee, 'FM999990.00') || ') — pending payment at Barangay Hall counter',
          auth.uid(), v_now);

  if to_regclass('public.notifications') is not null then
    insert into public.notifications (user_id, kind, tone, title, body, link, created_at)
    select p.id, 'payment', 'blue',
           'Cash payment pending: ' || r.reference_code,
           'Resident chose walk-in cash (₱' || to_char(r.fee, 'FM999990.00') || ') at the Barangay Hall counter.',
           '/admin/requests?open=' || r.id,
           v_now
      from public.profiles p
     where p.role in ('secretary', 'treasurer', 'captain', 'admin');
  end if;
end $$;

grant execute on function public.select_cash_payment(uuid) to authenticated;

create or replace function public.record_cash_payment(p_request_id uuid)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare
  r public.document_requests;
  v_ref text;
  v_now timestamptz := public.app_now();
begin
  if not public.is_staff() then
    raise exception 'Only the Barangay Admin can record cash payments.';
  end if;
  select * into r from public.document_requests where id = p_request_id for update;
  if r.id is null then raise exception 'Request not found.'; end if;
  if r.payment_status in ('paid', 'waived') then raise exception 'Already paid.'; end if;

  v_ref := 'CASH-' || to_char(v_now, 'YYYYMMDD') || '-' || upper(substr(md5(gen_random_uuid()::text), 1, 6));

  insert into public.payments (request_id, payer_id, amount, method, reference_no, created_at)
  values (r.id, r.requester_id, r.fee, 'cash', v_ref, v_now);

  -- Resident is already at the Barangay Hall counter paying cash: skip "ready" and release immediately
  update public.document_requests
     set payment_status = 'paid',
         status = 'released',
         released_at = v_now
   where id = r.id;

  insert into public.request_events (request_id, status, note, actor_id, created_at)
  values (r.id, 'released',
          'Paid ₱' || to_char(r.fee, 'FM999990.00') || ' in cash at Barangay Hall • Ref ' || v_ref || ' • Released at counter',
          auth.uid(), v_now);

  insert into public.ledger_blocks (entry_type, fund, title, description, amount, reference, created_by)
  values ('collection', 'general', 'Document fee: ' || r.reference_code, 'Cash at Barangay Hall', r.fee, v_ref, auth.uid());

  return v_ref;
end $$;

grant execute on function public.record_cash_payment(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 12. ENSURE SERVICE_ROLE GRANTS FOR EDGE FUNCTIONS
--     Fixes "permission denied for table ..." in paymongo-checkout,
--     paymongo-webhook, ai-verify-id, and forgot-password-otp.
-- ---------------------------------------------------------------------
grant usage on schema public to service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant all on sequences to service_role;
