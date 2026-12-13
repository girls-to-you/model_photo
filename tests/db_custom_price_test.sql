-- Run on a scratch database after ALL migrations (incl. 20261213040000_custom_price_25.sql). Rolled back at the end.
begin;
create function pg_temp.fails(q text, msg text) returns void language plpgsql as $$
begin
  begin execute q; exception when others then
    if sqlerrm like '%' || msg || '%' then return; end if;
    raise exception 'FAIL: "%" raised "%" (expected "%")', q, sqlerrm, msg;
  end;
  raise exception 'FAIL: "%" did not fail', q;
end $$;
create function pg_temp.eq(a anyelement, b anyelement, name text) returns void language plpgsql as $$
begin if a is distinct from b then raise exception 'FAIL %: % <> %', name, a, b; end if; raise notice 'ok  %', name; end $$;

insert into auth.users values
 ('00000000-0000-0000-0000-0000000000e1','{"username":"admin2"}'),
 ('00000000-0000-0000-0000-0000000000e2','{"username":"cust"}'),
 ('00000000-0000-0000-0000-0000000000e3','{"username":"poor"}'),
 ('00000000-0000-0000-0000-0000000000e4','{"username":"oldcust"}');
update profiles set is_admin = true where username = 'admin2';
update wallets set balance_cents = 10000 where user_id = '00000000-0000-0000-0000-0000000000e2';
update wallets set balance_cents = 2499  where user_id = '00000000-0000-0000-0000-0000000000e3';
update wallets set balance_cents = 20000 where user_id = '00000000-0000-0000-0000-0000000000e4';

-- 1. Create a Custom shoot: exactly $25.00 = 2500 cents, in the order, the wallet and the journal.
create temp table o1 as select create_custom_order('00000000-0000-0000-0000-0000000000e2') r;
select pg_temp.eq((select (r->>'balance_cents')::bigint from o1), 7500::bigint, 'balance after = 10000 - 2500');
select pg_temp.eq((select amount_cents from custom_orders where id = (select (r->>'id')::uuid from o1)), 2500::bigint, 'order stores 2500 cents');
select pg_temp.eq((select balance_cents from wallets where user_id = '00000000-0000-0000-0000-0000000000e2'), 7500::bigint, 'wallet debited exactly 2500');
select pg_temp.eq((select amount_cents from transactions where reference_id = (select (r->>'id')::uuid from o1) and transaction_type = 'custom_order'), -2500::bigint, 'journal row is -2500');

-- 2. Double click / retry: no second charge.
select pg_temp.eq((create_custom_order('00000000-0000-0000-0000-0000000000e2')->>'existing')::boolean, true, 'retry returns the same order');
select pg_temp.eq((select balance_cents from wallets where user_id = '00000000-0000-0000-0000-0000000000e2'), 7500::bigint, 'retry charges nothing');

-- 3. The function has no price argument at all: a client cannot pass 10000, 100, 1, 0 or a negative number.
select pg_temp.fails($q$select create_custom_order('00000000-0000-0000-0000-0000000000e2', 10000)$q$, 'does not exist');
select pg_temp.fails($q$select create_custom_order('00000000-0000-0000-0000-0000000000e2', 100)$q$, 'does not exist');
select pg_temp.fails($q$select create_custom_order('00000000-0000-0000-0000-0000000000e2', 1)$q$, 'does not exist');
select pg_temp.fails($q$select create_custom_order('00000000-0000-0000-0000-0000000000e2', 0)$q$, 'does not exist');
select pg_temp.fails($q$select create_custom_order('00000000-0000-0000-0000-0000000000e2', -2500)$q$, 'does not exist');

-- 4. Even a direct INSERT (service key) cannot make an order at any other price.
select pg_temp.fails($q$insert into custom_orders (user_id, amount_cents) values ('00000000-0000-0000-0000-0000000000e2', 10000)$q$, 'invalid_custom_order_price');
select pg_temp.fails($q$insert into custom_orders (user_id, amount_cents) values ('00000000-0000-0000-0000-0000000000e2', 100)$q$, 'invalid_custom_order_price');
select pg_temp.fails($q$insert into custom_orders (user_id, amount_cents) values ('00000000-0000-0000-0000-0000000000e2', 1)$q$, 'invalid_custom_order_price');
select pg_temp.fails($q$insert into custom_orders (user_id, amount_cents) values ('00000000-0000-0000-0000-0000000000e2', 0)$q$, 'invalid_custom_order_price');
select pg_temp.fails($q$insert into custom_orders (user_id, amount_cents) values ('00000000-0000-0000-0000-0000000000e2', -2500)$q$, 'invalid_custom_order_price');
-- ... and the price of an existing order cannot be edited.
select pg_temp.fails($q$update custom_orders set amount_cents = 1 where user_id = '00000000-0000-0000-0000-0000000000e2'$q$, 'custom_order_price_immutable');
select pg_temp.fails($q$update custom_orders set amount_cents = 10000 where user_id = '00000000-0000-0000-0000-0000000000e2'$q$, 'custom_order_price_immutable');
select pg_temp.fails($q$update custom_orders set amount_cents = -2500 where user_id = '00000000-0000-0000-0000-0000000000e2'$q$, 'custom_order_price_immutable');

-- 5. A logged-in user (the "authenticated" role = what DevTools / Postman with a user token can reach) can do none of it.
set local role authenticated;
set local request.sub = '00000000-0000-0000-0000-0000000000e2';
select pg_temp.fails($q$insert into custom_orders (user_id, amount_cents) values ('00000000-0000-0000-0000-0000000000e2', 1)$q$, 'permission denied');
select pg_temp.fails($q$update custom_orders set amount_cents = 1$q$, 'permission denied');
select pg_temp.fails($q$select create_custom_order('00000000-0000-0000-0000-0000000000e2')$q$, 'permission denied');
select pg_temp.fails($q$select _apply_balance('00000000-0000-0000-0000-0000000000e2', 100000, 'deposit', null, null)$q$, 'permission denied');
select pg_temp.eq((select count(*) from custom_orders)::int, 1, 'user still sees only their own single order');
reset role;

-- 6. Not enough money ($24.99): nothing is charged and no order row is left behind.
select pg_temp.fails($q$select create_custom_order('00000000-0000-0000-0000-0000000000e3')$q$, 'insufficient_balance');
select pg_temp.eq((select balance_cents from wallets where user_id = '00000000-0000-0000-0000-0000000000e3'), 2499::bigint, 'poor user balance unchanged');
select pg_temp.eq((select count(*) from custom_orders where user_id = '00000000-0000-0000-0000-0000000000e3')::int, 0, 'no order row for the poor user');

-- 7. Regular and Premium purchases still cost exactly their own photo price.
insert into photos (id, slug, title, tier, price_cents, original_path, is_active) values
 ('bbbbbbbb-0000-0000-0000-000000000001','cp-regular','Regular','regular',50,'photos/r/original',true),
 ('bbbbbbbb-0000-0000-0000-000000000002','cp-premium','Premium','premium',250,'photos/p/original',true);
select purchase_photo('00000000-0000-0000-0000-0000000000e2','bbbbbbbb-0000-0000-0000-000000000001');
select pg_temp.eq((select balance_cents from wallets where user_id = '00000000-0000-0000-0000-0000000000e2'), 7450::bigint, 'Regular costs 50 cents');
select purchase_photo('00000000-0000-0000-0000-0000000000e2','bbbbbbbb-0000-0000-0000-000000000002');
select pg_temp.eq((select balance_cents from wallets where user_id = '00000000-0000-0000-0000-0000000000e2'), 7200::bigint, 'Premium costs 250 cents');
select pg_temp.eq((select price_cents from photos where id = 'bbbbbbbb-0000-0000-0000-000000000001'), 50::bigint, 'Regular price unchanged');
select pg_temp.eq((select price_cents from photos where id = 'bbbbbbbb-0000-0000-0000-000000000002'), 250::bigint, 'Premium price unchanged');

-- 8. Historical order bought at $100 before this migration: stays valid, can be updated, refunds exactly $100.
alter table custom_orders disable trigger custom_orders_price_guard;      -- only to recreate the old row in this test
insert into custom_orders (id, user_id, amount_cents) values ('cccccccc-0000-0000-0000-000000000001','00000000-0000-0000-0000-0000000000e4',10000);
alter table custom_orders enable trigger custom_orders_price_guard;
update custom_orders set fulfillment_status = 'IN_PROGRESS', outfit = 'x', brief_submitted_at = now() where id = 'cccccccc-0000-0000-0000-000000000001';
select pg_temp.eq((select amount_cents from custom_orders where id = 'cccccccc-0000-0000-0000-000000000001'), 10000::bigint, 'historical order keeps 10000 after normal updates');
select pg_temp.eq(refund_custom_order('00000000-0000-0000-0000-0000000000e1','cccccccc-0000-0000-0000-000000000001'), 30000::bigint, 'historical refund returns the $100 actually paid (20000 + 10000)');
select pg_temp.eq((select count(*) from custom_orders where amount_cents = 10000)::int, 1, 'historical row not rewritten');
rollback;
