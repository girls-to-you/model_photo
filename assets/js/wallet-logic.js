// Pure helpers for the wallet page. DOM-free so they can be unit-tested (tests/frontend.test.mjs).
/** Cents -> "$12.34" using integer math only. Display helper: never used to compute amounts. */
export const usd = (c) => { const n = Math.abs(c); return `${c < 0 ? "-" : ""}$${Math.floor(n / 100)}.${String(n % 100).padStart(2, "0")}`; };
/** Balance label: 0 is "$0.00". A missing/invalid value is "Unavailable" (never shown as 0, never a dash). */
export const balanceText = (v) => (v !== null && v !== "" && Number.isFinite(Number(v)) ? usd(Number(v)) : "Unavailable");
/** "12.5" -> 1250. Whole dollars or up to 2 decimals; anything else (1e3, .5, 1,5, -1) is rejected. */
export function parseAmountToCents(text) {
  const v = String(text).trim();
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(v)) return null;
  const [d, c = ""] = v.split(".");
  return Number(d) * 100 + Number(c.padEnd(2, "0"));
}
export const TX_LABELS = { deposit: "Deposit", photo_purchase: "Photo purchase", custom_order: "Custom shoot", refund: "Refund", admin_adjustment: "Adjustment" };

/** Message for the invoice screen. `expired` = the local countdown reached zero; `status` = what the server says. */
export function depositState(status, expired, support = "") {
  const sup = support ? ` Support: ${support}` : "";
  if (status === "paid") return { text: "Payment confirmed. Your balance has been credited.", cls: "ok", final: true };
  if (status === "expired") return { text: `This invoice has expired. If you sent a payment that was not credited (a different amount, or sent after the deadline), contact support and include your TXID and the order ID.${sup}`, cls: "err", final: true };
  if (status === "underpaid") return { text: `The amount received was lower than the invoice, so it was not credited. Contact support with your TXID and the order ID.${sup}`, cls: "err", final: true };
  if (expired) return { text: `Time is up, but we keep checking for a few more minutes in case your payment is still confirming. A payment of a different amount, or sent after the deadline, is not credited automatically: contact support with your TXID and the order ID.${sup}`, cls: "err", final: false };
  return { text: "Waiting for payment and network confirmation…", cls: "", final: false };
}
/** Row label for the invoice history table. */
export function historyLabel(o, now = Date.now()) {
  if (o.status === "paid") return { label: "Paid", cls: "ok", open: false };
  if (o.status === "underpaid") return { label: "Underpaid, contact support", cls: "err", open: false };
  if (o.status === "expired") return { label: "Expired", cls: "muted", open: false };
  return Date.parse(o.expires_at) > now ? { label: "Awaiting payment", cls: "", open: true } : { label: "Expired, still checking", cls: "muted", open: true };
}
/** Runs fn; returns false instead of throwing (a broken QR library must not stop payment polling). */
export const safeRun = (fn) => { try { fn(); return true; } catch { return false; } };
/** Ignores calls made while the previous one is still running (double-click protection). */
export const lockOnce = (fn) => { let busy = false; return async (...a) => { if (busy) return undefined; busy = true; try { return await fn(...a); } finally { busy = false; } }; };
/** Copy with visible feedback; the original label is always restored. */
export async function copyFeedback(btn, write, schedule = setTimeout, ms = 2000) {
  const original = (btn.dataset.label ??= btn.textContent);
  let ok = true;
  try { await write(); btn.textContent = "Copied"; } catch { ok = false; btn.textContent = "Copy failed"; }
  schedule(() => { btn.textContent = original; }, ms);
  return ok;
}
