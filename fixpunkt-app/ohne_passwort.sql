-- Öffentliche Kontrollmeldungen OHNE Anmeldung oder Firmen-Code.
-- NUR ausführen, wenn gewünscht, dass auch externe Personen Meldungen ändern dürfen.
-- Originalkoordinaten, Importberechtigungen und bestehende Meldungen bleiben unverändert.
begin;
create or replace function public.fp_report_open(p_key text,p_status text,p_only_new boolean default false)
returns boolean language plpgsql security definer set search_path='' as $$
declare k jsonb; ts timestamptz:=clock_timestamp(); changed int;
begin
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
revoke all on function public.fp_report_open(text,text,boolean) from public,anon,authenticated;
grant execute on function public.fp_report_open(text,text,boolean) to anon,authenticated;

create or replace function public.fp_open_ready()
returns boolean language sql stable set search_path='' as $$ select true; $$;
revoke all on function public.fp_open_ready() from public,anon,authenticated;
grant execute on function public.fp_open_ready() to anon,authenticated;
commit;
select 'Kontrollmeldungen ohne Passwort freigeschaltet' as ergebnis;
