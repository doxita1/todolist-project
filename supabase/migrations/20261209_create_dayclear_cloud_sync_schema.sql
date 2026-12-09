create table if not exists public.dayclear_vaults (
  user_id uuid primary key references auth.users (id) on delete cascade,
  revision bigint not null default 1 check (revision >= 1),
  payload jsonb not null default '{}'::jsonb check (
    jsonb_typeof(payload) = 'object'
    and pg_column_size(payload) <= 5242880
  ),
  synced_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.dayclear_vaults_before_write()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.synced_at := now();
  new.updated_at := now();
  if tg_op = 'UPDATE' then
    if new.user_id is distinct from old.user_id then
      raise exception 'Cannot reassign dayclear vault owner' using errcode = '42501';
    end if;
    if new.revision <> old.revision + 1 then
      raise exception 'Revision must increment sequentially' using errcode = '23514';
    end if;
  else
    if new.revision <> 1 then
      raise exception 'Initial revision must be 1' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.dayclear_vaults_before_write() from public, anon;
grant execute on function public.dayclear_vaults_before_write() to authenticated;

drop trigger if exists trg_dayclear_vaults_before_write on public.dayclear_vaults;
create trigger trg_dayclear_vaults_before_write
  before insert or update on public.dayclear_vaults
  for each row
  execute function public.dayclear_vaults_before_write();

alter table public.dayclear_vaults enable row level security;

revoke all on table public.dayclear_vaults from public, anon;
grant select, insert, update on table public.dayclear_vaults to authenticated;

drop policy if exists "dayclear_vaults_select_own" on public.dayclear_vaults;
create policy "dayclear_vaults_select_own"
  on public.dayclear_vaults
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "dayclear_vaults_insert_own" on public.dayclear_vaults;
create policy "dayclear_vaults_insert_own"
  on public.dayclear_vaults
  for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "dayclear_vaults_update_own" on public.dayclear_vaults;
create policy "dayclear_vaults_update_own"
  on public.dayclear_vaults
  for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
