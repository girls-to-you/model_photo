// Admin page. The Worker checks is_admin on every call; hiding this page from others is only cosmetic.
// Everything from the network is written with textContent / DOM nodes, never as HTML.
import { mountLayout } from "../layout.js";
import { api } from "../api.js";
import { getToken } from "../auth.js";
import { API_BASE } from "../config.js";
import { loadFreeAll as loadFree } from "../catalog.js";
mountLayout("admin.html", "");
const $ = (id) => document.getElementById(id);
const h = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const say = (t, cls = "") => { $("msg").textContent = t; $("msg").className = "msg " + cls; scrollTo({ top: 0, behavior: "smooth" }); };
const usd = (c) => "$" + (c / 100).toFixed(2);
const cents = (t) => { const v = String(t).trim(); return /^\d{1,6}(\.\d{1,2})?$/.test(v) ? Math.round(Number(v) * 100) : null; };
const imgFile = (id, onpick) => { const f = h("input"); f.type = "file"; f.accept = "image/jpeg,image/png,image/webp"; if (onpick) f.onchange = onpick; return f; };

// One call helper: JSON in, JSON out; or a raw file as the body.
async function call(method, path, { json, file } = {}) {
  const token = await getToken(); if (!token) { location.href = "login.html"; throw new Error("Please sign in."); }
  const headers = { Authorization: "Bearer " + token };
  if (json) headers["Content-Type"] = "application/json"; if (file) headers["Content-Type"] = file.type;
  const r = await fetch(API_BASE + path, { method, headers, body: json ? JSON.stringify(json) : file });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.message || "Request failed.");
  return d;
}
const run = (btn, label, fn) => async () => { btn.disabled = true; say(label + "…"); try { await fn(); } catch (e) { say(e.message, "err"); } btn.disabled = false; };

// A heavily blurred, small teaser made in the browser: tiny copy scaled up, so no detail survives.
async function makeTeaser(file) {
  const bmp = await createImageBitmap(file), w = 480, hgt = Math.round(w * bmp.height / bmp.width);
  const tiny = document.createElement("canvas"); tiny.width = 24; tiny.height = Math.max(1, Math.round(24 * bmp.height / bmp.width));
  tiny.getContext("2d").drawImage(bmp, 0, 0, tiny.width, tiny.height);
  const c = document.createElement("canvas"); c.width = w; c.height = hgt; const x = c.getContext("2d");
  x.imageSmoothingEnabled = true; x.imageSmoothingQuality = "high"; x.drawImage(tiny, 0, 0, w, hgt);
  return await new Promise((res, rej) => c.toBlob((b) => b ? res(new File([b], "teaser.jpg", { type: "image/jpeg" })) : rej(new Error("Could not make the teaser.")), "image/jpeg", 0.7));
}
const slugOf = (t) => (t.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "photo") + "-" + Math.random().toString(36).slice(2, 6);

// ---- free samples
async function renderFree() {
  const photos = await loadFree();
  $("slots").replaceChildren(...photos.map((p, i) => {
    const n = i + 1, card = h("article", "card"), thumb = h("div", "thumb"), img = h("img"); img.src = p.image; img.alt = p.title; thumb.append(img);
    const body = h("div", "card-body"); body.append(h("h3", "", p.title));
    const file = imgFile(), up = h("button", "btn primary", "Replace"), rs = h("button", "btn", "Reset");
    up.onclick = () => { const f = file.files[0]; if (!f) return say("Choose a file for " + p.title + " first.", "err"); run(up, "Uploading", async () => { await call("PUT", "/api/admin/free/" + n, { file: f }); say(p.title + " replaced.", "ok"); await renderFree(); })(); };
    rs.onclick = run(rs, "Resetting", async () => { await call("DELETE", "/api/admin/free/" + n); say(p.title + " reset to the original.", "ok"); await renderFree(); });
    const row = h("div", "row"); row.append(up, rs); body.append(file, row); card.append(thumb, body); return card;
  }));
}

// ---- paid photos
async function renderPhotos() {
  const list = (await call("GET", "/api/admin/photos")).photos;
  $("photos").replaceChildren(...(list.length ? list.map((p) => {
    const box = h("div", "form wide"); box.style.marginBottom = "1rem";
    box.append(h("strong", "", p.title), h("p", "muted small", `${p.tier} · ${usd(p.price_cents)} · ${p.is_active ? "visible" : "hidden"} · original: ${p.has_original ? "yes" : "MISSING"} · teaser: ${p.preview_path ? "yes" : "MISSING"}`));
    const price = h("input"); price.value = (p.price_cents / 100).toFixed(2); price.size = 6; price.setAttribute("aria-label", "Price in dollars");
    const save = h("button", "btn", "Save price"), vis = h("button", "btn", p.is_active ? "Hide" : "Show");
    save.onclick = run(save, "Saving", async () => { const c = cents(price.value); if (!c || c <= 0) throw new Error("Enter a price like 0.50."); await call("PATCH", "/api/admin/photos/" + p.id, { json: { price_cents: c } }); say("Price saved.", "ok"); await renderPhotos(); });
    vis.onclick = run(vis, "Saving", async () => { await call("PATCH", "/api/admin/photos/" + p.id, { json: { is_active: !p.is_active } }); say(p.is_active ? "Hidden." : "Visible.", "ok"); await renderPhotos(); });
    const f = imgFile(), upO = h("button", "btn", "Replace original"), upT = h("button", "btn", "Make new teaser from this file");
    upO.onclick = () => { if (!f.files[0]) return say("Choose a file first.", "err"); run(upO, "Uploading", async () => { await call("PUT", `/api/admin/photos/${p.id}/original`, { file: f.files[0] }); say("Original replaced.", "ok"); await renderPhotos(); })(); };
    upT.onclick = () => { if (!f.files[0]) return say("Choose a file first.", "err"); run(upT, "Uploading", async () => { await call("PUT", `/api/admin/photos/${p.id}/preview`, { file: await makeTeaser(f.files[0]) }); say("Teaser updated.", "ok"); await renderPhotos(); })(); };
    const r1 = h("div", "row"); r1.append(price, save, vis); const r2 = h("div", "row"); r2.append(f, upO, upT); box.append(r1, r2); return box;
  }) : [h("p", "muted", "No paid photos yet.")]));
}
$("newphoto").onsubmit = async (e) => {
  e.preventDefault(); const fd = new FormData(e.target), file = fd.get("file"), price = cents(fd.get("price")), btn = e.target.querySelector("button");
  if (!price || price <= 0) return say("Enter a price like 0.50.", "err");
  btn.disabled = true; say("Creating the photo…");
  try {
    const title = String(fd.get("title")).trim();
    const row = await call("POST", "/api/admin/photos", { json: { slug: slugOf(title), title, category: String(fd.get("category")).trim(), tier: fd.get("tier"), price_cents: price, is_active: false } });   // hidden until both files are in
    say("Uploading the original…"); await call("PUT", `/api/admin/photos/${row.id}/original`, { file });
    say("Making the teaser…"); await call("PUT", `/api/admin/photos/${row.id}/preview`, { file: await makeTeaser(file) });
    await call("PATCH", "/api/admin/photos/" + row.id, { json: { is_active: true } });
    e.target.reset(); say("Photo added and visible in the gallery.", "ok"); await renderPhotos();
  } catch (err) { say(err.message + " The photo may exist as hidden: finish or fix it in the list below.", "err"); await renderPhotos().catch(() => {}); }
  btn.disabled = false;
};

// ---- custom shoot orders
const STATUS = { AWAITING_BRIEF: "waiting for the brief", IN_PROGRESS: "in progress", COMPLETED: "completed", DECLINED: "declined and refunded" };
async function renderOrders() {
  const list = (await call("GET", "/api/admin/custom-orders")).orders;
  $("orders").replaceChildren(...(list.length ? list.map((o) => {
    const box = h("div", "form wide"); box.style.marginBottom = "1rem";
    box.append(h("strong", "", `${o.username || "user"} · ${usd(o.amount_cents)} · ${STATUS[o.fulfillment_status] || o.fulfillment_status}`), h("p", "muted small", `Ordered ${new Date(o.created_at).toLocaleString()} · ${o.files} finished file(s) · order ${o.id}`));
    if (o.brief_submitted_at) for (const [k, v] of [["Outfit", o.outfit], ["Location", o.location], ["Pose", o.pose], ["Extra", o.additional_requirements]]) if (v) { const p = h("p"); p.append(h("strong", "", k + ": "), document.createTextNode(v)); box.append(p); }
    else box.append(h("p", "muted small", "The customer has not sent the brief yet."));
    if (o.payment_status === "PAID" && o.fulfillment_status !== "DECLINED") {
      const f = h("input"); f.type = "file"; f.multiple = true; f.accept = "image/jpeg,image/png,image/webp,video/mp4";
      const up = h("button", "btn", "Upload finished files"), done = h("button", "btn primary", "Mark completed"), no = h("button", "btn", "Decline and refund");
      up.onclick = () => { if (!f.files.length) return say("Choose the finished files first.", "err"); run(up, "Uploading", async () => { for (const file of f.files) await call("POST", `/api/admin/custom-orders/${o.id}/upload?filename=${encodeURIComponent(file.name)}`, { file }); say("Files uploaded.", "ok"); await renderOrders(); })(); };
      done.onclick = run(done, "Saving", async () => { await call("PATCH", `/api/admin/custom-orders/${o.id}/status`, { json: { fulfillment_status: "COMPLETED" } }); say("Order completed.", "ok"); await renderOrders(); });
      no.onclick = run(no, "Refunding", async () => { if (!no.dataset.sure) { no.dataset.sure = "1"; no.textContent = "Click again to confirm the refund"; no.disabled = false; throw new Error("Press the button again to confirm the refund."); } await call("PATCH", `/api/admin/custom-orders/${o.id}/status`, { json: { fulfillment_status: "DECLINED" } }); say("Declined, the customer was refunded.", "ok"); await renderOrders(); });
      const row = h("div", "row"); row.append(f, up); const row2 = h("div", "row"); row2.append(done, no); box.append(row, row2);
    }
    return box;
  }) : [h("p", "muted", "No custom orders yet.")]));
}

(async () => {
  try { await api("/api/admin/me"); }
  catch (e) { if (e.code === "auth") { location.href = "login.html"; return; } say(e.code === "forbidden" ? "This account is not an admin." : e.message, "err"); return; }
  $("panel").hidden = false;
  await Promise.allSettled([renderOrders().catch((e) => say(e.message, "err")), renderPhotos().catch((e) => say(e.message, "err")), renderFree()]);
})();
