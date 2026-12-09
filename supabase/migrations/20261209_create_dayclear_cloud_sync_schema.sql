begin;

create table public.dayclear_vaults (
  user_id uuid primary key references auth.users(id) on delete cascade,
  revision bigint not null default 1 check (revision >= 1),
  payload jsonb not null default '{}'::jsonb
    check (jsonb_typeof(payload) = 'object' and pg_column_size(payload) <= 5242880),
  synced_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create function public.dayclear_vaults_before_write()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.synced_at := now();
  new.updated_at := now();
  if tg_op = 'INSERT' then
    new.revision := 1;
  else
    new.revision := old.revision + 1;
  end if;
  return new;
end;
$$;

create trigger trg_dayclear_vaults_before_write
  before insert or update on public.dayclear_vaults
  for each row execute function public.dayclear_vaults_before_write();

alter table public.dayclear_vaults enable row level security;
revoke all on public.dayclear_vaults from public, anon, authenticated;
grant select, insert, update on public.dayclear_vaults to authenticated;

create policy dayclear_vaults_select on public.dayclear_vaults
  for select to authenticated using ((select auth.uid()) = user_id);
create policy dayclear_vaults_insert on public.dayclear_vaults
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy dayclear_vaults_update on public.dayclear_vaults
  for update to authenticated using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

commit;
