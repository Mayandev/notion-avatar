begin;

-- Keep previously issued $9.99 orders valid, including delayed Stripe events.
-- The server chooses the current price and settlement checks the stored amount.
alter table public.team_orders
  drop constraint team_orders_check,
  add constraint team_orders_amount_check check (
    (members between 2 and 5 and amount in (499, 999))
    or (members between 6 and 15 and amount = 1999)
  );

commit;
