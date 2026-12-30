begin;
-- An original or legacy checkout uses the usage UUID as its order ID.
-- A second choice has a distinct order ID and points to that same usage.
alter table public.avatar_unlocks
  add column second_of uuid unique,
  add constraint avatar_choice_distinct check (second_of is null or second_of <> id);
alter table public.avatar_unlocks
  add column usage_id uuid generated always as (coalesce(second_of, id)) stored
    references public.usage_records(id) on delete cascade;
alter table public.avatar_unlocks drop constraint avatar_unlocks_id_fkey;
create index avatar_unlock_usage on public.avatar_unlocks(usage_id);
notify pgrst, 'reload schema';
commit;
