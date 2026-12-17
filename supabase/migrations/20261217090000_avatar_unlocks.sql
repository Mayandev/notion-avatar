begin;
create table public.avatar_unlocks (
  id uuid primary key references public.usage_records(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  image text not null check (length(image) between 1 and 1700000),
  session_id text unique,
  paid_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.avatar_unlocks enable row level security;
revoke all on public.avatar_unlocks from public, anon, authenticated;
grant select, insert, update on public.avatar_unlocks to service_role;
create index avatar_unlock_owner on public.avatar_unlocks(user_id,created_at desc);
-- Preserve first fulfillment time across retries and simultaneous return/webhook.
create function public.avatar_unlock_paid_at() returns trigger language plpgsql set search_path = pg_catalog as $$
begin
  new.paid_at := coalesce(old.paid_at, now());
  return new;
end $$;
create trigger avatar_unlock_settled before update of paid_at on public.avatar_unlocks
for each row when (new.paid_at is not null) execute function public.avatar_unlock_paid_at();
select cron.schedule('expire-avatar-unlocks','17 * * * *',$job$
 delete from public.avatar_unlocks
 where (paid_at is null and created_at < now() - interval '48 hours')
 or paid_at < now() - interval '30 days'
$job$);
commit;
