-- Einmal NACH schema.sql ausführen. Ergebnis: Firmen-Code, intern weitergeben.
-- Bei erneutem Ausführen wird der bisherige Firmen-Code ersetzt.
begin;
create schema if not exists fp_private;
revoke all on schema fp_private from public,anon,authenticated;
create table if not exists fp_private.access (
  id boolean primary key default true check(id),
  code_hash bytea not null
);
revoke all on fp_private.access from public,anon,authenticated;
alter table public.fp_history alter column reported_by drop not null;
grant select on public.fp_state,public.fp_imports to anon,authenticated;
drop policy if exists fp_state_public_read on public.fp_state;
create policy fp_state_public_read on public.fp_state for select to anon,authenticated using (true);
drop policy if exists fp_import_public_read on public.fp_imports;
create policy fp_import_public_read on public.fp_imports for select to anon,authenticated using (true);
create or replace function public.fp_unlock(p_code text)
returns boolean language sql security definer set search_path='' as $$
select exists(select 1 from fp_private.access where id and code_hash=pg_catalog.sha256(pg_catalog.convert_to(p_code,'UTF8')));
$$;
revoke all on function public.fp_unlock(text) from public,anon,authenticated;
grant execute on function public.fp_unlock(text) to anon,authenticated;
create or replace function public.fp_report_shared(p_code text,p_key text,p_status text,p_only_new boolean default false)
returns boolean language plpgsql security definer set search_path='' as $$
declare k jsonb; ts timestamptz:=clock_timestamp(); changed int;
begin
 if p_code is null or length(p_code)>100 or not public.fp_unlock(p_code) then raise exception 'Firmen-Code ungültig'; end if;
 if p_key is null or length(p_key)>500 or p_status is null or p_status not in ('present','missing','unknown') then raise exception 'Ungültige Meldung'; end if;
 k:=p_key::jsonb;
 if jsonb_typeof(k)<>'array' or jsonb_array_length(k)<>6 or coalesce(k->>0,'') !~ '^[0-9]{4}_.+' or coalesce(k->>1,'') !~ '^[0-9]{1,30}$' or coalesce(k->>2,'') !~ '^[0-9]+[.][0-9]{3}$' or coalesce(k->>3,'') !~ '^[0-9]+[.][0-9]{3}$' then raise exception 'Ungültiger Fixpunktschlüssel'; end if;
 if (k->>2)::numeric not between 2400000 and 2900000 or (k->>3)::numeric not between 1000000 and 1400000 then raise exception 'Koordinaten ausserhalb LV95'; end if;
 if p_only_new then
  insert into public.fp_state(point_key,status,checked_at) values(p_key,p_status,ts) on conflict(point_key) do nothing;
 else
  insert into public.fp_state(point_key,status,checked_at) values(p_key,p_status,ts) on conflict(point_key) do update set status=excluded.status,checked_at=excluded.checked_at;
 end if;
 get diagnostics changed = row_count;
 if changed=0 then return false; end if;
 insert into public.fp_history(point_key,status,checked_at,reported_by) values(p_key,p_status,ts,null);
 return true;
end $$;
revoke all on function public.fp_report_shared(text,text,text,boolean) from public,anon,authenticated;
grant execute on function public.fp_report_shared(text,text,text,boolean) to anon,authenticated;
commit;
-- Zufälligen, ausreichend langen Code erzeugen und NUR den Hash speichern.
with generated as materialized (select replace(gen_random_uuid()::text,'-','') as code),
saved as (insert into fp_private.access(id,code_hash) select true,sha256(convert_to(code,'UTF8')) from generated on conflict(id) do update set code_hash=excluded.code_hash returning id)
select code as firmen_code from generated cross join saved;
