begin;
create function pg_temp.fails(q text, msg text) returns void language plpgsql as $$
begin begin execute q; exception when others then if sqlerrm like '%'||msg||'%' then return; end if; raise exception 'FAIL % -> %', q, sqlerrm; end; raise exception 'FAIL % did not fail', q; end $$;
insert into auth.users values ('00000000-0000-0000-0000-0000000000c1','{"username":"carol"}');
update wallets set balance_cents = 30000 where user_id='00000000-0000-0000-0000-0000000000c1';
create temp table a as select create_custom_order('00000000-0000-0000-0000-0000000000c1') r;
create temp table b as select create_custom_order('00000000-0000-0000-0000-0000000000c1') r;
do $$ begin
  if (select r->>'id' from a) <> (select r->>'id' from b) then raise exception 'FAIL second call made a new order'; end if;
  if (select (r->>'existing')::bool from b) is not true then raise exception 'FAIL existing flag'; end if;
  if (select balance_cents from wallets where user_id='00000000-0000-0000-0000-0000000000c1') <> 20000 then raise exception 'FAIL charged twice'; end if;
  raise notice 'ok  double create charges once';
  update custom_orders set fulfillment_status='IN_PROGRESS' where id=(select (r->>'id')::uuid from a);
  if (select (create_custom_order('00000000-0000-0000-0000-0000000000c1')->>'existing')::bool) is not false then raise exception 'FAIL new order after brief'; end if;
  raise notice 'ok  new order allowed once previous is in progress';
end $$;
select pg_temp.fails('truncate transactions','immutable_record');
select pg_temp.fails('truncate audit_log','immutable_record');
rollback;
