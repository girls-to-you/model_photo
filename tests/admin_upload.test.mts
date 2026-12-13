// Run: node --experimental-transform-types --no-warnings tests/admin_upload.test.mts   (Node 22+; same .ts-import copy trick as the other worker tests, see worker/README.md)
import worker from "../worker/src/index.ts";
const U = "00000000-0000-0000-0000-00000000000a", EXISTING = "11111111-1111-1111-1111-111111111111", MISSING = "99999999-9999-9999-9999-999999999999", SECRET = "sb_secret_TOPSECRET";
const puts: string[] = [], deletes: string[] = []; let patches = 0, patchReturns: unknown[] = [{ id: EXISTING }], admin = true, rpcError: string | null = null, priorPath: string | null = null; const logs: string[] = [];
const R2 = { put: async (k: string) => { puts.push(k); }, delete: async (k: string) => { deletes.push(k); }, get: async () => null };
const env: any = { SUPABASE_URL: "https://x.supabase.co", SUPABASE_PUBLISHABLE_KEY: "pub", SUPABASE_SERVICE_ROLE_KEY: SECRET, ALLOWED_ORIGIN: "https://girls-to-you.github.io", FILE_SIGNING_SECRET: "s", R2_PRIVATE: R2 };
const ok = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s });
(globalThis as any).fetch = async (u: string, init: any = {}) => {
  const url = String(u);
  if (url.includes("/auth/v1/user")) return init.headers.Authorization === "Bearer good" ? ok({ id: U }) : ok({}, 401);
  if (url.includes("/profiles?")) return ok([{ is_admin: admin }]);
  if (url.includes("/rpc/purchase_photo")) return rpcError ? ok({ message: rpcError }, 400) : ok({ purchase_id: "p", balance_cents: 450 });
  if (url.includes(`/photos?id=eq.${EXISTING}&select=id,original_path`)) return ok([{ id: EXISTING, original_path: priorPath }]);
  if (url.includes("/photos?id=eq.") && url.includes("select=id,original_path")) return ok([]);   // unknown id
  if (url.includes("/photos?id=eq.") && init.method === "PATCH") { patches++; return ok(patchReturns); }
  return ok([]);
};
for (const k of ["log", "error"] as const) console[k] = (...a: unknown[]) => { logs.push(a.join(" ")); };
const put = (id: string, ct = "image/jpeg", token = "good") => worker.fetch(new Request("https://w.dev/api/admin/photos/" + id + "/original", { method: "PUT", body: "IMG", headers: { Authorization: "Bearer " + token, "Content-Type": ct, "Content-Length": "3" } }), env);
const buy = () => worker.fetch(new Request("https://w.dev/api/photos/purchase", { method: "POST", body: JSON.stringify({ photo_id: EXISTING }), headers: { Authorization: "Bearer good" } }), env);
const reset = () => { puts.length = 0; deletes.length = 0; patches = 0; patchReturns = [{ id: EXISTING }]; priorPath = null; };
let fails = 0; const t = (name: string, c: boolean) => { if (!c) fails++; process.stdout.write((c ? "ok   " : "FAIL ") + name + "\n"); };

// --- upload of an original ---
reset(); let r = await put(MISSING); let b: any = await r.json();
t("upload for unknown photo id -> 404 not_found", r.status === 404 && b.error === "not_found");
t("...nothing written to R2", puts.length === 0);
t("...no database update attempted", patches === 0);
t("...no orphan to clean up (no delete call)", deletes.length === 0);

reset(); r = await put(EXISTING); b = await r.json();
t("upload for existing photo -> 200 with key", r.status === 200 && b.original_path === `photos/${EXISTING}/original`);
t("...file written once to the expected key, DB updated once", puts.length === 1 && puts[0] === `photos/${EXISTING}/original` && patches === 1 && deletes.length === 0);

reset(); patchReturns = []; r = await put(EXISTING);
t("photo vanished during upload -> 404 and the new file is removed", r.status === 404 && puts.length === 1 && deletes.length === 1 && deletes[0] === `photos/${EXISTING}/original`);

reset(); priorPath = `photos/${EXISTING}/original`; patchReturns = []; r = await put(EXISTING);
t("failure while REPLACING an existing original never deletes the old file", r.status === 404 && deletes.length === 0);

reset(); r = await put(EXISTING, "text/html");
t("wrong content type -> 400, nothing written", r.status === 400 && puts.length === 0 && patches === 0);
reset(); r = await put("not-a-uuid");
t("malformed id -> 400, nothing written", r.status === 400 && puts.length === 0);
reset(); admin = false; r = await put(EXISTING);
t("non-admin -> 403, nothing written", r.status === 403 && puts.length === 0 && patches === 0); admin = true;
reset(); r = await put(EXISTING, "image/jpeg", "bad");
t("bad token -> 401, nothing written", r.status === 401 && puts.length === 0);

// --- purchase error mapping (the SQL itself is covered by tests/db_purchase_guard_test.sql) ---
rpcError = "photo_unavailable"; r = await buy(); b = await r.json();
t("photo without original -> 409 photo_unavailable", r.status === 409 && b.error === "photo_unavailable");
rpcError = "photo_not_found"; r = await buy(); t("inactive/unknown photo -> 404 not_found", r.status === 404);
rpcError = "already_purchased"; r = await buy(); t("repeat purchase -> 409 already_purchased", r.status === 409 && (await r.json()).error === "already_purchased");
rpcError = null; r = await buy(); t("purchase ok -> 201", r.status === 201);

t("service key never logged", !logs.some((l) => l.includes(SECRET)));
process.stdout.write(fails ? `\n${fails} FAILED\n` : "\nall passed\n"); process.exit(fails ? 1 : 0);
