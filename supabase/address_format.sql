-- =====================================================================
-- OneSitio • Address format: "<house no.> Purok <1-7> Talampas, Bustos, Bulacan"
--   e.g. 595 Purok 6 Talampas, Bustos, Bulacan
-- profiles.street_address = house number only, profiles.purok = 'Purok 1' … 'Purok 7'
-- Run after schema.sql. Safe to re-run.
-- =====================================================================

-- 1. clean up existing rows
--    "Purok 6 (Kabyawan)" → "Purok 6"; anything not Purok 1–7 (e.g. "Sitio Dulo") → null
update public.profiles
   set purok = case
                 when purok ~* '^\s*(purok\s*[-#.]?\s*)?[1-7]\M'
                 then 'Purok ' || substring(purok from '[1-7]')
                 else null
               end
 where purok is not null and purok !~ '^Purok [1-7]$';

--    "#595", "No. 595" → "595"
update public.profiles
   set street_address = nullif(upper(trim(regexp_replace(street_address, '^\s*(house\s*)?(no\.?|number|#)\s*', '', 'i'))), '')
 where street_address is not null;

-- 2. only Purok 1–7 from now on
alter table public.profiles drop constraint if exists profiles_purok_check;
alter table public.profiles add constraint profiles_purok_check
  check (purok is null or purok in ('Purok 1', 'Purok 2', 'Purok 3', 'Purok 4', 'Purok 5', 'Purok 6', 'Purok 7'));

alter table public.profiles drop constraint if exists profiles_house_no_check;
alter table public.profiles add constraint profiles_house_no_check
  check (street_address is null or (char_length(street_address) <= 15 and street_address ~ '[0-9]'))
  not valid;  -- old free-text addresses are kept; new/edited ones must be a house number

comment on column public.profiles.street_address is 'House number only (e.g. 595, 12-B)';
comment on column public.profiles.purok is 'Purok 1 – Purok 7';

-- 3. full address for certificates, exports, reports
create or replace function public.full_address(p public.profiles)
returns text language sql stable as $$
  select concat_ws(' ', nullif(p.street_address, ''), p.purok, 'Talampas, Bustos, Bulacan');
$$;
-- usage: select full_address(p) from profiles p;   or via API: select=*,full_address
