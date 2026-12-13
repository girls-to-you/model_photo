-- Custom shoot price: $100 (10000 cents) -> $25 (2500 cents).
--
-- What this changes (and only this):
--   * create_custom_order(): the price is a constant INSIDE the database function. It takes no amount
--     argument, so neither the browser nor the Worker can pass a different price.
--   * custom_orders.amount_cents: default 2500, and a CHECK that only allows the two real prices.
-- What it does NOT touch: photos (Regular / Premium prices), wallets, transactions, purchases,
--   deposit_orders, RLS policies, grants, and existing custom orders (they keep amount_cents = 10000,
--   which refund_custom_order() uses, so a refund returns exactly what was paid).
-- Safe to run more than once.

-- 1) Replace the old CHECK (amount_cents = 10000), whatever name it has, with one that also allows 2500.
--    10000 stays allowed ONLY so that already-paid historical orders remain valid when they are updated
--    (brief, status, files). New orders can only be created through create_custom_order() at 2500.
do $$
declare c record;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.custom_orders'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) like '%amount_cents%'
  loop
    execute format('alter table public.custom_orders drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.custom_orders
  add constraint custom_orders_amount_cents_check check (amount_cents in (10000, 2500));
alter table public.custom_orders alter column amount_cents set default 2500;

-- 2) Same function as in 20261213020000_hardening.sql (double-click safe, wallet lock), new price.
--    CREATE OR REPLACE keeps the existing owner and grants (service_role only).
create or replace function public.create_custom_order(p_user uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  c_price constant bigint := 2500;   -- $25.00 in cents; the single source of truth for the price
  v_id uuid; v_bal bigint;
begin
  perform 1 from wallets where user_id = p_user for update;
  if not found then raise exception 'wallet_not_found'; end if;
  select id into v_id from custom_orders
    where user_id = p_user and payment_status = 'PAID' and fulfillment_status = 'AWAITING_BRIEF'
    order by created_at limit 1;
  if found then
    select balance_cents into v_bal from wallets where user_id = p_user;
    return jsonb_build_object('id', v_id, 'balance_cents', v_bal, 'existing', true);
  end if;
  insert into custom_orders (user_id, amount_cents) values (p_user, c_price) returning id into v_id;
  v_bal := _apply_balance(p_user, -c_price, 'custom_order', v_id, null);
  return jsonb_build_object('id', v_id, 'balance_cents', v_bal, 'existing', false);
end $$;

-- 3) Defence in depth: even a direct write with the service key cannot create an order at another price,
--    and the price of an existing order can never be edited. Historical 10000 rows stay as they are.
create or replace function public.custom_orders_guard_price() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' and new.amount_cents <> 2500 then raise exception 'invalid_custom_order_price'; end if;
  if tg_op = 'UPDATE' and new.amount_cents <> old.amount_cents then raise exception 'custom_order_price_immutable'; end if;
  return new;
end $$;
revoke all on function public.custom_orders_guard_price() from public, anon, authenticated;
drop trigger if exists custom_orders_price_guard on public.custom_orders;
create trigger custom_orders_price_guard before insert or update of amount_cents on public.custom_orders
  for each row execute function public.custom_orders_guard_price();
