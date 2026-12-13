// Run on a copy with ".ts" import extensions (see worker/README.md): node --experimental-transform-types --no-warnings tests/payments.test.mts
import { createDeposit, processTransfers, fmtUsdt } from "../worker/src/payments.ts";
const W = "TE3G3U7p6EZ8xSFWpGtmQXMjeuqs1ojDiY", C = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t", U = "00000000-0000-0000-0000-00000000000a", O = "22222222-2222-2222-2222-222222222222";
const env: any = { SUPABASE_URL: "https://x.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "sb_secret_SRK", TRON_WALLET_ADDRESS: W, USDT_CONTRACT: C, TRONGRID_BASE: "https://tg.test", TRONGRID_API_KEY: "TG_SECRET", TELEGRAM_BOT_TOKEN: "TG_BOT_TOKEN", TELEGRAM_CHAT_ID: "1" };
const T0 = Date.parse("2026-12-13T10:00:00Z"), T1 = T0 + 30 * 60_000;
const order = { id: O, user_id: U, amount_cents: 500, expected_usdt_amount: 5003417, created_at: new Date(T0).toISOString(), expires_at: new Date(T1).toISOString() };
let calls: { rpc: any[]; events: any[]; tg: number; posts: number; conflictFirst: boolean; receipt: string; tgFails: boolean; rpcResult: string }, logs: string[] = [];
const reset = () => { calls = { rpc: [], events: [], tg: 0, posts: 0, conflictFirst: false, receipt: "SUCCESS", tgFails: false, rpcResult: "credited" }; };
const ok = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s });
(globalThis as any).fetch = async (u: any, init: any = {}) => {
  const url = String(u);
  if (url.includes("api.telegram.org")) { calls.tg++; if (calls.tgFails) throw new Error("boom " + url); return ok({}); }
  if (url.includes("walletsolidity")) return ok({ receipt: { result: calls.receipt } });
  if (url.includes("/rpc/credit_deposit")) { const b = JSON.parse(init.body); calls.rpc.push(b); return ok(calls.rpcResult); }
  if (url.includes("payment_events")) { calls.events.push(...JSON.parse(init.body)); return ok(null, 201); }
  if (url.endsWith("/rest/v1/deposit_orders") && init.method === "POST") { calls.posts++; if (calls.conflictFirst && calls.posts === 1) return ok({ code: "23505", message: "dup" }, 409); return ok([{ ...order, ...JSON.parse(init.body), id: O, status: "pending", created_at: new Date().toISOString() }], 201); }
  if (url.includes("expires_at=gt")) return ok([]);
  if (url.includes("deposit_orders?status=eq.pending")) return ok([order]);
  return ok([]);
};
for (const k of ["log", "error"] as const) console[k] = (...a: unknown[]) => { logs.push(a.join(" ")); };
let fails = 0; const t = (n: string, c: boolean) => { if (!c) fails++; process.stdout.write((c ? "ok   " : "FAIL ") + n + "\n"); };
const tr = (o: any = {}) => ({ transaction_id: "tx" + Math.random().toString(36).slice(2), from: "TFrom", to: W, value: "5003417", block_timestamp: T0 + 5 * 60_000, type: "Transfer", token_info: { address: C }, ...o });
const code = async (f: () => Promise<unknown>) => { try { await f(); return "none"; } catch (e: any) { return e.code; } };

reset();
for (const bad of [499, 50_001, 5.5, "500", null]) t(`invalid amount ${JSON.stringify(bad)} rejected`, (await code(() => createDeposit(env, U, bad))) === "invalid_amount");
let d = await createDeposit(env, U, 500); const micro = Number(d.expected_usdt_amount.replace(".", ""));
t("invoice amount = $5 + sub-cent suffix", micro > 5_000_000 && micro < 5_010_000 && d.wallet_address === W);
reset(); calls.conflictFirst = true; await createDeposit(env, U, 1000); t("reserved amount -> retries with another", calls.posts === 2);
t("fmtUsdt exact (no float)", fmtUsdt(5003417) === "5.003417" && fmtUsdt(100000000n) === "100.000000");

reset(); let r = await processTransfers(env, [tr({ transaction_id: "txGOOD" })]);
t("correct payment credited with exact micro amount", calls.rpc.length === 1 && calls.rpc[0].p_tx === "txGOOD" && calls.rpc[0].p_amount_micro === 5003417 && calls.rpc[0].p_order === O && r.credited === 1);
t("owner notified on credit", calls.tg === 1);
reset(); await processTransfers(env, [tr({ token_info: { address: "TWrongContract" } })]); t("wrong contract ignored", calls.rpc.length === 0 && calls.events.length === 0);
reset(); await processTransfers(env, [tr({ to: "TSomeoneElse" })]); t("wrong recipient ignored", calls.rpc.length === 0 && calls.events.length === 0);
reset(); await processTransfers(env, [tr({ value: "4900000" })]); t("underpayment never credited, queued for review", calls.rpc.length === 0 && calls.events[0]?.status === "unmatched");
reset(); await processTransfers(env, [tr({ value: "9000000" })]); t("overpayment (no exact invoice) never auto-credited", calls.rpc.length === 0 && calls.events.length === 1);
reset(); await processTransfers(env, [tr({ block_timestamp: T1 + 60_000 })]); t("payment after expiry not credited", calls.rpc.length === 0 && calls.events.length === 1);
reset(); await processTransfers(env, [tr({ block_timestamp: T0 - 60_000 })]); t("payment before invoice existed not credited", calls.rpc.length === 0);
reset(); calls.receipt = "REVERT"; await processTransfers(env, [tr()]); t("failed execution not credited", calls.rpc.length === 0);
reset(); await processTransfers(env, [tr({ value: "5.003417" })]); t("non-integer value ignored", calls.rpc.length === 0 && calls.events.length === 0);
reset(); calls.rpcResult = "duplicate"; await processTransfers(env, [tr()]); t("duplicate TXID: DB says duplicate, no second alert", calls.tg === 0);
reset(); calls.tgFails = true; await processTransfers(env, [tr()]); t("telegram failure does not break crediting", calls.rpc.length === 1);
t("no secrets in logs", !logs.some((l) => /TG_SECRET|TG_BOT_TOKEN|sb_secret_SRK/.test(l)));
process.stdout.write(fails ? `\n${fails} FAILED\n` : "\nall passed\n"); process.exit(fails ? 1 : 0);
