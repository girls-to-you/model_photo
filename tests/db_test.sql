-- Run on a scratch database after the migration. Everything is rolled back at the end.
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

insert into auth.users values ('00000000-0000-0000-0000-00000000000a','{"username":"alice"}'), ('00000000-0000-0000-0000-00000000000b','{"username":"bob"}');
select pg_temp.eq((select count(*) from wallets)::int, 2, 'signup creates profile+wallet');
select pg_temp.eq((select username_available('ALICE')), false, 'username unique, case-insensitive');
insert into photos (id, slug, title, tier, price_cents, original_path) values ('11111111-1111-1111-1111-111111111111','prem-01','P','premium',250,'secret/key.jpg');
insert into deposit_orders (id,user_id,amount_cents,expected_usdt_amount,wallet_address,expires_at)
 values ('22222222-2222-2222-2222-222222222222','00000000-0000-0000-0000-00000000000a',1000,10000123,'T...',now()+interval '1 hour');
select pg_temp.fails($q$insert into deposit_orders (user_id,amount_cents,expected_usdt_amount,wallet_address,expires_at) values ('00000000-0000-0000-0000-00000000000b',1000,10000123,'T',now()+interval '1h')$q$, 'deposit_orders_active_amount_key');

select pg_temp.eq(credit_deposit('22222222-2222-2222-2222-222222222222','tx1',10000123), 'credited', 'correct payment credited');
select pg_temp.eq(credit_deposit('22222222-2222-2222-2222-222222222222','tx1',10000123), 'duplicate', 'same TXID twice is ignored');
select pg_temp.eq((select balance_cents from wallets where user_id='00000000-0000-0000-0000-00000000000a'), 1000::bigint, 'balance credited once');
insert into deposit_orders (id,user_id,amount_cents,expected_usdt_amount,wallet_address,expires_at) values ('33333333-3333-3333-3333-333333333333','00000000-0000-0000-0000-00000000000a',500,5000777,'T',now()+interval '1h');
select pg_temp.eq(credit_deposit('33333333-3333-3333-3333-333333333333','tx2',4000000), 'underpaid', 'underpayment not credited');
select pg_temp.eq((select balance_cents from wallets where user_id='00000000-0000-0000-0000-00000000000a'), 1000::bigint, 'balance unchanged after underpay');

select pg_temp.eq((purchase_photo('00000000-0000-0000-0000-00000000000a','11111111-1111-1111-1111-111111111111')->>'balance_cents')::bigint, 750::bigint, 'purchase debits $2.50');
select pg_temp.fails($q$select purchase_photo('00000000-0000-0000-0000-00000000000a','11111111-1111-1111-1111-111111111111')$q$, 'already_purchased');
select pg_temp.fails($q$select purchase_photo('00000000-0000-0000-0000-00000000000b','11111111-1111-1111-1111-111111111111')$q$, 'insufficient_balance');
select pg_temp.fails($q$select create_custom_order('00000000-0000-0000-0000-00000000000a')$q$, 'insufficient_balance');
select pg_temp.eq((select balance_cents from wallets where user_id='00000000-0000-0000-0000-00000000000a'), 750::bigint, 'failed ops change nothing');
select pg_temp.fails($q$update transactions set amount_cents = 1$q$, 'immutable_record');
select pg_temp.fails($q$delete from transactions$q$, 'immutable_record');
select pg_temp.fails($q$select admin_adjust_balance('00000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000000b',100,'bonus')$q$, 'forbidden');
update profiles set is_admin = true where username = 'alice';
select pg_temp.eq(admin_adjust_balance('00000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000000b',100,'bonus'), 100::bigint, 'admin adjustment works');
select pg_temp.eq((select count(*) from audit_log)::int, 1, 'adjustment audited');

-- RLS / privileges as a logged-in user (alice)
set local role authenticated; set local request.sub = '00000000-0000-0000-0000-00000000000a';
select pg_temp.eq((select count(*) from wallets)::int, 1, 'user sees only own wallet');
select pg_temp.eq((select count(*) from transactions)::int, 2, 'user sees only own transactions');
select pg_temp.fails($q$update wallets set balance_cents = 999999$q$, 'permission denied');
select pg_temp.fails($q$update profiles set is_admin = true$q$, 'permission denied');
select pg_temp.fails($q$insert into purchases (user_id,photo_id,amount_cents) values ('00000000-0000-0000-0000-00000000000a','11111111-1111-1111-1111-111111111111',1)$q$, 'permission denied');
select pg_temp.fails($q$select original_path from photos$q$, 'permission denied');
select pg_temp.fails($q$select purchase_photo('00000000-0000-0000-0000-00000000000a','11111111-1111-1111-1111-111111111111')$q$, 'permission denied');
select pg_temp.fails($q$select * from payment_events$q$, 'permission denied');
reset role;
rollback;
