import { type Env, HttpError, isUuid, verifyUser, db, rpc, signFile, verifyFile } from "./lib";
import { createDeposit, depositStatus, depositHistory, handleCron } from "./payments";

const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
async function readJson(req: Request): Promise<Record<string, unknown>> {
  if (Number(req.headers.get("Content-Length") ?? 0) > 20_000) throw new HttpError(413, "too_large", "Request too large.");
  try { const b = await req.json(); if (b && typeof b === "object") return b as Record<string, unknown>; } catch { /* fall through */ }
  throw new HttpError(400, "bad_json", "Invalid request body.");
}
const text = (v: unknown, max: number, required = true): string | null => {
  if (v == null || v === "") { if (required) throw new HttpError(400, "invalid", "A required field is missing."); return null; }
  if (typeof v !== "string" || v.trim().length > max) throw new HttpError(400, "invalid", `Text must be at most ${max} characters.`);
  return v.trim();
};
// Best-effort per-isolate limiter (Workers have no shared memory). Add a Cloudflare WAF rate-limit rule for hard limits.
const hits = new Map<string, { n: number; t: number }>();
function limit(key: string, max = 120) {
  const now = Date.now(), h = hits.get(key);
  if (!h || now - h.t > 60_000) { hits.set(key, { n: 1, t: now }); if (hits.size > 5000) hits.clear(); return; }
  if (++h.n > max) throw new HttpError(429, "rate_limited", "Too many requests. Try again shortly.");
}
function corsHeaders(env: Env, req: Request): Record<string, string> {
  const o = req.headers.get("Origin"), h: Record<string, string> = { Vary: "Origin" };
  if (o && o === env.ALLOWED_ORIGIN) Object.assign(h, { "Access-Control-Allow-Origin": o, "Access-Control-Allow-Headers": "Authorization, Content-Type", "Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS", "Access-Control-Max-Age": "600" });
  return h;
}
async function requireAdmin(env: Env, userId: string) {
  const p = await db(env, `profiles?id=eq.${userId}&select=is_admin`);
  if (!p[0]?.is_admin) throw new HttpError(403, "forbidden", "Not allowed.");   // checked on the server, every call
}
const need = (env: Env) => env.R2_PRIVATE ?? (() => { throw new HttpError(503, "storage_not_configured", "File storage is not configured yet."); })();
async function fileUrl(env: Env, req: Request, key: string | null) {
  if (!key) return null;
  return `${new URL(req.url).origin}/api/files?t=${await signFile(env, key)}`;
}
async function photoAccess(env: Env, req: Request, userId: string, photoId: string) {
  const own = await db(env, `purchases?user_id=eq.${userId}&photo_id=eq.${photoId}&select=id`);
  if (!own.length) throw new HttpError(403, "not_purchased", "Buy this photo to view it.");
  const p = await db(env, `photos?id=eq.${photoId}&select=original_path`);
  if (!p[0]?.original_path) throw new HttpError(404, "not_found", "File not found.");
  return fileUrl(env, req, p[0].original_path);
}
const orderView = (o: any) => ({ id: o.id, payment_status: o.payment_status, fulfillment_status: o.fulfillment_status, brief_submitted: !!o.brief_submitted_at, created_at: o.created_at, completed_at: o.completed_at });
const ORDER_COLS = "id,payment_status,fulfillment_status,brief_submitted_at,created_at,completed_at,result_paths";
const safeName = (n: string) => n.replace(/[^A-Za-z0-9._-]/g, "_").slice(-80);
const MAX_UPLOAD = 100 * 1024 * 1024;

async function route(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url), path = url.pathname, m = req.method;
  let g: RegExpExecArray | null;
  if (path === "/api/health") return json({ ok: true });

  // Signed file download: the token itself is the credential (img/download links can't send headers). Valid for 2 minutes.
  if (path === "/api/files" && m === "GET") {
    const key = await verifyFile(env, url.searchParams.get("t") ?? "");
    if (!key) throw new HttpError(403, "bad_link", "This link is invalid or has expired.");
    const obj = await need(env).get(key);
    if (!obj) throw new HttpError(404, "not_found", "File not found.");
    return new Response(obj.body, { headers: { "Content-Type": obj.httpMetadata?.contentType ?? "application/octet-stream", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
  }
  // Free samples that the admin replaced. Public on purpose: these are the free previews anyone can see.
  if (path === "/api/free" && m === "GET") {
    const o = await need(env).list({ prefix: "free/" });
    const overrides: Record<string, string> = {};
    for (const it of o.objects) { const n = /^free\/(\d{1,2})$/.exec(it.key); if (n) overrides[String(Number(n[1]))] = String(it.etag ?? it.uploaded?.getTime?.() ?? "1"); }
    return json({ overrides });
  }
  if ((g = /^\/api\/free\/(\d{1,2})$/.exec(path)) && m === "GET") {
    const obj = await need(env).get(`free/${Number(g[1])}`);
    if (!obj) throw new HttpError(404, "not_found", "File not found.");
    return new Response(obj.body, { headers: { "Content-Type": obj.httpMetadata?.contentType ?? "image/jpeg", "Cache-Control": "public, max-age=300", "X-Content-Type-Options": "nosniff", "Cross-Origin-Resource-Policy": "cross-origin" } });
  }
  if ((g = /^\/api\/preview\/([^/]+)$/.exec(path)) && m === "GET") {   // pre-blurred teaser of a paid photo (public by design)
    if (!isUuid(g[1])) throw new HttpError(400, "invalid", "Invalid photo id.");
    const obj = await need(env).get(`preview/${g[1]}`);
    if (!obj) throw new HttpError(404, "not_found", "File not found.");
    return new Response(obj.body, { headers: { "Content-Type": obj.httpMetadata?.contentType ?? "image/jpeg", "Cache-Control": "public, max-age=300", "X-Content-Type-Options": "nosniff", "Cross-Origin-Resource-Policy": "cross-origin" } });
  }
  if (!path.startsWith("/api/")) throw new HttpError(404, "not_found", "Not found.");

  const user = await verifyUser(env, req);      // everything below requires a verified user
  limit(user.id);

  if (path === "/api/wallet/balance" && m === "GET") {
    const w = await db(env, `wallets?user_id=eq.${user.id}&select=balance_cents`);
    return json({ balance_cents: w[0]?.balance_cents ?? 0 });
  }
  if (path === "/api/wallet/transactions" && m === "GET") {
    const n = Math.min(Math.max(parseInt(url.searchParams.get("limit") ?? "50", 10) || 50, 1), 100);
    return json({ transactions: await db(env, `transactions?user_id=eq.${user.id}&select=id,amount_cents,balance_after_cents,transaction_type,status,reference_id,tx_hash,created_at&order=created_at.desc&limit=${n}`) });
  }
  if (path === "/api/deposits/create" && m === "POST") return json(await createDeposit(env, user.id, (await readJson(req)).amount_cents), 201);   // amount in cents; address/amount/status come from the server
  if (path === "/api/deposits/history" && m === "GET") return json(await depositHistory(env, user.id));
  if (path === "/api/deposits/status" && m === "GET") return json(await depositStatus(env, user.id, url.searchParams.get("id")));

  if (path === "/api/photos/purchase" && m === "POST") {
    const id = (await readJson(req)).photo_id;
    if (!isUuid(id)) throw new HttpError(400, "invalid", "Invalid photo id.");
    const r = await rpc(env, "purchase_photo", { p_user: user.id, p_photo: id });   // atomic: lock, check, debit, record
    let url2: string | null = null;
    try { url2 = await photoAccess(env, req, user.id, id); } catch { /* purchase stands; fetch the link via /api/photos/access */ }
    return json({ ...r, url: url2 }, 201);
  }
  if (path === "/api/photos/access" && m === "GET") {
    const id = url.searchParams.get("photo_id");
    if (!isUuid(id)) throw new HttpError(400, "invalid", "Invalid photo id.");
    return json({ url: await photoAccess(env, req, user.id, id) });
  }
  if (path === "/api/photos/purchased" && m === "GET")
    return json({ purchases: await db(env, `purchases?user_id=eq.${user.id}&select=id,amount_cents,created_at,photos(id,slug,title,category,tier,preview_path)&order=created_at.desc`) });

  if (path === "/api/custom-orders/create" && m === "POST") {
    const r = await rpc(env, "create_custom_order", { p_user: user.id });   // returns the existing unpaid-brief order instead of charging twice
    return json(r, r.existing ? 200 : 201);
  }
  if (path === "/api/custom-orders" && m === "GET")
    return json({ orders: (await db(env, `custom_orders?user_id=eq.${user.id}&select=${ORDER_COLS}&order=created_at.desc`)).map(orderView) });
  if ((g = /^\/api\/custom-orders\/([^/]+)$/.exec(path)) && m === "GET") {
    if (!isUuid(g[1])) throw new HttpError(400, "invalid", "Invalid order id.");
    const o = (await db(env, `custom_orders?id=eq.${g[1]}&user_id=eq.${user.id}&select=${ORDER_COLS}`))[0];
    if (!o) throw new HttpError(404, "not_found", "Order not found.");
    const files = await Promise.all((o.result_paths as string[]).map((k) => fileUrl(env, req, k)));
    return json({ ...orderView(o), result_urls: files });
  }
  if ((g = /^\/api\/custom-orders\/([^/]+)\/brief$/.exec(path)) && m === "POST") {
    if (!isUuid(g[1])) throw new HttpError(400, "invalid", "Invalid order id.");
    const b = await readJson(req);
    const patch = { outfit: text(b.outfit, 800), location: text(b.location, 800), pose: text(b.pose, 800), additional_requirements: text(b.additional_requirements, 1500, false), brief_submitted_at: new Date().toISOString(), fulfillment_status: "IN_PROGRESS" };
    // One conditional UPDATE: only the owner, only once, only while awaiting the brief, only if paid.
    const r = await db(env, `custom_orders?id=eq.${g[1]}&user_id=eq.${user.id}&payment_status=eq.PAID&fulfillment_status=eq.AWAITING_BRIEF&brief_submitted_at=is.null`, { method: "PATCH", headers: { Prefer: "return=representation" }, body: JSON.stringify(patch) });
    if (!r.length) throw new HttpError(409, "conflict", "This order can't accept a brief (already sent or not paid).");
    return json(orderView(r[0]));
  }

  if (path.startsWith("/api/admin/")) {
    await requireAdmin(env, user.id);
    if (path === "/api/admin/me" && m === "GET") return json({ admin: true });
    if (path === "/api/admin/photos" && m === "GET") {   // every photo, including inactive ones; the private file key is never returned
      const rows = await db(env, "photos?select=id,slug,title,description,category,tier,price_cents,preview_path,original_path,is_active,created_at&order=created_at.desc");
      return json({ photos: rows.map(({ original_path, ...r }: any) => ({ ...r, has_original: !!original_path })) });
    }
    if ((g = /^\/api\/admin\/photos\/([^/]+)$/.exec(path)) && m === "PATCH") {
      if (!isUuid(g[1])) throw new HttpError(400, "invalid", "Invalid photo id.");
      const b = await readJson(req), patch: Record<string, unknown> = {};
      if (b.title !== undefined) patch.title = text(b.title, 120);
      if (b.description !== undefined) patch.description = text(b.description, 500, false) ?? "";
      if (b.category !== undefined) patch.category = text(b.category, 60, false) ?? "";
      if (b.price_cents !== undefined) { if (!Number.isInteger(b.price_cents) || (b.price_cents as number) <= 0) throw new HttpError(400, "invalid", "price_cents must be a positive integer."); patch.price_cents = b.price_cents; }
      if (b.is_active !== undefined) { if (typeof b.is_active !== "boolean") throw new HttpError(400, "invalid", "is_active must be true or false."); patch.is_active = b.is_active; }
      if (!Object.keys(patch).length) throw new HttpError(400, "invalid", "Nothing to change.");
      const r = await db(env, `photos?id=eq.${g[1]}`, { method: "PATCH", headers: { Prefer: "return=representation" }, body: JSON.stringify(patch) });
      if (!r.length) throw new HttpError(404, "not_found", "Photo not found.");
      return json({ id: r[0].id });
    }
    if ((g = /^\/api\/admin\/photos\/([^/]+)\/preview$/.exec(path)) && m === "PUT") {   // blurred teaser, made in the browser before upload
      if (!isUuid(g[1])) throw new HttpError(400, "invalid", "Invalid photo id.");
      const ct = req.headers.get("Content-Type") ?? "";
      if (!/^image\/(jpeg|png|webp)$/.test(ct) || Number(req.headers.get("Content-Length") ?? 3_000_000) > 2 * 1024 * 1024) throw new HttpError(400, "invalid", "Send a JPEG/PNG/WebP under 2 MB.");
      const prior = await db(env, `photos?id=eq.${g[1]}&select=id`);
      if (!prior.length) throw new HttpError(404, "not_found", "Photo not found. Create the photo record first.");
      await need(env).put(`preview/${g[1]}`, req.body, { httpMetadata: { contentType: ct } });
      const preview_path = `${new URL(req.url).origin}/api/preview/${g[1]}`;
      await db(env, `photos?id=eq.${g[1]}`, { method: "PATCH", body: JSON.stringify({ preview_path }) });
      return json({ preview_path });
    }
    if (path === "/api/admin/custom-orders" && m === "GET") {
      const rows = await db(env, "custom_orders?select=id,user_id,amount_cents,payment_status,fulfillment_status,outfit,location,pose,additional_requirements,brief_submitted_at,result_paths,created_at,completed_at&order=created_at.desc&limit=100");
      const ids = [...new Set(rows.map((o: any) => o.user_id))].filter(isUuid);
      const names: Record<string, string> = {};
      if (ids.length) for (const u of await db(env, `profiles?id=in.(${ids.join(",")})&select=id,username`)) names[u.id] = u.username;
      return json({ orders: rows.map(({ result_paths, ...o }: any) => ({ ...o, username: names[o.user_id] ?? null, files: result_paths.length })) });
    }
    if ((g = /^\/api\/admin\/free\/(\d{1,2})$/.exec(path)) && (m === "PUT" || m === "DELETE")) {   // replace / reset free sample N (1-10)
      const n = Number(g[1]); if (n < 1 || n > 10) throw new HttpError(400, "invalid", "Sample number must be 1-10.");
      const key = `free/${n}`, bucket = need(env);
      if (m === "DELETE") { await bucket.delete(key); return json({ reset: n }); }
      const ct = req.headers.get("Content-Type") ?? "";
      if (!/^image\/(jpeg|png|webp)$/.test(ct) || Number(req.headers.get("Content-Length") ?? MAX_UPLOAD + 1) > 20 * 1024 * 1024) throw new HttpError(400, "invalid", "Send a JPEG/PNG/WebP under 20 MB.");
      await bucket.put(key, req.body, { httpMetadata: { contentType: ct } });
      return json({ replaced: n });
    }
    if (path === "/api/admin/photos" && m === "POST") {
      const b = await readJson(req), price = b.price_cents;
      if (b.tier !== "regular" && b.tier !== "premium") throw new HttpError(400, "invalid", "tier must be regular or premium.");
      if (!Number.isInteger(price) || (price as number) <= 0) throw new HttpError(400, "invalid", "price_cents must be a positive integer.");
      const row = { slug: text(b.slug, 60), title: text(b.title, 120), description: text(b.description, 500, false) ?? "", category: text(b.category, 60, false) ?? "", tier: b.tier, price_cents: price, preview_path: text(b.preview_path, 200, false), is_active: b.is_active !== false };
      return json((await db(env, "photos", { method: "POST", headers: { Prefer: "return=representation" }, body: JSON.stringify(row) }))[0], 201);
    }
    if ((g = /^\/api\/admin\/photos\/([^/]+)\/original$/.exec(path)) && m === "PUT") {   // body = the image file
      if (!isUuid(g[1])) throw new HttpError(400, "invalid", "Invalid photo id.");
      const ct = req.headers.get("Content-Type") ?? "";
      if (!/^image\/(jpeg|png|webp)$/.test(ct) || Number(req.headers.get("Content-Length") ?? MAX_UPLOAD + 1) > MAX_UPLOAD) throw new HttpError(400, "invalid", "Send a JPEG/PNG/WebP under 100 MB.");
      const key = `photos/${g[1]}/original`, bucket = need(env);
      // The photo record must exist BEFORE anything is written to R2 (no orphaned files for unknown ids).
      const prior = await db(env, `photos?id=eq.${g[1]}&select=id,original_path`);
      if (!prior.length) throw new HttpError(404, "not_found", "Photo not found. Create the photo record first.");
      const replacing = prior[0].original_path === key;   // an object already lives at this key: never delete it on failure
      try {
        await bucket.put(key, req.body, { httpMetadata: { contentType: ct } });
        const upd = await db(env, `photos?id=eq.${g[1]}`, { method: "PATCH", headers: { Prefer: "return=representation" }, body: JSON.stringify({ original_path: key }) });
        if (!upd.length) throw new HttpError(404, "not_found", "Photo not found.");   // removed while uploading
      } catch (e) {
        if (!replacing) { try { await bucket.delete(key); } catch { console.error("r2_cleanup_failed"); } }   // leave no orphan behind
        throw e;
      }
      return json({ original_path: key });
    }
    if ((g = /^\/api\/admin\/custom-orders\/([^/]+)\/upload$/.exec(path)) && m === "POST") {   // body = the finished file
      if (!isUuid(g[1])) throw new HttpError(400, "invalid", "Invalid order id.");
      const ct = req.headers.get("Content-Type") ?? "";
      if (!/^(image\/(jpeg|png|webp)|video\/mp4)$/.test(ct) || Number(req.headers.get("Content-Length") ?? MAX_UPLOAD + 1) > MAX_UPLOAD) throw new HttpError(400, "invalid", "Send a JPEG/PNG/WebP image or MP4 under 100 MB.");
      const o = (await db(env, `custom_orders?id=eq.${g[1]}&select=result_paths`))[0];
      if (!o) throw new HttpError(404, "not_found", "Order not found.");
      const key = `custom/${g[1]}/${crypto.randomUUID()}-${safeName(url.searchParams.get("filename") ?? "file")}`;
      await need(env).put(key, req.body, { httpMetadata: { contentType: ct } });
      await db(env, `custom_orders?id=eq.${g[1]}`, { method: "PATCH", body: JSON.stringify({ result_paths: [...o.result_paths, key] }) });
      return json({ key }, 201);
    }
    if ((g = /^\/api\/admin\/custom-orders\/([^/]+)\/status$/.exec(path)) && m === "PATCH") {
      if (!isUuid(g[1])) throw new HttpError(400, "invalid", "Invalid order id.");
      const s = (await readJson(req)).fulfillment_status;
      if (s === "DECLINED") return json({ balance_cents: await rpc(env, "refund_custom_order", { p_admin: user.id, p_order: g[1] }) });   // atomic refund
      if (s !== "IN_PROGRESS" && s !== "COMPLETED") throw new HttpError(400, "invalid", "Status must be IN_PROGRESS, COMPLETED or DECLINED.");
      if (s === "COMPLETED") {
        const o = (await db(env, `custom_orders?id=eq.${g[1]}&select=result_paths,payment_status`))[0];
        if (!o || o.payment_status !== "PAID" || !o.result_paths.length) throw new HttpError(409, "conflict", "Upload the finished files first.");
      }
      const r = await db(env, `custom_orders?id=eq.${g[1]}&payment_status=eq.PAID`, { method: "PATCH", headers: { Prefer: "return=representation" }, body: JSON.stringify({ fulfillment_status: s, completed_at: s === "COMPLETED" ? new Date().toISOString() : null }) });
      if (!r.length) throw new HttpError(404, "not_found", "Order not found.");
      return json(orderView(r[0]));
    }
  }
  throw new HttpError(404, "not_found", "Not found.");
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const cors = corsHeaders(env, req);
    if (req.method === "OPTIONS") return new Response(null, { status: cors["Access-Control-Allow-Origin"] ? 204 : 403, headers: cors });
    let res: Response;
    try {
      limit("ip:" + (req.headers.get("CF-Connecting-IP") ?? "?"), 600);
      res = await route(req, env);
    } catch (e) {
      if (e instanceof HttpError) res = json({ error: e.code, message: e.message }, e.status);
      else { console.error("unhandled", e instanceof Error ? e.name : "error"); res = json({ error: "server_error", message: "Something went wrong." }, 500); }
    }
    const out = new Response(res.body, res);
    for (const [k, v] of Object.entries(cors)) out.headers.set(k, v);
    console.log(req.method, new URL(req.url).pathname, out.status);   // no headers, bodies or tokens in logs
    return out;
  },
  async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(handleCron(env, event.cron));
  },
} satisfies ExportedHandler<Env>;
