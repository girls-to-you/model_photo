-- Atomic refund of a custom order to the user's balance (admin only, via the Worker).
create function public.refund_custom_order(p_admin uuid, p_order uuid) returns bigint
language plpgsql security definer set search_path = public as $$
declare o custom_orders%rowtype; v_bal bigint;
begin
  if not exists (select 1 from profiles where id = p_admin and is_admin) then raise exception 'forbidden'; end if;
  select * into o from custom_orders where id = p_order for update;
  if not found then raise exception 'order_not_found'; end if;
  if o.payment_status <> 'PAID' or o.fulfillment_status = 'COMPLETED' then raise exception 'not_refundable'; end if;
  perform 1 from wallets where user_id = o.user_id for update;
  update custom_orders set payment_status = 'REFUNDED', fulfillment_status = 'DECLINED' where id = o.id;
  v_bal := _apply_balance(o.user_id, o.amount_cents, 'refund', o.id, null);
  insert into audit_log (admin_id, action, target_user, details) values (p_admin, 'custom_order_refund', o.user_id, jsonb_build_object('order_id', o.id, 'amount_cents', o.amount_cents));
  return v_bal;
end $$;
revoke all on function public.refund_custom_order(uuid, uuid) from public, anon, authenticated;
grant execute on function public.refund_custom_order(uuid, uuid) to service_role;
