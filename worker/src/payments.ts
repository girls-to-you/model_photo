import { type Env, HttpError, db, rpc, isUuid } from "./lib";
import { notify } from "./notifications";

// USDT has 6 decimals, so 1 cent = 10_000 micro-USDT. All amounts are integers (BigInt for comparisons): no floats.
const MIN_CENTS = 500, MAX_CENTS = 50_000;       // $5 .. $500 per invoice
const TTL_MIN = 30;                              // invoice lifetime
const GRACE_MIN = 15;                            // keep matching after expiry: a payment made in time may confirm later
const MAX_PENDING = 3;                           // per user, so nobody can reserve all unique amounts
const DAILY_CRON = "0 3 * * *";

export const fmtUsdt = (micro: number | bigint) => { const b = BigInt(micro); return `${b / 1_000_000n}.${(b % 1_000_000n).toString().padStart(6, "0")}`; };
const view = (o: any) => ({ id: o.id, amount_cents: o.amount_cents, expected_usdt_amount: fmtUsdt(o.expected_usdt_amount), wallet_address: o.wallet_address, status: o.status, expires_at: o.expires_at, created_at: o.created_at, tx_hash: o.tx_hash ?? null });
const COLS = "id,user_id,amount_cents,expected_usdt_amount,wallet_address,status,expires_at,created_at,tx_hash";

/** Creates an invoice. The exact amount (invoice + a sub-cent suffix) is the technical identifier, not a fee: the user is credited amount_cents. */
export async function createDeposit(env: Env, userId: string, amountCents: unknown) {
  if (!Number.isInteger(amountCents) || (amountCents as number) < MIN_CENTS || (amountCents as number) > MAX_CENTS) throw new HttpError(400, "invalid_amount", "Amount must be between $5 and $500.");
  const open = await db(env, `deposit_orders?user_id=eq.${userId}&status=eq.pending&expires_at=gt.${new Date().toISOString()}&select=id`);
  if (open.length >= MAX_PENDING) throw new HttpError(429, "too_many_pending", "You have several unpaid invoices. Wait for them to expire or pay one.");
  const expires_at = new Date(Date.now() + TTL_MIN * 60_000).toISOString();
  for (let i = 0; i < 12; i++) {
    const suffix = (crypto.getRandomValues(new Uint32Array(1))[0] % 9999) + 1;           // 1..9999 micro-USDT, always < $0.01
    const row = { user_id: userId, amount_cents: amountCents, expected_usdt_amount: (amountCents as number) * 10_000 + suffix, wallet_address: env.TRON_WALLET_ADDRESS, expires_at };
    try { return view((await db(env, "deposit_orders", { method: "POST", headers: { Prefer: "return=representation" }, body: JSON.stringify(row) }))[0]); }
    catch (e) { if (e instanceof HttpError && e.code === "conflict") continue; throw e; }   // amount already reserved by another pending invoice: retry
  }
  throw new HttpError(503, "busy", "Please try again in a moment.");
}
export async function depositStatus(env: Env, userId: string, id: unknown) {
  if (!isUuid(id)) throw new HttpError(400, "invalid", "Invalid order id.");
  const o = (await db(env, `deposit_orders?id=eq.${id}&user_id=eq.${userId}&select=${COLS}`))[0];
  if (!o) throw new HttpError(404, "not_found", "Order not found.");
  return view(o);
}

/** The signed-in user's invoices, newest first. The user_id filter comes from the verified JWT, never from the request. */
export async function depositHistory(env: Env, userId: string) {
  return { orders: (await db(env, `deposit_orders?user_id=eq.${userId}&select=${COLS}&order=created_at.desc&limit=30`)).map(view) };
}

// ---------- blockchain side ----------
interface Transfer { transaction_id: string; from?: string; to: string; value: string; block_timestamp: number; type?: string; token_info?: { address?: string } }
const tgHeaders = (env: Env): Record<string, string> => ({ Accept: "application/json", ...(env.TRONGRID_API_KEY ? { "TRON-PRO-API-KEY": env.TRONGRID_API_KEY } : {}) });
const MAINNET = "https://api.trongrid.io";

/** Confirmed (solidified) incoming USDT transfers only. Newest first, a few pages max. */
async function fetchTransfers(env: Env, minTs: number): Promise<Transfer[]> {
  const out: Transfer[] = []; let fp: string | undefined;
  for (let page = 0; page < 3; page++) {
    const q = new URLSearchParams({ only_to: "true", only_confirmed: "true", contract_address: env.USDT_CONTRACT, limit: "200", order_by: "block_timestamp,desc", min_timestamp: String(minTs), ...(fp ? { fingerprint: fp } : {}) });
    const r = await fetch(`${env.TRONGRID_BASE}/v1/accounts/${env.TRON_WALLET_ADDRESS}/transactions/trc20?${q}`, { headers: tgHeaders(env) });
    if (!r.ok) throw new Error(`trongrid_${r.status}`);
    const j = (await r.json()) as { data?: Transfer[]; meta?: { fingerprint?: string } };
    out.push(...(j.data ?? [])); fp = j.meta?.fingerprint; if (!fp) break;
  }
  return out;
}
/** Execution result from the solidity node: a reverted call is never credited. */
async function txSucceeded(env: Env, txid: string): Promise<boolean> {
  const r = await fetch(`${env.TRONGRID_BASE}/walletsolidity/gettransactioninfobyid`, { method: "POST", headers: { ...tgHeaders(env), "Content-Type": "application/json" }, body: JSON.stringify({ value: txid }) });
  if (!r.ok) return false;
  return ((await r.json()) as { receipt?: { result?: string } })?.receipt?.result === "SUCCESS";
}

/**
 * Matches transfers to pending invoices by EXACT amount, inside the invoice time window, then credits via the
 * idempotent SQL function. Anything that cannot be attributed with certainty (wrong amount, outside the window,
 * order already closed) is recorded as 'unmatched' for manual review and is NEVER auto-credited:
 * guessing could credit one user with another user's payment.
 */
export async function processTransfers(env: Env, transfers: Transfer[]) {
  const pending: any[] = await db(env, `deposit_orders?status=eq.pending&select=${COLS}`);
  const byAmount = new Map(pending.map((o) => [String(o.expected_usdt_amount), o]));
  const review: { tx_hash: string; amount_usdt: number; status: string }[] = [];
  let credited = 0, creditedTxs: string[] = [];
  for (const t of transfers) {
    // Defence in depth: the query already filters, but we re-check recipient, contract and type on every row.
    if (t.to !== env.TRON_WALLET_ADDRESS || t.token_info?.address !== env.USDT_CONTRACT || (t.type && t.type !== "Transfer")) continue;
    let value: bigint; try { value = BigInt(t.value); } catch { continue; }
    if (value <= 0n || value > 10n ** 15n) continue;
    const o = byAmount.get(value.toString());
    if (!o) { review.push({ tx_hash: t.transaction_id, amount_usdt: Number(value), status: "unmatched" }); continue; }
    if (t.block_timestamp < Date.parse(o.created_at) || t.block_timestamp > Date.parse(o.expires_at)) { review.push({ tx_hash: t.transaction_id, amount_usdt: Number(value), status: "unmatched" }); continue; }
    if (credited >= 15) break;                                  // stay inside the free-plan subrequest limit; the next run continues
    if (!(await txSucceeded(env, t.transaction_id))) { console.error("tx_not_successful"); continue; }
    const res = await rpc(env, "credit_deposit", { p_order: o.id, p_tx: t.transaction_id, p_amount_micro: Number(value) });
    credited++;
    if (res === "credited" || res === "overpaid_review") { creditedTxs.push(t.transaction_id); await notify(env, `Deposit credited\nOrder: ${o.id}\nUser: ${o.user_id}\nAmount: $${(o.amount_cents / 100).toFixed(2)} (${fmtUsdt(value)} USDT)\nTXID: ${t.transaction_id}\nStatus: ${res}`); }
  }
  if (review.length) await db(env, "payment_events?on_conflict=tx_hash", { method: "POST", headers: { Prefer: "resolution=ignore-duplicates,return=minimal" }, body: JSON.stringify(review) });
  return { credited: creditedTxs.length, review: review.length };
}

let lastErrorAlert = 0;
/** Cron entry. Every minute: scan only while invoices are open. Daily: 48h reconciliation + keep-alive for the free Supabase plan. */
export async function handleCron(env: Env, cron: string) {
  const daily = cron === DAILY_CRON;
  try {
    if (!env.TRONGRID_API_KEY && env.TRONGRID_BASE === MAINNET) throw new Error("trongrid_key_missing");   // Nile/test endpoints work without a key
    const pending: any[] = await db(env, "deposit_orders?status=eq.pending&select=created_at&order=created_at.asc&limit=1");
    if (daily || pending.length) {
      const minTs = daily ? Date.now() - 48 * 3600_000 : Date.parse(pending[0].created_at) - 60_000;
      const r = await processTransfers(env, await fetchTransfers(env, minTs));
      if (daily) {
        const open = await db(env, "payment_events?status=eq.unmatched&select=tx_hash");
        await notify(env, `Daily payment check done.\nCredited now: ${r.credited}\nUnmatched payments awaiting review: ${open.length}`);
      }
    }
    // Expire only after the grace period so slow confirmations of in-time payments are still matched first.
    await db(env, `deposit_orders?status=eq.pending&expires_at=lt.${new Date(Date.now() - GRACE_MIN * 60_000).toISOString()}`, { method: "PATCH", body: JSON.stringify({ status: "expired" }) });
  } catch (e) {
    console.error("payment_check_failed", e instanceof Error ? e.message.slice(0, 60) : "error");
    if (Date.now() - lastErrorAlert > 3600_000) { lastErrorAlert = Date.now(); await notify(env, "Payment check failed. Retrying every minute. See Worker logs."); }
  }
}
