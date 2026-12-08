-- =====================================================================
-- OneSitio • AI ID Authenticity Check columns & Admin helpers
-- Run AFTER schema.sql, address_format.sql, dpwh_verification.sql,
-- paymongo.sql, and notifications_and_simulation.sql. Safe to re-run.
-- =====================================================================

-- Store structured AI verification report on each resident profile
-- (written by the `ai-verify-id` edge function using Gemini Vision;
--  residents are still accepted into the queue — admin makes the final call)
alter table public.profiles add column if not exists ai_verification jsonb;
alter table public.profiles add column if not exists ai_checked_at timestamptz;

-- Ensure residents cannot forge or alter their own ai_verification result
create or replace function public.protect_profile_fields()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_now timestamptz := now();
begin
  -- use app_now() if notifications_and_simulation.sql has been run
  begin
    v_now := public.app_now();
  exception when undefined_function then
    v_now := now();
  end;

  new.updated_at := v_now;
  new.resident_code := old.resident_code;

  -- SQL editor / service role (edge functions): allow everything
  if auth.uid() is null then
    return new;
  end if;

  if not public.is_staff() then
    new.role := old.role;
    new.verified_at := old.verified_at;
    new.verified_by := old.verified_by;
    new.verification_note := old.verification_note;
    new.ai_verification := old.ai_verification;
    new.ai_checked_at := old.ai_checked_at;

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
      new.verified_at := v_now;
      new.verified_by := auth.uid();
    end if;
  end if;
  return new;
end $$;
