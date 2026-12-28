begin;

-- Keep unpaid work separate from orders, Stripe reconciliation and paid downloads.
create table public.team_previews (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  members integer not null check (members between 2 and 15),
  test_unlocked_at timestamptz,
  created_at timestamptz not null default now()
);
create index team_previews_owner on public.team_previews(user_id, created_at desc);
create table public.team_preview_images (
  order_id uuid not null references public.team_previews(id) on delete cascade,
  slot integer not null check (slot between 0 and 15),
  attempts integer not null default 1,
  lease uuid,
  started_at timestamptz not null default now(),
  image text check (length(image) between 30 and 3200000 and image like 'data:image/png;base64,%'),
  fallback boolean not null default false,
  primary key(order_id,slot)
);
alter table public.team_previews enable row level security;
alter table public.team_preview_images enable row level security;
revoke all on public.team_previews,public.team_preview_images from public,anon,authenticated;
grant select,insert,update on public.team_previews to service_role;
grant select,insert,update,delete on public.team_preview_images to service_role;

-- Managed out of band. No client or runtime service can grant test access.
create table public.team_preview_testers (
  user_id uuid primary key references auth.users(id) on delete cascade
);
alter table public.team_preview_testers enable row level security;
revoke all on public.team_preview_testers from public,anon,authenticated,service_role;
grant select on public.team_preview_testers to service_role;

-- Serialize allocation per account, including multiple tabs and simultaneous requests.
create function public.start_team_preview(p_owner uuid, p_members integer)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare new_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('team-preview:' || p_owner::text,0));
  if exists (select 1 from public.team_previews where user_id=p_owner and test_unlocked_at is null
             and created_at>now()-interval '24 hours') then return null; end if;
  insert into public.team_previews(user_id,members) values(p_owner,p_members) returning id into new_id;
  return new_id;
end $$;

create function public.claim_team_preview_image(p_order uuid,p_owner uuid,p_slot integer,p_lease uuid,p_test boolean default false)
returns text language plpgsql security invoker set search_path = '' as $$
declare n integer; item public.team_preview_images;
begin
  perform pg_advisory_xact_lock(hashtextextended('team-preview:' || p_owner::text,0));
  select case when p_test then members else least(members,3) end into n
  from public.team_previews where id=p_order and user_id=p_owner and (
    (not p_test and test_unlocked_at is null and created_at>now()-interval '24 hours')
    or (p_test and test_unlocked_at>now()-interval '30 days'
        and exists (select 1 from public.team_preview_testers where user_id=p_owner))
  );
  if not found or p_slot<0 or p_slot>n then return 'invalid'; end if;
  select * into item from public.team_preview_images where order_id=p_order and slot=p_slot for update;
  if item.image is not null then return 'ready'; end if;
  if p_slot=n and (select count(*) from public.team_preview_images
    where order_id=p_order and slot<n and image is not null)<>n then return 'incomplete'; end if;
  if item.lease is not null and item.started_at>now()-interval '3 minutes' then return 'busy'; end if;
  if item.attempts>=3 then return 'limit'; end if;
  insert into public.team_preview_images(order_id,slot,lease) values(p_order,p_slot,p_lease)
  on conflict(order_id,slot) do update set attempts=public.team_preview_images.attempts+1,
    lease=p_lease, started_at=now();
  return 'claimed';
end $$;

-- Serialize both kinds of unlock. No triggers or changes to existing billing tables.
create function public.unlock_team_preview(p_order uuid,p_owner uuid,p_members integer,
    p_session text,p_amount integer,p_test boolean)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare draft public.team_previews;
begin
  perform pg_advisory_xact_lock(hashtextextended('team-preview:' || p_owner::text,0));
  select * into draft from public.team_previews
    where id=p_order and user_id=p_owner and members=p_members for update;
  if not found then return false; end if;
  if p_test then
    if not exists (select 1 from public.team_preview_testers where user_id=p_owner)
      or exists (select 1 from public.team_orders where id=p_order)
      or p_session is not null or p_amount<>0 then return false; end if;
    if draft.test_unlocked_at is not null then
      return draft.test_unlocked_at>now()-interval '30 days';
    end if;
  elsif draft.test_unlocked_at is not null then return false;
  end if;
  if draft.created_at<=now()-interval '24 hours'
    or (select count(*) from public.team_preview_images where order_id=p_order and image is not null)
       <>least(p_members,3)+1 then return false; end if;
  if p_test then
    -- Keep test work entirely out of paid orders. Slot 3 becomes person four.
    if p_members>3 then
      delete from public.team_preview_images where order_id=p_order and slot=3;
    end if;
    update public.team_previews set test_unlocked_at=now() where id=p_order;
    return true;
  end if;
  -- Snapshot the portraits at checkout so a delayed webhook cannot lose them.
  insert into public.team_orders(id,user_id,members,amount,session_id)
    values(p_order,p_owner,p_members,p_amount,p_session) on conflict(id) do nothing;
  if not found then
    return exists(select 1 from public.team_orders where id=p_order and user_id=p_owner
                  and members=p_members and session_id=p_session and amount=p_amount);
  end if;
  insert into public.team_images(order_id,slot,image,fallback)
    select p_order,slot,image,fallback from public.team_preview_images
    where order_id=p_order and (p_members<=3 or slot<3);
  return true;
end $$;

revoke all on function public.start_team_preview(uuid,integer),
 public.claim_team_preview_image(uuid,uuid,integer,uuid,boolean),
 public.unlock_team_preview(uuid,uuid,integer,text,integer,boolean) from public,anon,authenticated;
grant execute on function public.start_team_preview(uuid,integer),
 public.claim_team_preview_image(uuid,uuid,integer,uuid,boolean),
 public.unlock_team_preview(uuid,uuid,integer,text,integer,boolean) to service_role;
select cron.schedule('expire-team-previews','*/10 * * * *',$job$
  delete from public.team_previews where
    (test_unlocked_at is null and created_at<=now()-interval '24 hours')
    or test_unlocked_at<=now()-interval '30 days';
$job$);
commit;
