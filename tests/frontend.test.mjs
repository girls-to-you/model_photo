// Run: node tests/frontend.test.mjs   (Node 18+). Static checks + unit tests; there is no browser here, so see README for manual checks.
import fs from "node:fs"; import path from "node:path"; import { fileURLToPath } from "node:url";
import { usd, parseAmountToCents, depositState, historyLabel, safeRun, lockOnce, copyFeedback } from "../assets/js/wallet-logic.js";
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const walk = (d, ext, out = []) => { for (const f of fs.readdirSync(path.join(root, d), { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { if (!["node_modules", ".git", "vendor", "nile-build"].includes(f.name)) walk(p, ext, out); } else if (ext.some((e) => f.name.endsWith(e))) out.push(p); } return out; };
let fails = 0; const t = (n, c) => { if (!c) fails++; process.stdout.write((c ? "ok   " : "FAIL ") + n + "\n"); };
const pages = walk(".", [".html"]).filter((f) => !f.endsWith("404.html")), js = walk("assets/js", [".js"]);

// ---- CSP / external code ----
const csp = (h) => (h.match(/Content-Security-Policy" content="([^"]+)"/) || [])[1] || "";
const dir = (c, name) => ((c.split(";").map((x) => x.trim()).find((x) => x.startsWith(name + " ")) || "").split(/\s+/).slice(1));
t("every page has a CSP", pages.every((f) => csp(read(f))));
t("every page has the viewport meta (mobile)", pages.every((f) => read(f).includes('name="viewport"')));
t("no inline <script> blocks", pages.every((f) => !/<script(?![^>]*\ssrc=)[^>]*>/.test(read(f))));
t("no inline event handlers (onclick, onerror...)", pages.every((f) => !/<[^>]+\son[a-z]+\s*=/i.test(read(f))) && js.every((f) => !/\son(error|click|load)\s*=\s*\\?"/.test(read(f))));
t("no javascript: URLs", pages.concat(js).every((f) => !/javascript:/i.test(read(f))));
t("no eval / new Function in our JS", js.every((f) => !/\beval\s*\(|new Function\s*\(/.test(read(f))));
t("script-src is 'self' only (no CDN, no unsafe-inline)", pages.every((f) => dir(csp(read(f)), "script-src").join(" ") === "'self'"));
const cfg = read("assets/js/config.js"), origin = (u) => new URL(u).origin;
const SB = origin(cfg.match(/SUPABASE_URL = "([^"]+)"/)[1]), API = origin(cfg.match(/API_BASE = "([^"]+)"/)[1]);
t("CSP connect-src matches Supabase and Worker in config.js", pages.every((f) => { const c = dir(csp(read(f)), "connect-src"); return c.includes(SB) && c.includes(API); }));
t("CSP img-src allows the Worker (signed photo links)", pages.every((f) => dir(csp(read(f)), "img-src").includes(API)));
const allowed = (h) => new Set(["script-src", "style-src", "font-src", "img-src", "connect-src"].flatMap((d) => dir(csp(h), d)));
t("every <script src>/<link href> origin is allowed by the CSP", pages.every((f) => { const h = read(f), ok = allowed(h); return [...h.matchAll(/<(?:script|link)[^>]+(?:src|href)="(https?:\/\/[^"]+)"/g)].every((m) => ok.has(origin(m[1]))); }));
t("our JS only names origins the CSP allows", js.every((f) => { const ok = allowed(read("index.html")); return [...read(f).matchAll(/["'`](https?:\/\/[^"'`\s]+)/g)].every((m) => /^https:\/\/(www\.)?(w3\.org|developer\.mozilla)/.test(m[1]) || ok.has(origin(m[1])) || f.endsWith("config.js") && false); }));
t("supabase-js and QR library are served from this site", fs.existsSync(path.join(root, "assets/js/vendor/supabase.js")) && fs.existsSync(path.join(root, "assets/js/vendor/qrcode.js")) && !js.some((f) => /cdn\.jsdelivr|unpkg|cdnjs/.test(read(f))));

// ---- wallet.js fixes ----
const w = read("assets/js/pages/wallet.js");
t("W6 wallet.js never uses innerHTML/outerHTML/insertAdjacentHTML", !/innerHTML|outerHTML|insertAdjacentHTML/.test(w));
t("W7 every order id placed in a URL is encodeURIComponent-ed", (w.match(/(\?order=|status\?id=)" \+ encodeURIComponent\(/g) || []).length >= 4 && !/(\?order=|status\?id=)" \+ (?!encodeURIComponent)/.test(w));
t("W1 QR runs inside safeRun", /safeRun\(\(\) => \{[\s\S]*qrcode\(/.test(w));
t("W5 create is wrapped in lockOnce and disables inputs", /const create = lockOnce\(/.test(w) && /disabled = true/.test(w) && /disabled = false/.test(w));
t("W4 TRC20-only warning is on the page", /Only USDT on the TRON network \(TRC20\)/.test(read("wallet.html")) && /Ethereum\/ERC20/.test(read("wallet.html")));
t("W9 invoice history table is on the page and loaded from the API", /id="hist"/.test(read("wallet.html")) && /deposits\/history/.test(w));
// ---- the browser cannot move money ----
t("frontend never calls money tables or sends balances", js.every((f) => !/\/rest\/v1\/(wallets|transactions|purchases|deposit_orders|custom_orders|profiles|payment_events)/.test(read(f))) && js.every((f) => !/body:\s*\{[^}]*(balance|status|user_id)/.test(read(f))));
t("the only direct database read is the public photo catalog", js.flatMap((f) => [...read(f).matchAll(/\/rest\/v1\/(\w+)/g)].map((m) => m[1])).every((x) => x === "photos"));
// ---- responsive (static) ----
const css = read("assets/css/main.css");
t("responsive CSS: breakpoints and scrollable tables", /@media\(max-width:\d+px\)/.test(css) && /\.scroll\{overflow-x:auto\}/.test(css) && /class="scroll"/.test(read("wallet.html")));

// ---- logic units ----
t("usd integer formatting", usd(5) === "$0.05" && usd(250) === "$2.50" && usd(-10000) === "-$100.00" && usd(123456) === "$1234.56");
t("amount parsing accepts 25, 12.5, 12.50", parseAmountToCents("25") === 2500 && parseAmountToCents("12.5") === 1250 && parseAmountToCents(" 12.50 ") === 1250);
t("amount parsing rejects 1e3, .5, 1,5, -1, 0.999, empty", ["1e3", ".5", "1,5", "-1", "0.999", "", "abc", "5 6"].every((x) => parseAmountToCents(x) === null));
const pe = depositState("pending", true, "@help");
t("W2 pending after the timer never says Waiting", !/Waiting/.test(pe.text) && pe.final === false);
t("W2 pending before the timer says Waiting", /Waiting/.test(depositState("pending", false).text));
t("W3 expired / underpaid / time-up messages tell the user to contact support with TXID", ["expired", "underpaid"].every((s) => /support/i.test(depositState(s, true).text) && /TXID/.test(depositState(s, true).text)) && /TXID/.test(pe.text) && /@help/.test(pe.text));
t("paid is final and green", depositState("paid", false).final && depositState("paid", false).cls === "ok");
t("history labels", historyLabel({ status: "paid" }).label === "Paid" && historyLabel({ status: "expired" }).label === "Expired" && historyLabel({ status: "pending", expires_at: new Date(Date.now() + 60000).toISOString() }).open === true && /still checking/.test(historyLabel({ status: "pending", expires_at: new Date(Date.now() - 60000).toISOString() }).label));
t("W1 safeRun swallows a failing QR builder", safeRun(() => { throw new Error("qr"); }) === false && safeRun(() => {}) === true);
let n = 0; const slow = lockOnce(async () => { n++; await new Promise((r) => setTimeout(r, 20)); });
await Promise.all([slow(), slow(), slow()]); await slow();
t("W5 lockOnce: 3 simultaneous clicks run once, a later click runs again", n === 2);
const btn = { dataset: {}, textContent: "Copy address" }; let later; 
let ok = await copyFeedback(btn, async () => { throw new Error("denied"); }, (f) => { later = f; });
t("W8 copy failure is reported", ok === false && btn.textContent === "Copy failed"); later();
t("W8 label restored after failure", btn.textContent === "Copy address");
ok = await copyFeedback(btn, async () => {}, (f) => { later = f; }); t("W8 success shows Copied", ok && btn.textContent === "Copied"); later();
t("W8 label restored after success", btn.textContent === "Copy address");
process.stdout.write(fails ? `\n${fails} FAILED\n` : "\nall passed\n"); process.exit(fails ? 1 : 0);
