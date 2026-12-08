-- =====================================================================
-- OneSitio • Dynamic Barangay Settings, Announcements, Community Concerns
--            & Seed Project Coordinates for Interactive Map
-- Run AFTER schema.sql, address_format.sql, dpwh_verification.sql,
-- paymongo.sql, notifications_and_simulation.sql, and ai_and_admin.sql.
-- Safe to re-run (idempotent).
-- =====================================================================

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

drop policy if exists "app_settings: staff update" on public.app_settings;
create policy "app_settings: staff update" on public.app_settings
  for update to authenticated using (public.is_staff()) with check (public.is_staff());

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

-- Expand notifications.kind check constraint for announcements & concerns
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('verification', 'request', 'payment', 'project', 'report', 'announcement', 'concern', 'system'));

-- ---------------------------------------------------------------------
-- 2. BARANGAY ANNOUNCEMENTS & ADVISORIES
-- ---------------------------------------------------------------------
create table if not exists public.announcements (
  id          uuid primary key default gen_random_uuid(),
  title       text not null,
  body        text not null,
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

create or replace function public.before_announcement_write()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.created_at := coalesce(new.created_at, public.app_now());
    new.updated_at := new.created_at;
    new.created_by := coalesce(new.created_by, auth.uid());
  else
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
  if new.published and (tg_op = 'INSERT' or old.published = false) then
    insert into public.notifications (user_id, kind, tone, title, body, link, created_at)
    select p.id, 'announcement', v_tone,
           'Barangay ' || initcap(new.category) || ': ' || new.title,
           left(new.body, 160),
           '/app',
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

create table if not exists public.community_concerns (
  id              uuid primary key default gen_random_uuid(),
  ticket_code     text not null unique default ('CON-' || lpad(nextval('public.concern_code_seq')::text, 4, '0')),
  reporter_id     uuid not null references public.profiles (id) on delete cascade default auth.uid(),
  category        text not null check (category in ('streetlight', 'drainage', 'garbage', 'road', 'peace_order', 'health', 'other')),
  priority        text not null default 'normal' check (priority in ('low', 'normal', 'urgent')),
  purok           text,
  location_detail text,
  title           text not null,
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

create or replace function public.before_concern_write()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;
  if tg_op = 'INSERT' then
    new.reporter_id := auth.uid();
    new.status := 'open';
    new.staff_response := null;
    new.handled_by := null;
    new.handled_at := null;
    new.created_at := public.app_now();
    new.updated_at := public.app_now();
  else
    new.ticket_code := old.ticket_code;
    new.reporter_id := old.reporter_id;
    new.created_at := old.created_at;
    new.updated_at := public.app_now();
    if new.status is distinct from old.status or new.staff_response is distinct from old.staff_response then
      new.handled_by := auth.uid();
      new.handled_at := public.app_now();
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
  if tg_op = 'INSERT' then
    perform public.notify_staff(
      'concern',
      case when new.priority = 'urgent' then 'red' else 'amber' end,
      'New concern ' || new.ticket_code || ': ' || new.title,
      coalesce(new.purok || ' · ', '') || replace(new.category, '_', ' ') || ' (' || new.priority || ')',
      '/staff/concerns',
      new.reporter_id
    );
  elsif new.status is distinct from old.status or new.staff_response is distinct from old.staff_response then
    perform public.notify_user(
      new.reporter_id,
      'concern',
      case new.status when 'resolved' then 'green' when 'closed' then 'gray' else 'blue' end,
      new.ticket_code || ' updated: ' || replace(new.status, '_', ' '),
      coalesce(new.staff_response, new.title),
      '/app/concerns'
    );
  end if;
  return null;
end $$;

drop trigger if exists trg_concerns_notify on public.community_concerns;
create trigger trg_concerns_notify after insert or update on public.community_concerns
  for each row execute function public.trg_notify_concern();

-- Private storage bucket for concern photos
insert into storage.buckets (id, name, public) values ('concern-photos', 'concern-photos', false)
on conflict (id) do nothing;

drop policy if exists "concern-photos: upload own" on storage.objects;
create policy "concern-photos: upload own" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'concern-photos' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "concern-photos: read own or staff" on storage.objects;
create policy "concern-photos: read own or staff" on storage.objects
  for select to authenticated
  using (bucket_id = 'concern-photos' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_staff()));

-- Enable Realtime on announcements so updates appear live
do $$ begin
  alter publication supabase_realtime add table public.announcements;
exception when duplicate_object then null; when undefined_object then null; end $$;
