begin;

-- Keep unpaid work separate from orders, Stripe reconciliation and paid downloads.
create table public.team_previews (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  members integer not null check (members between 2 and 15),
  created_at timestamptz not null default now()
);
create index team_previews_owner on public.team_previews(user_id, created_at desc);
create table public.team_preview_images (
  order_id uuid not null references public.team_previews(id) on delete cascade,
  slot integer not null check (slot between 0 and 3),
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
grant select,insert on public.team_previews to service_role;
grant select,insert,update on public.team_preview_images to service_role;

-- Serialize allocation per account, including multiple tabs and simultaneous requests.
create function public.start_team_preview(p_owner uuid, p_members integer)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare new_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('team-preview:' || p_owner::text,0));
  if exists (select 1 from public.team_previews where user_id=p_owner
             and created_at>now()-interval '24 hours') then return null; end if;
  insert into public.team_previews(user_id,members) values(p_owner,p_members) returning id into new_id;
  return new_id;
end $$;

create function public.claim_team_preview_image(p_order uuid,p_owner uuid,p_slot integer,p_lease uuid)
returns text language plpgsql security invoker set search_path = '' as $$
declare n integer; item public.team_preview_images;
begin
  perform pg_advisory_xact_lock(hashtextextended('team-preview:' || p_owner::text,0));
  select least(members,3) into n from public.team_previews
  where id=p_order and user_id=p_owner and created_at>now()-interval '24 hours';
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

-- The paid API still requires verified payment. Snapshot at checkout so a delayed
-- webhook cannot lose portraits when the 24-hour preview is cleaned up.
create function public.attach_team_preview() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare draft public.team_previews;
begin
  select * into draft from public.team_previews where id=new.id;
  if not found then return new; end if; -- legacy checkout
  if draft.user_id<>new.user_id or draft.members<>new.members
     or draft.created_at<=now()-interval '24 hours'
     or (select count(*) from public.team_preview_images where order_id=new.id and image is not null)<>least(new.members,3)+1 then
    raise exception 'Team preview unavailable';
  end if;
  -- Slot 3 is a sample group, NOT the fourth person on larger teams.
  insert into public.team_images(order_id,slot,image,fallback)
  select new.id,slot,image,fallback from public.team_preview_images
  where order_id=new.id and (new.members<=3 or slot<3);
  return new;
end $$;
create trigger attach_team_preview after insert on public.team_orders
for each row execute function public.attach_team_preview();

revoke all on function public.start_team_preview(uuid,integer),
 public.claim_team_preview_image(uuid,uuid,integer,uuid), public.attach_team_preview() from public,anon,authenticated;
grant execute on function public.start_team_preview(uuid,integer),
 public.claim_team_preview_image(uuid,uuid,integer,uuid) to service_role;
select cron.schedule('expire-team-previews','*/10 * * * *',$job$
  delete from public.team_previews where created_at<=now()-interval '24 hours';
$job$);
commit;
