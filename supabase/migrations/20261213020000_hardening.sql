-- F5: the journals cannot be emptied with TRUNCATE either.
create trigger transactions_no_truncate before truncate on public.transactions for each statement execute function public.forbid_change();
create trigger audit_no_truncate before truncate on public.audit_log for each statement execute function public.forbid_change();

-- F4: double-click / retry safe. If the user already paid for an order that still awaits its brief,
-- that order is returned and nothing is charged again. Wallet lock serialises concurrent calls.
create or replace function public.create_custom_order(p_user uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_bal bigint;
begin
  perform 1 from wallets where user_id = p_user for update;
  if not found then raise exception 'wallet_not_found'; end if;
  select id into v_id from custom_orders where user_id = p_user and payment_status = 'PAID' and fulfillment_status = 'AWAITING_BRIEF' order by created_at limit 1;
  if found then
    select balance_cents into v_bal from wallets where user_id = p_user;
    return jsonb_build_object('id', v_id, 'balance_cents', v_bal, 'existing', true);
  end if;
  insert into custom_orders (user_id) values (p_user) returning id into v_id;
  v_bal := _apply_balance(p_user, -10000, 'custom_order', v_id, null);
  return jsonb_build_object('id', v_id, 'balance_cents', v_bal, 'existing', false);
end $$;
