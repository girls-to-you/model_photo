// Free samples are static files. Paid photos come from Supabase (table photos, public columns only; original_path is never readable).
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, API_BASE } from "./config.js";
import { api } from "./api.js";
const pad = n => String(n).padStart(2, "0");
export const FREE_PHOTOS = Array.from({ length: 10 }, (_, i) => ({ id: `free-${pad(i + 1)}`, title: `Sample ${i + 1}`, description: "Free sample", category: "Free", price_cents: 0, tier: "free", image: `assets/photos/free/free-${pad(i + 1)}.jpg` }));
// Free samples can be replaced from admin.html. The Worker lists which slots have a replacement; the others keep the static file.
const exists = src => new Promise(r => { const i = new Image(); i.onload = () => r(true); i.onerror = () => r(false); i.src = src; });
const onlyExisting = list => Promise.all(list.map(p => p.image.startsWith("http") ? true : exists(p.image))).then(ok => list.filter((_, i) => ok[i]));
export async function loadFree() { return onlyExisting(await loadFreeAll()); }
/** All 10 slots (admin needs the empty ones too, to upload into them). */
export async function loadFreeAll() {
  try {
    const r = await fetch(`${API_BASE}/api/free`); if (!r.ok) throw 0;
    const o = (await r.json()).overrides || {};
    return (FREE_PHOTOS.map((p, i) => o[i + 1] ? { ...p, image: `${API_BASE}/api/free/${i + 1}?v=${encodeURIComponent(o[i + 1])}` } : p));
  } catch { return FREE_PHOTOS; }
}
export const usd = c => c === 0 ? "Free" : "$" + (c / 100).toFixed(2); // display only

let paid;
/** Returns the active paid photos, or null if the catalog could not be loaded. */
export function loadPaid() {
  paid ||= fetch(`${SUPABASE_URL}/rest/v1/photos?select=id,slug,title,description,category,tier,price_cents,preview_path&is_active=eq.true&order=created_at`, { headers: { apikey: SUPABASE_PUBLISHABLE_KEY } })
    .then(r => r.ok ? r.json() : Promise.reject(new Error("catalog")))
    .then(rows => rows.map(p => ({ ...p, image: p.preview_path || `assets/photos/${p.tier}/${p.slug}.jpg` })))   // preview = pre-blurred teaser
    .catch(() => null);
  return paid;
}
const LOCK = `<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>`;
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
export function cardHTML(p) {
  const free = p.price_cents === 0;
  return `<article class="card ${free ? "" : "locked"}"><div class="thumb"${free ? ` data-view="${esc(p.image)}" data-title="${esc(p.title)}"` : ""}><img src="${esc(p.image)}" alt="${esc(p.title)}" loading="lazy" draggable="false">${free ? "" : `<span class="lock">${LOCK}</span>`}</div>
  <div class="card-body"><span class="tag">${esc(p.category)}</span><h3>${esc(p.title)}</h3>
  <div class="card-foot"><strong>${usd(p.price_cents)}</strong>${free ? `<button class="btn" data-view="${esc(p.image)}" data-title="${esc(p.title)}">Подивись</button>` : `<button class="btn primary" data-unlock="${esc(p.id)}">Unlock</button>`}</div></div></article>`;
}
function modal(html) {
  const m = document.createElement("div"); m.className = "modal";
  m.innerHTML = `<div class="modal-box" role="dialog" aria-modal="true">${html}</div>`;
  m.addEventListener("click", e => { if (e.target === m || e.target.closest("[data-close]")) m.remove(); });
  document.body.append(m); return m;
}
const viewBox = (url, title) => `<img class="full" src="${esc(url)}" alt="${esc(title)}" draggable="false"><div class="row"><button class="btn" data-close>Close</button></div>`;
function bindViewer(m) { m.querySelector(".modal-box").addEventListener("contextmenu", e => { if (e.target.tagName === "IMG") e.preventDefault(); }); }
function view(url, title) { const m = modal(viewBox(url, title)); m.classList.add("viewer"); bindViewer(m); }
async function unlock(p) {
  const m = modal(`<h3>Unlock “${esc(p.title)}”</h3><p class="muted">${usd(p.price_cents)} will be taken from your balance.</p><p class="msg" data-m></p><div class="row"><button class="btn primary" data-go>Unlock for ${usd(p.price_cents)}</button><button class="btn" data-close>Cancel</button></div>`);
  const msg = m.querySelector("[data-m]");
  const show = url => { m.querySelector(".modal-box").innerHTML = viewBox(url, p.title); m.classList.add("viewer"); bindViewer(m); };
  const access = async () => show((await api(`/api/photos/access?photo_id=${encodeURIComponent(p.id)}`)).url);
  m.querySelector("[data-go]").addEventListener("click", async e => {
    e.target.disabled = true; msg.textContent = "Checking your balance…"; msg.className = "msg";
    try {
      const r = await api("/api/photos/purchase", { method: "POST", body: { photo_id: p.id } });
      if (r.url) show(r.url); else await access();        // paid, but link not issued in the same call: fetch it
    } catch (err) {
      if (err.code === "already_purchased") { try { return await access(); } catch (e2) { err = e2; } }
      if (err.code === "auth") { location.href = "login.html"; return; }
      msg.textContent = err.code === "insufficient_balance" ? "Not enough balance. Top up and try again." : err.message; msg.className = "msg err"; e.target.disabled = false;
    }
  });
}
export function mountGrid(el, photos, empty = "New photos are coming soon.") {
  if (photos === null) { el.innerHTML = `<p class="muted">Could not load photos. Please try again later.</p>`; return; }
  if (!photos.length) { el.innerHTML = `<p class="muted">${esc(empty)}</p>`; return; }
  el.innerHTML = photos.map(cardHTML).join("");
  el.onclick = e => {
    const v = e.target.closest("[data-view]"); if (v) return view(v.dataset.view, v.dataset.title);
    const b = e.target.closest("[data-unlock]"); if (b) unlock(photos.find(p => p.id === b.dataset.unlock));
  };
}
