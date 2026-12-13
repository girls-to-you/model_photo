// Run: node --experimental-transform-types --no-warnings tests/worker.test.mts   (Node 22+)
import worker from "../worker/src/index.ts";
const U = "00000000-0000-0000-0000-00000000000a", P = "11111111-1111-1111-1111-111111111111", SECRET = "sb_secret_TOPSECRET";
const env: any = { SUPABASE_URL: "https://x.supabase.co", SUPABASE_PUBLISHABLE_KEY: "pub", SUPABASE_SERVICE_ROLE_KEY: SECRET, ALLOWED_ORIGIN: "https://girls-to-you.github.io", FILE_SIGNING_SECRET: "s" };
let admin = false, rpcError: string | null = null; const logs: string[] = [];
const ok = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s });
(globalThis as any).fetch = async (u: string, init: any = {}) => {
  const url = String(u);
  if (url.includes("/auth/v1/user")) return init.headers.Authorization === "Bearer good" ? ok({ id: U }) : ok({}, 401);
  if (url.includes("/rpc/purchase_photo")) return rpcError ? ok({ message: rpcError }, 400) : ok({ purchase_id: "p", balance_cents: 750 });
  if (url.includes("/wallets?")) return ok([{ balance_cents: 1234 }]);
  if (url.includes("/profiles?")) return ok([{ is_admin: admin }]);
  if (url.endsWith("/rest/v1/photos") && init.method === "POST") return ok({ code: "23505", message: "duplicate key" }, 409);
  if (url.includes("/rpc/create_custom_order")) return ok({ id: P, balance_cents: 0, existing: true });
  return ok([]);
};
for (const k of ["log", "error"] as const) console[k] = (...a: unknown[]) => { logs.push(a.join(" ")); };
const call = (path: string, init: RequestInit = {}, token?: string, origin?: string) => worker.fetch(new Request("https://w.dev" + path, { ...init, headers: { ...(token ? { Authorization: "Bearer " + token } : {}), ...(origin ? { Origin: origin } : {}), ...(init.headers ?? {}) } }), env);
let fails = 0; const t = (name: string, c: boolean) => { if (!c) fails++; process.stdout.write((c ? "ok   " : "FAIL ") + name + "\n"); };

let r = await call("/api/wallet/balance"); t("no token -> 401", r.status === 401);
r = await call("/api/wallet/balance", {}, "bad"); t("bad token -> 401", r.status === 401);
r = await call("/api/wallet/balance", {}, "good"); t("balance from verified user", r.status === 200 && (await r.json()).balance_cents === 1234);
r = await call("/api/wallet/balance", {}, "good", "https://girls-to-you.github.io"); t("CORS allowed origin", r.headers.get("Access-Control-Allow-Origin") === "https://girls-to-you.github.io");
r = await call("/api/wallet/balance", {}, "good", "https://evil.example"); t("CORS other origin gets no header", !r.headers.get("Access-Control-Allow-Origin"));
r = await call("/api/wallet/balance", { method: "OPTIONS" }, undefined, "https://evil.example"); t("preflight evil -> 403", r.status === 403);
r = await call("/api/wallet/balance", { method: "OPTIONS" }, undefined, "https://girls-to-you.github.io"); t("preflight ok -> 204", r.status === 204);
r = await call("/api/photos/purchase", { method: "POST", body: JSON.stringify({ photo_id: "x'; drop" }) }, "good"); t("bad photo id -> 400", r.status === 400);
r = await call("/api/photos/purchase", { method: "POST", body: JSON.stringify({ photo_id: P, user_id: "someone-else" }) }, "good"); t("purchase ok, ignores user_id from client", r.status === 201);
rpcError = "insufficient_balance"; r = await call("/api/photos/purchase", { method: "POST", body: JSON.stringify({ photo_id: P }) }, "good"); t("insufficient balance -> 402", r.status === 402 && (await r.json()).error === "insufficient_balance");
rpcError = "already_purchased"; r = await call("/api/photos/purchase", { method: "POST", body: JSON.stringify({ photo_id: P }) }, "good"); t("double purchase -> 409", r.status === 409);
r = await call("/api/photos/access?photo_id=" + P, {}, "good"); t("access without purchase -> 403", r.status === 403);
r = await call("/api/admin/photos", { method: "POST", body: "{}" }, "good"); t("non-admin -> 403", r.status === 403);
r = await call("/api/deposits/create", { method: "POST" }, "good"); t("deposits not implemented -> 501", r.status === 501);
r = await call("/api/files?t=garbage"); t("forged file token -> 403", r.status === 403);
admin = true; r = await call("/api/admin/photos", { method: "POST", body: JSON.stringify({ slug: "a", title: "t", tier: "premium", price_cents: 250 }) }, "good"); t("duplicate slug -> 409 (not 500)", r.status === 409); admin = false;
r = await call("/api/custom-orders/create", { method: "POST" }, "good"); t("repeat order create returns existing, 200", r.status === 200 && (await r.json()).existing === true);
t("service key never logged", !logs.some((l) => l.includes(SECRET)));
process.stdout.write(fails ? `\n${fails} FAILED\n` : "\nall passed\n"); process.exit(fails ? 1 : 0);
