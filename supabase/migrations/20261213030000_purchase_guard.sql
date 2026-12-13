-- Purchase guard: a photo can be bought only if it is active AND has an original to deliver.
-- Before this migration purchase_photo charged the user even when photos.original_path IS NULL
-- (all seeded rows start that way), so the buyer paid and then got 404 on delivery.
--
-- Everything runs in ONE transaction (the function body): any raised exception rolls back the
-- whole call, so no purchase row, no debit and no journal entry can be left behind.
-- Money still moves only through _apply_balance.
--
-- Lock order: wallet row (FOR UPDATE) -> photo row (FOR SHARE).
--   * the wallet lock serialises concurrent purchases/charges of the same user, so a double click
--     cannot debit twice (the second call waits, then sees the purchase and raises already_purchased);
--   * FOR SHARE on the photo row makes a concurrent admin UPDATE (deactivate / clear original_path)
--     wait until this purchase commits, and makes this purchase see the latest committed state.
--   Nothing else takes these two locks in the opposite order, so there is no deadlock.
--
-- Errors (mapped by the Worker):
--   photo_not_found    - no such photo, or it is not active (inactive photos are indistinguishable from missing)
--   photo_unavailable  - active, but no original file is attached yet
--   already_purchased  - the user already owns it (checked BEFORE availability, so an owner is never
--                        confused by a later deactivation and is never charged twice)
--   insufficient_balance / wallet_not_found - unchanged
create or replace function public.purchase_photo(p_user uuid, p_photo uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_price bigint; v_active boolean; v_orig text; v_pid uuid; v_bal bigint;
begin
  perform 1 from wallets where user_id = p_user for update;      -- serialises this user's money operations
  if not found then raise exception 'wallet_not_found'; end if;

  if exists (select 1 from purchases where user_id = p_user and photo_id = p_photo) then
    raise exception 'already_purchased';
  end if;

  select price_cents, is_active, original_path into v_price, v_active, v_orig
    from photos where id = p_photo for share;
  if not found or not v_active then raise exception 'photo_not_found'; end if;
  if v_orig is null or btrim(v_orig) = '' then raise exception 'photo_unavailable'; end if;

  insert into purchases (user_id, photo_id, amount_cents) values (p_user, p_photo, v_price) returning id into v_pid;
  v_bal := _apply_balance(p_user, -v_price, 'photo_purchase', v_pid, null);   -- raises insufficient_balance -> everything rolls back
  return jsonb_build_object('purchase_id', v_pid, 'balance_cents', v_bal);
end $$;

-- create or replace keeps the existing ACL; restate it so this migration is self-contained and idempotent.
revoke all on function public.purchase_photo(uuid, uuid) from public, anon, authenticated;
grant execute on function public.purchase_photo(uuid, uuid) to service_role;
