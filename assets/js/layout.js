// Shared header and footer. Change the store name here only.
export const SITE = { name: "Aurelia" };
const links = [["","Home"],["gallery.html","Gallery"],["premium.html","Premium"],["custom-order.html","Custom shoot"],["faq.html","FAQ"]];
// Remove images that fail to load (replaces inline onerror handlers, which a strict CSP blocks).
document.addEventListener("error", (e) => { if (e.target && e.target.tagName === "IMG") e.target.remove(); }, true);
export function mountLayout(active, root = "") {
  document.querySelectorAll("img").forEach((i) => { if (i.complete && i.naturalWidth === 0) i.remove(); });   // already failed before this ran
  const nav = document.createElement("header"); nav.className = "nav";
  nav.innerHTML = `<div class="wrap"><a class="brand" href="${root || "./"}">${SITE.name}</a>
  <a class="btn navbal navbal-m" href="${root}wallet.html" hidden>Balance: …</a>
  <button class="burger" type="button" aria-label="Menu" aria-expanded="false" aria-controls="menu"><span></span><span></span><span></span></button>
  <div class="menu" id="menu"><ul>${links.map(([h,t])=>`<li><a href="${root || (h ? "" : "./")}${h}"${h===active?' aria-current="page"':''}>${t}</a></li>`).join("")}</ul>
  <div class="acct"><a class="btn" href="${root}login.html">Sign in</a><a class="btn primary" href="${root}register.html">Create account</a></div></div></div>`;
  document.body.prepend(nav);
  // Mobile menu: opens/closes with the burger, closes on Escape, outside tap or a link tap.
  const burger = nav.querySelector(".burger");
  const setMenu = (open) => { nav.classList.toggle("open", open); burger.setAttribute("aria-expanded", String(open)); };
  burger.addEventListener("click", () => setMenu(!nav.classList.contains("open")));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") setMenu(false); });
  document.addEventListener("click", (e) => { if (!nav.contains(e.target)) setMenu(false); });
  nav.querySelector(".menu").addEventListener("click", (e) => { if (e.target.closest("a")) setMenu(false); });
  const f = document.createElement("footer"); f.className = "foot";
  f.innerHTML = `<div class="wrap"><span>© ${new Date().getFullYear()} ${SITE.name}. All characters and images are AI-generated. The model is fictional.</span>
  <nav><a href="${root}legal/privacy.html">Privacy</a><a href="${root}legal/terms.html">Terms</a><a href="${root}legal/refunds.html">Refunds</a></nav></div>`;
  document.body.append(f);
  // Show who is signed in (read from the Supabase session; nothing is trusted from it for money).
  import("./auth.js").then(async a => {
    const u = await a.getUser(); if (!u) return;
    const acct = nav.querySelector(".acct");
    acct.innerHTML = `<span class="muted who"></span><a class="btn navbal" href="${root}wallet.html">Balance: …</a><a class="btn" href="${root}wallet.html">Wallet</a><button class="btn" id="signout" type="button">Sign out</button>`;
    acct.querySelector(".who").textContent = (u.user_metadata && u.user_metadata.username) || u.email;
    const chips = nav.querySelectorAll(".navbal"); nav.querySelector(".navbal-m").hidden = false;
    const setBal = (t) => chips.forEach((c) => { c.textContent = t; });
    import("./api.js").then(async ({ api }) => { try { setBal("Balance: $" + ((await api("/api/wallet/balance")).balance_cents / 100).toFixed(2)); } catch { setBal("Balance: —"); } }).catch(() => {});
    // Admin link: shown only if the Worker confirms this account is an admin (the Worker re-checks on every admin call).
    import("./api.js").then(async ({ api }) => { try { await api("/api/admin/me"); const l = document.createElement("a"); l.className = "btn"; l.href = root + "admin.html"; l.textContent = "Admin"; acct.prepend(l); } catch {} }).catch(() => {});
    nav.querySelector("#signout").onclick = async () => { await a.signOut(); location.href = root || "./"; };
  }).catch(() => {});
}
