import { mountLayout } from "../layout.js";
import { api } from "../api.js";
import { SUPPORT_CONTACT } from "../config.js";
import { usd, balanceText, parseAmountToCents, depositState, historyLabel, TX_LABELS, safeRun, lockOnce, copyFeedback } from "../wallet-logic.js";
mountLayout("wallet.html", "");
// All data is written with textContent / DOM nodes: nothing from the network is ever parsed as HTML.
const $ = (id) => document.getElementById(id);
const h = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const say = (el, text, cls = "") => { el.textContent = text; el.className = "msg " + cls; };
let timer, poll, current = null;

const fail = (e) => { if (e.code === "auth") { location.href = "login.html"; return true; } say($("msg"), e.message, "err"); return false; };
function fill(table, rows) { table.replaceChildren(...rows); }
const row = (...cells) => { const tr = h("tr", "tr"); cells.forEach((c) => tr.append(c instanceof Node ? c : h("td", "", c))); return tr; };

async function loadWallet() {
  try {
    $("bal").textContent = balanceText((await api("/api/wallet/balance")).balance_cents);
    say($("balmsg"), "");
    const t = (await api("/api/wallet/transactions?limit=30")).transactions;
    fill($("tx"), t.length ? t.map((x) => row(new Date(x.created_at).toLocaleString(), TX_LABELS[x.transaction_type] ?? "Other", usd(x.amount_cents), usd(x.balance_after_cents))) : [row("No transactions yet.")]);
  } catch (e) { $("bal").textContent = "Unavailable"; if (!fail(e)) say($("balmsg"), "Could not load your balance: " + e.message + " Reload the page to retry.", "err"); }
}
async function loadHistory() {
  try {
    const o = (await api("/api/deposits/history")).orders;   // server returns only the signed-in user's invoices
    fill($("hist"), o.length ? o.map((x) => {
      const l = historyLabel(x);
      const status = h("td", l.cls, l.label);
      const act = h("td"); if (l.open) { const b = h("button", "btn", "Open"); b.onclick = () => { history.replaceState(null, "", "?order=" + encodeURIComponent(x.id)); showInvoice(x); }; act.append(b); }
      return row(new Date(x.created_at).toLocaleString(), usd(x.amount_cents), x.expected_usdt_amount, status, act);
    }) : [row("No invoices yet.")]);
  } catch (e) { fail(e); }
}
const refresh = () => Promise.all([loadWallet(), loadHistory()]);

function showInvoice(o) {
  clearInterval(timer); clearInterval(poll); current = o.id;
  $("invoice").hidden = false;
  $("amt").textContent = o.expected_usdt_amount; $("addr").textContent = o.wallet_address; $("oid").textContent = o.id;
  // W1: a QR failure only hides the QR; status polling below always starts.
  const qrOk = safeRun(() => {
    const q = qrcode(0, "M"); q.addData(o.wallet_address); q.make();
    $("qr").replaceChildren(new DOMParser().parseFromString(q.createSvgTag(5, 0), "image/svg+xml").documentElement);
  });
  $("qr").hidden = !qrOk; $("qrnote").hidden = qrOk;
  const end = Date.parse(o.expires_at);
  let expired = Date.now() >= end, status = o.status;
  const render = () => { const s = depositState(status, expired, SUPPORT_CONTACT); say($("state"), s.text, s.cls); return s; };
  const tick = () => {
    const s = Math.max(0, Math.floor((end - Date.now()) / 1000));
    $("left").textContent = Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
    if (!s && !expired) { expired = true; clearInterval(timer); render(); }   // W2: the poll below keeps this message, it never reverts to "Waiting"
  };
  tick(); timer = setInterval(tick, 1000);
  const check = async () => {
    try {
      const s = await api("/api/deposits/status?id=" + encodeURIComponent(o.id));   // W7
      if (current !== o.id) return;
      status = s.status; const st = render();
      if (status === "paid") refresh();
      if (st.final) { clearInterval(poll); clearInterval(timer); }
    } catch (e) { if (current === o.id) say($("state"), e.message, "err"); }
  };
  render(); check(); poll = setInterval(check, 10000);
}

const inputs = () => [...document.querySelectorAll("#amounts button"), $("go"), $("custom")];
const create = lockOnce(async (cents) => {           // W5: no second request while one is running
  inputs().forEach((b) => { b.disabled = true; });
  say($("msg"), "Creating invoice…");
  try {
    const o = await api("/api/deposits/create", { method: "POST", body: { amount_cents: cents } });
    say($("msg"), ""); history.replaceState(null, "", "?order=" + encodeURIComponent(o.id)); showInvoice(o); loadHistory();
  } catch (e) { fail(e); }
  finally { inputs().forEach((b) => { b.disabled = false; }); }
});
$("amounts").replaceChildren(...[500, 1000, 2000, 5000].map((c) => { const b = h("button", "btn", usd(c)); b.dataset.c = c; return b; }));
$("amounts").onclick = (e) => { const b = e.target.closest("[data-c]"); if (b) create(Number(b.dataset.c)); };
$("go").onclick = () => { const c = parseAmountToCents($("custom").value); if (c === null) return say($("msg"), "Enter an amount like 25 or 12.50.", "err"); create(c); };
document.addEventListener("click", (e) => {          // W8
  const b = e.target.closest("[data-copy]"); if (!b) return;
  const src = $(b.dataset.copy);
  copyFeedback(b, () => navigator.clipboard.writeText(src.textContent)).then((ok) => { if (!ok) getSelection().selectAllChildren(src); });
});
if (SUPPORT_CONTACT) $("support").textContent = "Payment problem? Contact support: " + SUPPORT_CONTACT;
refresh();
const orderId = new URLSearchParams(location.search).get("order");
if (orderId) api("/api/deposits/status?id=" + encodeURIComponent(orderId)).then(showInvoice).catch(fail);
