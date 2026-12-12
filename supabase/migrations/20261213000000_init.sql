-- Stage 2: schema, ledger, protected money functions, RLS.
-- Money: integer cents everywhere; USDT in micro-units (6 decimals). No floats.
-- Only the Worker (service_role) can call the money functions; users can only READ their own rows.
create extension if not exists pgcrypto;

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null check (username ~ '^[A-Za-z0-9_]{3,24}$'),
  is_admin boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index profiles_username_lower_key on public.profiles (lower(username));

create table public.wallets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references public.profiles(id) on delete cascade,
  balance_cents bigint not null default 0 check (balance_cents >= 0),   -- negative balance impossible
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.deposit_orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id),
  amount_cents bigint not null check (amount_cents >= 100),
  expected_usdt_amount bigint not null check (expected_usdt_amount > 0), -- micro-USDT, unique while pending
  wallet_address text not null,
  status text not null default 'pending' check (status in ('pending','paid','expired','underpaid')),
  expires_at timestamptz not null,
  tx_hash text unique,
  created_at timestamptz not null default now(),
  paid_at timestamptz
);
-- Reserves the exact amount for one active invoice at a time.
create unique index deposit_orders_active_amount_key on public.deposit_orders (expected_usdt_amount) where status = 'pending';
create index deposit_orders_user_idx on public.deposit_orders (user_id, created_at desc);
create index deposit_orders_status_idx on public.deposit_orders (status, expires_at);

create table public.transactions (   -- immutable financial journal
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id),
  amount_cents bigint not null check (amount_cents <> 0),
  balance_after_cents bigint not null check (balance_after_cents >= 0),
  transaction_type text not null check (transaction_type in ('deposit','photo_purchase','custom_order','refund','admin_adjustment')),
  status text not null default 'completed' check (status = 'completed'),
  reference_id uuid,
  tx_hash text,
  created_at timestamptz not null default now()
);
create unique index transactions_deposit_tx_key on public.transactions (tx_hash) where transaction_type = 'deposit';
create index transactions_user_idx on public.transactions (user_id, created_at desc);

create table public.photos (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  title text not null,
  description text not null default '',
  category text not null default '',
  tier text not null check (tier in ('regular','premium')),
  price_cents bigint not null check (price_cents > 0),
  preview_path text,            -- public, pre-blurred teaser
  original_path text,           -- PRIVATE R2 key; never exposed to clients
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.purchases (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id),
  photo_id uuid not null references public.photos(id),
  amount_cents bigint not null check (amount_cents > 0),
  created_at timestamptz not null default now(),
  unique (user_id, photo_id)    -- no double purchase
);

create table public.custom_orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id),
  amount_cents bigint not null default 10000 check (amount_cents = 10000),
  payment_status text not null default 'PAID' check (payment_status in ('PAID','REFUNDED')),
  fulfillment_status text not null default 'AWAITING_BRIEF' check (fulfillment_status in ('AWAITING_BRIEF','IN_PROGRESS','COMPLETED','DECLINED')),
  outfit text, location text, pose text, style text, additional_requirements text,
  brief_submitted_at timestamptz,
  result_paths text[] not null default '{}',   -- private R2 keys of finished files
  created_at timestamptz not null default now(),
  completed_at timestamptz
);
create index custom_orders_user_idx on public.custom_orders (user_id, created_at desc);

create table public.payment_events (
  id uuid primary key default gen_random_uuid(),
  tx_hash text not null unique,                -- a TXID is processed exactly once
  deposit_order_id uuid references public.deposit_orders(id),
  amount_usdt bigint not null,
  status text not null,
  processed_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.audit_log (
  id uuid primary key default gen_random_uuid(),
  admin_id uuid not null references public.profiles(id),
  action text not null, target_user uuid, details jsonb not null default '{}',
  created_at timestamptz not null default now()
);

-- ---------- triggers ----------
create function public.touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;
create trigger profiles_touch before update on public.profiles for each row execute function public.touch_updated_at();
create trigger wallets_touch before update on public.wallets for each row execute function public.touch_updated_at();

create function public.forbid_change() returns trigger language plpgsql as $$
begin raise exception 'immutable_record'; end $$;
create trigger transactions_immutable before update or delete on public.transactions for each row execute function public.forbid_change();
create trigger audit_immutable before update or delete on public.audit_log for each row execute function public.forbid_change();

create function public.handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, username) values (new.id, coalesce(new.raw_user_meta_data->>'username', 'user_' || substr(new.id::text, 1, 8)));
  insert into wallets (user_id) values (new.id);
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

-- ---------- money functions (service_role only) ----------
-- Single place where a balance changes: updates wallet and writes the journal in one statement block.
create function public._apply_balance(p_user uuid, p_delta bigint, p_type text, p_ref uuid, p_tx text) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_bal bigint;
begin
  update wallets set balance_cents = balance_cents + p_delta where user_id = p_user returning balance_cents into v_bal;
  if not found then raise exception 'wallet_not_found'; end if;
  insert into transactions (user_id, amount_cents, balance_after_cents, transaction_type, reference_id, tx_hash)
  values (p_user, p_delta, v_bal, p_type, p_ref, p_tx);
  return v_bal;
exception when check_violation then raise exception 'insufficient_balance';
end $$;

create function public.purchase_photo(p_user uuid, p_photo uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_price bigint; v_pid uuid; v_bal bigint;
begin
  select price_cents into v_price from photos where id = p_photo and is_active;
  if not found then raise exception 'photo_not_found'; end if;
  perform 1 from wallets where user_id = p_user for update;      -- serialises this user's money operations
  if not found then raise exception 'wallet_not_found'; end if;
  if exists (select 1 from purchases where user_id = p_user and photo_id = p_photo) then raise exception 'already_purchased'; end if;
  insert into purchases (user_id, photo_id, amount_cents) values (p_user, p_photo, v_price) returning id into v_pid;
  v_bal := _apply_balance(p_user, -v_price, 'photo_purchase', v_pid, null);
  return jsonb_build_object('purchase_id', v_pid, 'balance_cents', v_bal);
end $$;

create function public.create_custom_order(p_user uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_bal bigint;
begin
  perform 1 from wallets where user_id = p_user for update;
  if not found then raise exception 'wallet_not_found'; end if;
  insert into custom_orders (user_id) values (p_user) returning id into v_id;
  v_bal := _apply_balance(p_user, -10000, 'custom_order', v_id, null);
  return jsonb_build_object('id', v_id, 'balance_cents', v_bal);
end $$;

-- Idempotent crediting. The Worker must already have verified on TronGrid: recipient, USDT contract,
-- SUCCESS status, confirmations. Here: one TXID once, exact-amount rules, atomic credit.
create function public.credit_deposit(p_order uuid, p_tx text, p_amount_micro bigint) returns text
language plpgsql security definer set search_path = public as $$
declare o deposit_orders%rowtype; v_res text;
begin
  select * into o from deposit_orders where id = p_order for update;
  if not found then raise exception 'order_not_found'; end if;
  insert into payment_events (tx_hash, deposit_order_id, amount_usdt, status) values (p_tx, p_order, p_amount_micro, 'received')
  on conflict (tx_hash) do nothing;
  if not found then return 'duplicate'; end if;
  if o.status <> 'pending' then
    update payment_events set status = 'order_closed', processed_at = now() where tx_hash = p_tx; return 'order_closed';
  end if;
  if p_amount_micro < o.expected_usdt_amount then          -- underpayment: never credited, goes to manual review
    update deposit_orders set status = 'underpaid', tx_hash = p_tx where id = o.id;
    update payment_events set status = 'underpaid', processed_at = now() where tx_hash = p_tx; return 'underpaid';
  end if;
  perform 1 from wallets where user_id = o.user_id for update;
  update deposit_orders set status = 'paid', tx_hash = p_tx, paid_at = now() where id = o.id;
  perform _apply_balance(o.user_id, o.amount_cents, 'deposit', o.id, p_tx);
  v_res := case when p_amount_micro > o.expected_usdt_amount then 'overpaid_review' else 'credited' end;  -- credits invoice amount only
  update payment_events set status = v_res, processed_at = now() where tx_hash = p_tx;
  return v_res;
end $$;

create function public.expire_deposits() returns integer
language sql security definer set search_path = public as $$
  with u as (update deposit_orders set status = 'expired' where status = 'pending' and expires_at < now() returning 1) select count(*)::int from u $$;

create function public.admin_adjust_balance(p_admin uuid, p_user uuid, p_delta bigint, p_reason text) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_bal bigint;
begin
  if not exists (select 1 from profiles where id = p_admin and is_admin) then raise exception 'forbidden'; end if;
  if p_delta = 0 or length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'invalid_adjustment'; end if;
  perform 1 from wallets where user_id = p_user for update;
  v_bal := _apply_balance(p_user, p_delta, 'admin_adjustment', null, null);
  insert into audit_log (admin_id, action, target_user, details) values (p_admin, 'balance_adjustment', p_user, jsonb_build_object('delta_cents', p_delta, 'reason', p_reason));
  return v_bal;
end $$;

create function public.username_available(p_username text) returns boolean
language sql security definer set search_path = public stable as $$
  select not exists (select 1 from profiles where lower(username) = lower(p_username)) $$;

-- ---------- privileges and RLS ----------
revoke all on all tables in schema public from anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;
grant select on public.profiles, public.wallets, public.deposit_orders, public.transactions, public.purchases, public.custom_orders to authenticated;
grant update (username) on public.profiles to authenticated;                  -- is_admin can never be self-edited
grant select (id, slug, title, description, category, tier, price_cents, preview_path, is_active, created_at) on public.photos to anon, authenticated;  -- original_path hidden
grant execute on function public.username_available(text) to anon, authenticated;
grant execute on all functions in schema public to service_role;

alter table public.profiles enable row level security;
alter table public.wallets enable row level security;
alter table public.deposit_orders enable row level security;
alter table public.transactions enable row level security;
alter table public.photos enable row level security;
alter table public.purchases enable row level security;
alter table public.custom_orders enable row level security;
alter table public.payment_events enable row level security;   -- no policies: service_role only
alter table public.audit_log enable row level security;        -- no policies: service_role only

create policy own_profile_read on public.profiles for select to authenticated using (id = (select auth.uid()));
create policy own_profile_update on public.profiles for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));
create policy own_wallet on public.wallets for select to authenticated using (user_id = (select auth.uid()));
create policy own_deposits on public.deposit_orders for select to authenticated using (user_id = (select auth.uid()));
create policy own_transactions on public.transactions for select to authenticated using (user_id = (select auth.uid()));
create policy own_purchases on public.purchases for select to authenticated using (user_id = (select auth.uid()));
create policy own_custom_orders on public.custom_orders for select to authenticated using (user_id = (select auth.uid()));
create policy active_photos on public.photos for select to anon, authenticated using (is_active);
