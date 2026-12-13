-- Run on a scratch database after ALL migrations (incl. 20261213030000_purchase_guard.sql). Rolled back at the end.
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

insert into auth.users values ('00000000-0000-0000-0000-0000000000d1','{"username":"buyer1"}'), ('00000000-0000-0000-0000-0000000000d2','{"username":"buyer2"}');
update wallets set balance_cents = 1000 where user_id = '00000000-0000-0000-0000-0000000000d1';
update wallets set balance_cents = 1000 where user_id = '00000000-0000-0000-0000-0000000000d2';

insert into photos (id, slug, title, tier, price_cents, original_path, is_active) values
 ('aaaaaaaa-0000-0000-0000-000000000001','g-no-orig','No original','regular',50,null,true),
 ('aaaaaaaa-0000-0000-0000-000000000002','g-blank','Blank original','regular',50,'   ',true),
 ('aaaaaaaa-0000-0000-0000-000000000003','g-inactive','Inactive','premium',250,'photos/x/original',false),
 ('aaaaaaaa-0000-0000-0000-000000000004','g-ok','Good','regular',50,'photos/ok/original',true);

-- 1. no original -> cannot be bought, nothing charged
select pg_temp.fails($q$select purchase_photo('00000000-0000-0000-0000-0000000000d1','aaaaaaaa-0000-0000-0000-000000000001')$q$, 'photo_unavailable');
select pg_temp.fails($q$select purchase_photo('00000000-0000-0000-0000-0000000000d1','aaaaaaaa-0000-0000-0000-000000000002')$q$, 'photo_unavailable');
-- 2. inactive -> cannot be bought (looks like "not found")
select pg_temp.fails($q$select purchase_photo('00000000-0000-0000-0000-0000000000d1','aaaaaaaa-0000-0000-0000-000000000003')$q$, 'photo_not_found');
-- 3. unknown id
select pg_temp.fails($q$select purchase_photo('00000000-0000-0000-0000-0000000000d1','aaaaaaaa-0000-0000-0000-00000000ffff')$q$, 'photo_not_found');
-- 4. money untouched, no records left behind
select pg_temp.eq((select balance_cents from wallets where user_id='00000000-0000-0000-0000-0000000000d1'), 1000::bigint, 'balance unchanged after rejected purchases');
select pg_temp.eq((select count(*) from purchases where user_id='00000000-0000-0000-0000-0000000000d1')::int, 0, 'no purchase rows after rejected purchases');
select pg_temp.eq((select count(*) from transactions where user_id='00000000-0000-0000-0000-0000000000d1')::int, 0, 'no journal rows after rejected purchases');

-- 5. success with an original: charged exactly once, journal written
select pg_temp.eq((purchase_photo('00000000-0000-0000-0000-0000000000d1','aaaaaaaa-0000-0000-0000-000000000004')->>'balance_cents')::bigint, 950::bigint, 'purchase with original debits the price');
select pg_temp.eq((select count(*) from purchases where user_id='00000000-0000-0000-0000-0000000000d1')::int, 1, 'one purchase row');
select pg_temp.eq((select count(*) from transactions where user_id='00000000-0000-0000-0000-0000000000d1' and transaction_type='photo_purchase' and amount_cents=-50)::int, 1, 'one journal row, -50');

-- 6. repeat purchase: refused, no second debit
select pg_temp.fails($q$select purchase_photo('00000000-0000-0000-0000-0000000000d1','aaaaaaaa-0000-0000-0000-000000000004')$q$, 'already_purchased');
select pg_temp.eq((select balance_cents from wallets where user_id='00000000-0000-0000-0000-0000000000d1'), 950::bigint, 'repeat purchase did not charge again');
select pg_temp.eq((select count(*) from purchases where user_id='00000000-0000-0000-0000-0000000000d1')::int, 1, 'still one purchase row');
select pg_temp.eq((select count(*) from transactions where user_id='00000000-0000-0000-0000-0000000000d1')::int, 1, 'still one journal row');

-- 7. the owner is not affected when the photo is later deactivated / loses its original: still "already_purchased", never charged
update photos set is_active = false where id = 'aaaaaaaa-0000-0000-0000-000000000004';
select pg_temp.fails($q$select purchase_photo('00000000-0000-0000-0000-0000000000d1','aaaaaaaa-0000-0000-0000-000000000004')$q$, 'already_purchased');
update photos set is_active = true, original_path = null where id = 'aaaaaaaa-0000-0000-0000-000000000004';
select pg_temp.fails($q$select purchase_photo('00000000-0000-0000-0000-0000000000d1','aaaaaaaa-0000-0000-0000-000000000004')$q$, 'already_purchased');
-- ...and a different buyer can no longer buy it, with no charge
select pg_temp.fails($q$select purchase_photo('00000000-0000-0000-0000-0000000000d2','aaaaaaaa-0000-0000-0000-000000000004')$q$, 'photo_unavailable');
select pg_temp.eq((select balance_cents from wallets where user_id='00000000-0000-0000-0000-0000000000d2'), 1000::bigint, 'second buyer not charged for an unavailable photo');
select pg_temp.eq((select balance_cents from wallets where user_id='00000000-0000-0000-0000-0000000000d1'), 950::bigint, 'owner balance still 950');

-- 8. insufficient balance still rolls everything back
update photos set original_path = 'photos/ok/original' where id = 'aaaaaaaa-0000-0000-0000-000000000004';
update wallets set balance_cents = 10 where user_id = '00000000-0000-0000-0000-0000000000d2';
select pg_temp.fails($q$select purchase_photo('00000000-0000-0000-0000-0000000000d2','aaaaaaaa-0000-0000-0000-000000000004')$q$, 'insufficient_balance');
select pg_temp.eq((select count(*) from purchases where user_id='00000000-0000-0000-0000-0000000000d2')::int, 0, 'no purchase row after insufficient balance');
select pg_temp.eq((select balance_cents from wallets where user_id='00000000-0000-0000-0000-0000000000d2'), 10::bigint, 'balance unchanged after insufficient balance');

-- 9. privileges unchanged: only service_role may call it
set local role authenticated; set local request.sub = '00000000-0000-0000-0000-0000000000d1';
select pg_temp.fails($q$select purchase_photo('00000000-0000-0000-0000-0000000000d1','aaaaaaaa-0000-0000-0000-000000000004')$q$, 'permission denied');
reset role;
rollback;
