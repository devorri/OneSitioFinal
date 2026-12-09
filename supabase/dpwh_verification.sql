-- =====================================================================
-- OneSitio • DPWH verification, project documents & photos, citizen reports
-- Run AFTER schema.sql (Supabase → SQL Editor → paste → Run). Safe to re-run.
--
-- If you get "unsafe use of new value 'dpwh'", run only the first statement
-- (alter type ...) by itself once, then run the whole file again.
--
-- Make a DPWH verifier account:
--   1. Sign up normally in the app (e.g. engr.delacruz@dpwh.gov.ph)
--   2. update public.profiles set role = 'dpwh', verification_status = 'verified'
--      where email = 'engr.delacruz@dpwh.gov.ph';
--   They will land on /dpwh after signing in.
-- =====================================================================

alter type public.user_role add value if not exists 'dpwh';

-- ---------------------------------------------------------------------
-- ROLES — DPWH is NOT barangay staff
-- ---------------------------------------------------------------------
create or replace function public.is_staff()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role::text in ('secretary', 'treasurer', 'captain', 'admin')
  );
$$;

create or replace function public.is_dpwh()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role::text = 'dpwh');
$$;

-- ---------------------------------------------------------------------
-- PROJECTS — procurement details + verification state
-- ---------------------------------------------------------------------
alter table public.projects add column if not exists project_code         text;
alter table public.projects add column if not exists category             text;
alter table public.projects add column if not exists fund_source          text;
alter table public.projects add column if not exists procurement_mode     text;
alter table public.projects add column if not exists philgeps_ref         text;
alter table public.projects add column if not exists contract_amount      numeric(14, 2);
alter table public.projects add column if not exists contractor_license   text;
alter table public.projects add column if not exists contractor_address   text;
alter table public.projects add column if not exists latitude             double precision;
alter table public.projects add column if not exists longitude            double precision;
alter table public.projects add column if not exists verification_status  text not null default 'draft';
alter table public.projects add column if not exists submitted_at         timestamptz;
alter table public.projects add column if not exists verified_at          timestamptz;
alter table public.projects add column if not exists verified_by          uuid references public.profiles (id);
alter table public.projects add column if not exists verification_remarks text;

alter table public.projects drop constraint if exists projects_verification_status_check;
alter table public.projects add constraint projects_verification_status_check
  check (verification_status in ('draft', 'submitted', 'verified', 'needs_revision', 'flagged'));

-- Only the DPWH RPC may change verification fields. If the barangay edits money/contractor
-- details of a verified project, it automatically drops back to "needs revision".
create or replace function public.protect_project_verification()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or coalesce(current_setting('onesitio.verifying', true), '') = '1' then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.verification_status := 'draft';
    new.submitted_at := null;
    new.verified_at := null;
    new.verified_by := null;
    new.verification_remarks := null;
    return new;
  end if;

  new.verification_status := old.verification_status;
  new.submitted_at := old.submitted_at;
  new.verified_at := old.verified_at;
  new.verified_by := old.verified_by;
  new.verification_remarks := old.verification_remarks;

  if old.verification_status in ('verified', 'submitted') and (
       new.budget is distinct from old.budget
    or new.contract_amount is distinct from old.contract_amount
    or new.contractor is distinct from old.contractor
    or new.title is distinct from old.title
    or new.location is distinct from old.location
  ) then
    new.verification_status := 'needs_revision';
    new.verification_remarks := 'Budget, contractor, title or location was changed after submission. Re-submit for DPWH verification.';
    insert into public.ledger_blocks (entry_type, fund, title, description, amount, project_id)
    values ('adjustment', 'development', 'Project details changed after DPWH submission: ' || new.title,
            'Budget ' || old.budget || ' → ' || new.budget || ' • Contractor ' || coalesce(old.contractor, '—') || ' → ' || coalesce(new.contractor, '—'),
            0, new.id);
  end if;
  return new;
end $$;

drop trigger if exists trg_projects_protect_verification on public.projects;
create trigger trg_projects_protect_verification before insert or update on public.projects
  for each row execute function public.protect_project_verification();

-- ---------------------------------------------------------------------
-- PROJECT FILES — PDFs (documents) and geotagged photos
-- ---------------------------------------------------------------------
create table if not exists public.project_files (
  id           uuid primary key default gen_random_uuid(),
  project_id   uuid not null references public.projects (id) on delete cascade,
  category     text not null check (category in ('document', 'photo')),
  kind         text not null,
  title        text,
  file_path    text not null,
  file_url     text not null,
  file_name    text,
  mime_type    text,
  size_bytes   bigint,
  sha256       text not null,
  caption      text,
  taken_at     timestamptz,
  latitude     double precision,
  longitude    double precision,
  geo_source   text check (geo_source in ('exif', 'device', 'manual')),
  uploaded_by  uuid references public.profiles (id) default auth.uid(),
  created_at   timestamptz not null default now()
);
create index if not exists project_files_project_idx on public.project_files (project_id, kind);

-- every filed document/photo gets a ledger block holding its SHA-256 — swapping the file later is detectable
create or replace function public.log_project_file()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_title text;
begin
  select title into v_title from public.projects where id = new.project_id;
  insert into public.ledger_blocks (entry_type, fund, title, description, amount, reference, project_id)
  values ('project_update', 'development',
          case when new.category = 'photo' then 'Photo filed: ' else 'Document filed: ' end || coalesce(new.title, new.kind) || ' — ' || coalesce(v_title, ''),
          'sha256:' || new.sha256 ||
            case when new.latitude is not null then ' • geo:' || round(new.latitude::numeric, 6) || ',' || round(new.longitude::numeric, 6) else '' end,
          0, 'FILE-' || left(new.id::text, 8), new.project_id);
  return new;
end $$;

drop trigger if exists trg_project_files_log on public.project_files;
create trigger trg_project_files_log after insert on public.project_files
  for each row execute function public.log_project_file();

-- ---------------------------------------------------------------------
-- REQUIREMENTS — keep in sync with src/lib/projectChecklist.ts
-- ---------------------------------------------------------------------
create or replace function public.project_missing_requirements(p_project_id uuid)
returns text[] language plpgsql stable security definer set search_path = public as $$
declare
  v_status text;
  v_required text[];
  v_missing text[] := '{}';
  k text;
begin
  select status::text into v_status from public.projects where id = p_project_id;
  if v_status is null then
    return array['project_not_found'];
  end if;

  -- always: planning documents + "before" photo
  v_required := array['program_of_work', 'bill_of_materials', 'plans_specs', 'appropriation', 'photo_before'];

  if v_status in ('ongoing', 'completed') then
    v_required := v_required || array[
      'procurement_posting', 'abstract_of_bids', 'bac_resolution',
      'notice_of_award', 'contract', 'notice_to_proceed', 'contractor_credentials',
      'accomplishment_report',
      'photo_billboard', 'photo_materials', 'photo_during'];
  end if;

  if v_status = 'completed' then
    v_required := v_required || array['certificate_completion', 'photo_after'];
  end if;

  foreach k in array v_required loop
    if not exists (
      select 1 from public.project_files f
      where f.project_id = p_project_id and f.kind = k
        and (f.category = 'document' or f.latitude is not null)   -- photos must be geotagged
    ) then
      v_missing := v_missing || k;
    end if;
  end loop;
  return v_missing;
end $$;

-- ---------------------------------------------------------------------
-- DPWH VERIFICATIONS (append-only history)
-- ---------------------------------------------------------------------
create table if not exists public.project_verifications (
  id               uuid primary key default gen_random_uuid(),
  project_id       uuid not null references public.projects (id) on delete cascade,
  verifier_id      uuid not null references public.profiles (id),
  verdict          text not null check (verdict in ('verified', 'needs_revision', 'flagged')),
  remarks          text,
  site_inspected   boolean not null default false,
  inspection_date  date,
  checklist        jsonb not null default '{}'::jsonb,
  created_at       timestamptz not null default now()
);
create index if not exists project_verifications_project_idx on public.project_verifications (project_id, created_at desc);

-- barangay staff: send the project to DPWH
create or replace function public.submit_project_for_verification(p_project_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_missing text[];
  v_title text;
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
     set verification_status = 'submitted', submitted_at = now(), verification_remarks = null
   where id = p_project_id
   returning title into v_title;

  insert into public.ledger_blocks (entry_type, fund, title, description, amount, project_id)
  values ('project_update', 'development', 'Submitted to DPWH for verification: ' || v_title,
          'All required documents and geotagged photos were filed.', 0, p_project_id);
end $$;

-- DPWH: record a verdict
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

  insert into public.project_verifications (project_id, verifier_id, verdict, remarks, site_inspected, inspection_date, checklist)
  values (p_project_id, auth.uid(), p_verdict, nullif(trim(p_remarks), ''), p_site_inspected, p_inspection_date, coalesce(p_checklist, '{}'::jsonb));

  perform set_config('onesitio.verifying', '1', true);
  update public.projects
     set verification_status = p_verdict,
         verified_at = now(),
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

-- ---------------------------------------------------------------------
-- CITIZEN REPORTS ("this project isn't real")
-- ---------------------------------------------------------------------
create table if not exists public.project_reports (
  id             uuid primary key default gen_random_uuid(),
  project_id     uuid not null references public.projects (id) on delete cascade,
  reporter_id    uuid not null references public.profiles (id) default auth.uid(),
  reason         text not null check (reason in (
                   'does_not_exist', 'not_started', 'abandoned', 'incomplete', 'poor_quality',
                   'overpriced', 'wrong_details', 'fake_photos', 'other')),
  details        text not null check (char_length(trim(details)) >= 20),
  evidence_path  text,
  latitude       double precision,
  longitude      double precision,
  status         text not null default 'open' check (status in ('open', 'under_review', 'resolved', 'dismissed')),
  response       text,
  handled_by     uuid references public.profiles (id),
  handled_at     timestamptz,
  created_at     timestamptz not null default now()
);
create index if not exists project_reports_project_idx on public.project_reports (project_id, status);
-- one active report per person per project (stops spam)
create unique index if not exists project_reports_one_open
  on public.project_reports (project_id, reporter_id) where status in ('open', 'under_review');

-- residents can't set status/response themselves; staff/DPWH stamp who handled it
create or replace function public.before_report_write()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;
  if tg_op = 'INSERT' then
    if exists (
      select 1 from public.project_reports
       where project_id = new.project_id
         and reporter_id = auth.uid()
         and created_at > now() - interval '24 hours'
    ) then
      raise exception 'You can only file one report per project every 24 hours. Please try again tomorrow.';
    end if;
    new.reporter_id := auth.uid();
    new.status := 'open';
    new.response := null;
    new.handled_by := null;
    new.handled_at := null;
  else
    new.project_id := old.project_id;
    new.reporter_id := old.reporter_id;
    new.reason := old.reason;
    new.details := old.details;
    new.evidence_path := old.evidence_path;
    new.created_at := old.created_at;
    if new.status is distinct from old.status or new.response is distinct from old.response then
      new.handled_by := auth.uid();
      new.handled_at := now();
    end if;
  end if;
  return new;
end $$;

drop trigger if exists trg_reports_write on public.project_reports;
create trigger trg_reports_write before insert or update on public.project_reports
  for each row execute function public.before_report_write();

-- reports are written to the ledger (no reporter name) so they can't be quietly deleted
create or replace function public.log_project_report()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_title text;
begin
  select title into v_title from public.projects where id = new.project_id;
  if tg_op = 'INSERT' then
    insert into public.ledger_blocks (entry_type, fund, title, description, amount, reference, project_id)
    values ('project_update', 'development', 'Citizen report filed: ' || coalesce(v_title, ''),
            'Reason: ' || replace(new.reason, '_', ' '), 0, 'RPT-' || left(new.id::text, 8), new.project_id);
  elsif new.status is distinct from old.status and new.status in ('resolved', 'dismissed') then
    insert into public.ledger_blocks (entry_type, fund, title, description, amount, reference, project_id)
    values ('project_update', 'development', 'Citizen report ' || new.status || ': ' || coalesce(v_title, ''),
            coalesce(new.response, ''), 0, 'RPT-' || left(new.id::text, 8), new.project_id);
  end if;
  return new;
end $$;

drop trigger if exists trg_reports_log on public.project_reports;
create trigger trg_reports_log after insert or update on public.project_reports
  for each row execute function public.log_project_report();

-- public counts for the feed (no names, no details)
create or replace function public.project_report_counts()
returns table (project_id uuid, open_count bigint, total_count bigint)
language sql stable security definer set search_path = public as $$
  select project_id,
         count(*) filter (where status in ('open', 'under_review')),
         count(*)
    from public.project_reports
   group by project_id;
$$;

-- ---------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------
alter table public.project_files         enable row level security;
alter table public.project_verifications enable row level security;
alter table public.project_reports       enable row level security;

drop policy if exists "project files: public read" on public.project_files;
create policy "project files: public read" on public.project_files
  for select to anon, authenticated using (true);

drop policy if exists "project files: staff add" on public.project_files;
create policy "project files: staff add" on public.project_files
  for insert to authenticated with check (public.is_staff());

-- files can only be removed while the project is still a draft / being revised
drop policy if exists "project files: staff delete draft" on public.project_files;
create policy "project files: staff delete draft" on public.project_files
  for delete to authenticated using (
    public.is_staff() and exists (
      select 1 from public.projects p
      where p.id = project_id and p.verification_status in ('draft', 'needs_revision')
    )
  );

drop policy if exists "verifications: public read" on public.project_verifications;
create policy "verifications: public read" on public.project_verifications
  for select to anon, authenticated using (true);

drop policy if exists "reports: read own, staff, dpwh" on public.project_reports;
create policy "reports: read own, staff, dpwh" on public.project_reports
  for select to authenticated using (reporter_id = auth.uid() or public.is_staff() or public.is_dpwh());

-- only verified residents may report
drop policy if exists "reports: verified residents create" on public.project_reports;
create policy "reports: verified residents create" on public.project_reports
  for insert to authenticated with check (
    reporter_id = auth.uid()
    and exists (select 1 from public.profiles where id = auth.uid() and verification_status = 'verified')
  );

drop policy if exists "reports: staff or dpwh update" on public.project_reports;
create policy "reports: staff or dpwh update" on public.project_reports
  for update to authenticated using (public.is_staff() or public.is_dpwh())
  with check (public.is_staff() or public.is_dpwh());

grant execute on function public.project_report_counts() to anon, authenticated;
grant execute on function public.project_missing_requirements(uuid) to anon, authenticated;
grant execute on function public.submit_project_for_verification(uuid) to authenticated;
grant execute on function public.verify_project(uuid, text, text, boolean, date, jsonb) to authenticated;

-- ---------------------------------------------------------------------
-- STORAGE
--   project-files   (public)  projects/<project id>/<kind>-<timestamp>.<ext>
--   report-evidence (private) <user id>/<timestamp>.<ext>
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public) values ('project-files', 'project-files', true)
on conflict (id) do nothing;
insert into storage.buckets (id, name, public) values ('report-evidence', 'report-evidence', false)
on conflict (id) do nothing;

drop policy if exists "project-files: staff upload" on storage.objects;
create policy "project-files: staff upload" on storage.objects
  for insert to authenticated with check (bucket_id = 'project-files' and public.is_staff());

drop policy if exists "project-files: staff delete" on storage.objects;
create policy "project-files: staff delete" on storage.objects
  for delete to authenticated using (bucket_id = 'project-files' and public.is_staff());

drop policy if exists "report-evidence: upload own" on storage.objects;
create policy "report-evidence: upload own" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'report-evidence' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "report-evidence: read own, staff, dpwh" on storage.objects;
create policy "report-evidence: read own, staff, dpwh" on storage.objects
  for select to authenticated
  using (bucket_id = 'report-evidence' and (
    (storage.foldername(name))[1] = auth.uid()::text or public.is_staff() or public.is_dpwh()));
