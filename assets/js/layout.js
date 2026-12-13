// Shared header and footer. Change the store name here only.
export const SITE = { name: "Aurelia" };
const links = [["","Home"],["gallery.html","Gallery"],["premium.html","Premium"],["custom-order.html","Custom shoot"],["faq.html","FAQ"]];
// Remove images that fail to load (replaces inline onerror handlers, which a strict CSP blocks).
document.addEventListener("error", (e) => { if (e.target && e.target.tagName === "IMG") e.target.remove(); }, true);
export function mountLayout(active, root = "") {
  document.querySelectorAll("img").forEach((i) => { if (i.complete && i.naturalWidth === 0) i.remove(); });   // already failed before this ran
  const nav = document.createElement("header"); nav.className = "nav";
  nav.innerHTML = `<div class="wrap"><a class="brand" href="${root || "./"}">${SITE.name}</a>
  <ul>${links.map(([h,t])=>`<li><a href="${root || (h ? "" : "./")}${h}"${h===active?' aria-current="page"':''}>${t}</a></li>`).join("")}</ul>
  <a class="btn" href="${root}login.html">Sign in</a></div>`;
  document.body.prepend(nav);
  const f = document.createElement("footer"); f.className = "foot";
  f.innerHTML = `<div class="wrap"><span>© ${new Date().getFullYear()} ${SITE.name}. All characters and images are AI-generated. The model is fictional.</span>
  <nav><a href="${root}legal/privacy.html">Privacy</a><a href="${root}legal/terms.html">Terms</a><a href="${root}legal/refunds.html">Refunds</a></nav></div>`;
  document.body.append(f);
  // Show who is signed in (read from the Supabase session; nothing is trusted from it for money).
  import("./auth.js").then(async a => {
    const u = await a.getUser(); if (!u) return;
    const box = nav.querySelector(".wrap > a.btn");
    box.outerHTML = `<a class="btn" href="${root}wallet.html">Wallet</a> <span class="muted">${(u.user_metadata && u.user_metadata.username) || u.email}</span> <button class="btn" id="signout">Sign out</button>`;
    nav.querySelector("#signout").onclick = async () => { await a.signOut(); location.href = root || "./"; };
  }).catch(() => {});
}
