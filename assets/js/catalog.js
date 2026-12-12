// TEMPORARY layout data. Replaced by a Supabase query (photos table) at Stage 2.
// Prices in cents: free 0, standard 50, premium 250.
import { api, ApiError } from "./api.js";
const pad = n => String(n).padStart(2, "0");
const make = (tier, prefix, titles, category, desc, price) =>
  titles.map((title, i) => ({ id: `${prefix}${pad(i + 1)}`, title, description: desc, category, price_cents: price, tier, image: `assets/photos/${tier}/${prefix}${pad(i + 1)}.jpg` }));
export const DEMO_PHOTOS = [
  ...make("free", "free-", Array.from({ length: 10 }, (_, i) => `Sample ${i + 1}`), "Free", "Free sample", 0),
  ...make("regular", "reg-", ["Morning coffee","City at dusk","Summer dress","By the window","Autumn park","Library","Waterfront","Rainy day"], "Everyday", "Standard photo from the series", 50),
  ...make("premium", "prem-", ["Evening look","Golden hour","Studio, silk","Winter collection","Runway","Night boulevard"], "Premium series", "High resolution, no watermark", 250),
];
export const usd = c => c === 0 ? "Free" : "$" + (c / 100).toFixed(2); // display only
const LOCK = `<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>`;
// For paid items the file in the repo MUST be a pre-blurred low-res version (see tools/make_blurred.py).
// The original lives only in private storage; CSS blur alone would not protect it.
export function cardHTML(p) {
  const free = p.price_cents === 0;
  return `<article class="card ${free ? "" : "locked"}" data-id="${p.id}"><div class="thumb"><img src="${p.image}" alt="${p.title}" loading="lazy" onerror="this.remove()">${free ? "" : `<span class="lock">${LOCK}</span>`}</div>
  <div class="card-body"><span class="tag">${p.category}</span><h3>${p.title}</h3>
  <div class="card-foot"><strong>${usd(p.price_cents)}</strong>${free ? `<a class="btn" href="${p.image}" download>Download</a>` : `<button class="btn primary" data-unlock="${p.id}">Unlock</button>`}</div></div></article>`;
}
function modal(html) {
  const m = document.createElement("div"); m.className = "modal";
  m.innerHTML = `<div class="modal-box" role="dialog" aria-modal="true">${html}</div>`;
  m.addEventListener("click", e => { if (e.target === m || e.target.closest("[data-close]")) m.remove(); });
  document.body.append(m); return m;
}
async function unlock(p) {
  const m = modal(`<h3>Unlock “${p.title}”</h3><p class="muted">${usd(p.price_cents)} will be taken from your balance.</p><p class="msg" data-m></p><div class="row"><button class="btn primary" data-go>Unlock for ${usd(p.price_cents)}</button><button class="btn" data-close>Cancel</button></div>`);
  const msg = m.querySelector("[data-m]");
  const show = url => { m.querySelector(".modal-box").innerHTML = `<img class="full" src="${url}" alt="${p.title}"><div class="row"><a class="btn" href="${url}" download>Download</a><button class="btn" data-close>Close</button></div>`; };
  m.querySelector("[data-go]").addEventListener("click", async e => {
    e.target.disabled = true; msg.textContent = "Checking your balance…"; msg.className = "msg";
    try { show((await api("/api/photos/purchase", { method: "POST", body: { photo_id: p.id } })).url); }
    catch (err) {
      if (err.code === "already_purchased") { try { return show((await api(`/api/photos/access?photo_id=${encodeURIComponent(p.id)}`)).url); } catch (e2) { err = e2; } }
      if (err.code === "auth") { location.href = "login.html"; return; }
      msg.textContent = err.code === "insufficient_balance" ? "Not enough balance. Top up and try again." : err.message; msg.className = "msg err"; e.target.disabled = false;
    }
  });
}
export function mountGrid(el, photos) {
  el.innerHTML = photos.map(cardHTML).join("");
  el.addEventListener("click", e => { const b = e.target.closest("[data-unlock]"); if (b) unlock(photos.find(p => p.id === b.dataset.unlock)); });
}
