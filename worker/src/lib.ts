export interface Env {
  SUPABASE_URL: string; SUPABASE_PUBLISHABLE_KEY: string; ALLOWED_ORIGIN: string;
  SUPABASE_SERVICE_ROLE_KEY: string; FILE_SIGNING_SECRET?: string; R2_PRIVATE?: R2Bucket;
  TRON_WALLET_ADDRESS: string; USDT_CONTRACT: string; TRONGRID_BASE: string; TRONGRID_API_KEY?: string;
  TELEGRAM_BOT_TOKEN?: string; TELEGRAM_CHAT_ID?: string;
}
export class HttpError extends Error { constructor(public status: number, public code: string, message?: string) { super(message ?? code); } }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (s: unknown): s is string => typeof s === "string" && UUID.test(s);

/** Verifies the user's JWT with Supabase Auth on every request (signature, expiry, revoked sessions). */
export async function verifyUser(env: Env, req: Request): Promise<{ id: string }> {
  const m = /^Bearer (.+)$/.exec(req.headers.get("Authorization") ?? "");
  if (!m) throw new HttpError(401, "auth", "Please sign in first.");
  const r = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, { headers: { apikey: env.SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${m[1]}` } });
  if (!r.ok) throw new HttpError(401, "auth", "Session expired. Please sign in again.");
  const u = (await r.json()) as { id?: unknown };
  if (!isUuid(u.id)) throw new HttpError(401, "auth", "Invalid session.");
  return { id: u.id };   // the ONLY source of user_id in this API
}

const DB_ERRORS: Record<string, [number, string, string]> = {
  insufficient_balance: [402, "insufficient_balance", "Not enough balance."],
  already_purchased: [409, "already_purchased", "You already own this photo."],
  photo_not_found: [404, "not_found", "Photo not found."],
  photo_unavailable: [409, "photo_unavailable", "This photo is not available for purchase yet."],
  order_not_found: [404, "not_found", "Order not found."],
  forbidden: [403, "forbidden", "Not allowed."],
  not_refundable: [409, "not_refundable", "This order can no longer be refunded."],
};
/** Service-role call to PostgREST. The key is sent only to Supabase and never logged or returned. */
export async function db(env: Env, path: string, init: RequestInit = {}): Promise<any> {
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  const headers: Record<string, string> = { apikey: key, "Content-Type": "application/json", ...(init.headers as Record<string, string> | undefined) };
  if (key.startsWith("eyJ")) headers.Authorization = `Bearer ${key}`;   // legacy JWT-style keys
  const r = await fetch(`${env.SUPABASE_URL}/rest/v1/${path}`, { ...init, headers });
  const text = await r.text();
  const body = text ? JSON.parse(text) : null;
  if (!r.ok) {
    if (body?.code === "23505") throw new HttpError(409, "conflict", "This value already exists.");   // unique violation
    const known = DB_ERRORS[body?.message];
    if (known) throw new HttpError(...known);
    console.error("db_error", r.status, body?.code);   // code only: never log bodies or keys
    throw new HttpError(500, "server_error", "Something went wrong.");
  }
  return body;
}
export const rpc = (env: Env, fn: string, args: object) => db(env, `rpc/${fn}`, { method: "POST", body: JSON.stringify(args) });

// ---- short-lived signed file tokens (HMAC-SHA256) ----
const enc = new TextEncoder();
const b64u = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const hkey = (env: Env) => {
  if (!env.FILE_SIGNING_SECRET) throw new HttpError(503, "storage_not_configured", "File delivery is not configured yet.");
  return crypto.subtle.importKey("raw", enc.encode(env.FILE_SIGNING_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
};
export async function signFile(env: Env, key: string, ttl = 120): Promise<string> {
  const p = b64u(enc.encode(JSON.stringify({ k: key, e: Math.floor(Date.now() / 1000) + ttl })));
  return `${p}.${b64u(await crypto.subtle.sign("HMAC", await hkey(env), enc.encode(p)))}`;
}
export async function verifyFile(env: Env, token: string): Promise<string | null> {
  try {
    const [p, s] = token.split(".");
    if (!p || !s || !(await crypto.subtle.verify("HMAC", await hkey(env), unb64u(s), enc.encode(p)))) return null;
    const d = JSON.parse(new TextDecoder().decode(unb64u(p))) as { k: string; e: number };
    return d.e >= Date.now() / 1000 ? d.k : null;
  } catch (e) { if (e instanceof HttpError) throw e; return null; }
}
