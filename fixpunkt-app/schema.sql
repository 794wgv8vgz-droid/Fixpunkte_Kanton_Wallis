-- Ausführen im Supabase SQL Editor (neues Projekt).
create table if not exists public.fp_members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null check(role in ('admin','member'))
);
alter table public.fp_members enable row level security;
revoke all on public.fp_members from anon, authenticated;
grant select on public.fp_members to authenticated;
create policy fp_own_membership on public.fp_members for select to authenticated using (user_id=auth.uid());

create table if not exists public.fp_imports (
  gemeinde text not null check(length(gemeinde) between 1 and 150),
  nummer text not null check(nummer ~ '^[0-9]{1,30}$'),
  e numeric not null check(e between 2400000 and 2900000),
  n numeric not null check(n between 1000000 and 1400000),
  h numeric check(h between -1000 and 10000),
  code text not null check(length(code)<=30),
  primary key(gemeinde,nummer)
);
create table if not exists public.fp_state (
  point_key text primary key check(length(point_key)<=500),
  status text not null check(status in ('present','missing','unknown')),
  checked_at timestamptz not null default now()
);
create table if not exists public.fp_history (
  id bigint generated always as identity primary key,
  point_key text not null,
  status text not null check(status in ('present','missing','unknown')),
  checked_at timestamptz not null default now(),
  reported_by uuid not null
);
alter table public.fp_imports enable row level security;
alter table public.fp_state enable row level security;
alter table public.fp_history enable row level security;
revoke all on public.fp_imports,public.fp_state,public.fp_history from anon,authenticated;
grant select on public.fp_imports,public.fp_state,public.fp_history to authenticated;
grant insert,update on public.fp_imports to authenticated;
create policy fp_import_read on public.fp_imports for select to authenticated using (exists(select 1 from public.fp_members where user_id=auth.uid()));
create policy fp_import_insert on public.fp_imports for insert to authenticated with check (exists(select 1 from public.fp_members where user_id=auth.uid() and role='admin'));
create policy fp_import_update on public.fp_imports for update to authenticated using (exists(select 1 from public.fp_members where user_id=auth.uid() and role='admin')) with check (exists(select 1 from public.fp_members where user_id=auth.uid() and role='admin'));
create policy fp_state_read on public.fp_state for select to authenticated using (exists(select 1 from public.fp_members where user_id=auth.uid()));
create policy fp_history_read on public.fp_history for select to authenticated using (exists(select 1 from public.fp_members where user_id=auth.uid() and role='admin'));
create or replace function public.fp_report(p_key text,p_status text)
returns void language plpgsql security definer set search_path='' as $$
declare r text; ts timestamptz:=clock_timestamp();
begin
  select role into r from public.fp_members where user_id=auth.uid();
  if r is null then raise exception 'Keine Berechtigung'; end if;
  if p_status is null or p_key is null or length(p_key)>500 or p_status not in ('present','missing','unknown') or (p_status='unknown' and r<>'admin') then raise exception 'Ungültige Meldung'; end if;
  insert into public.fp_state(point_key,status,checked_at) values(p_key,p_status,ts)
  on conflict(point_key) do update set status=excluded.status,checked_at=excluded.checked_at;
  insert into public.fp_history(point_key,status,checked_at,reported_by) values(p_key,p_status,ts,auth.uid());
end $$;
revoke all on function public.fp_report(text,text) from public,anon,authenticated;
grant execute on function public.fp_report(text,text) to authenticated;
-- Nach Erstellung des Admin-Benutzers unter Authentication > Users:
-- insert into public.fp_members(user_id,role) values ('UUID-DES-ADMIN','admin');
-- Mitarbeiter analog mit role='member'. Keine öffentliche Selbstregistrierung aktivieren.
