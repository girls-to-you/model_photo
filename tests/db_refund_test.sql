begin;
create function pg_temp.fails(q text, msg text) returns void language plpgsql as $$
begin begin execute q; exception when others then if sqlerrm like '%'||msg||'%' then return; end if; raise exception 'FAIL % -> %', q, sqlerrm; end; raise exception 'FAIL % did not fail', q; end $$;
insert into auth.users values ('00000000-0000-0000-0000-00000000000a','{"username":"admin1"}'),('00000000-0000-0000-0000-00000000000b','{"username":"buyer"}');
update profiles set is_admin = true where username = 'admin1';
select admin_adjust_balance('00000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000000b',10000,'test funds');
create temp table o as select (create_custom_order('00000000-0000-0000-0000-00000000000b')->>'id')::uuid id;
select pg_temp.fails($q$select refund_custom_order('00000000-0000-0000-0000-00000000000b',(select id from o))$q$, 'forbidden');
do $$ begin
  if refund_custom_order('00000000-0000-0000-0000-00000000000a',(select id from o)) <> 10000 then raise exception 'FAIL balance after refund'; end if;   -- returns the new balance: 10000 - 2500 + 2500
  if (select amount_cents from transactions where transaction_type='refund' and reference_id=(select id from o)) <> 2500 then raise exception 'FAIL refund amount'; end if;
  raise notice 'ok  refund returns the $25 that was paid'; end $$;
select pg_temp.fails($q$select refund_custom_order('00000000-0000-0000-0000-00000000000a',(select id from o))$q$, 'not_refundable');
rollback;
