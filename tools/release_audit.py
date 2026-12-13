#!/usr/bin/env python3
"""Release audit. Usage: python3 tools/release_audit.py [--zip model_photo.zip]. Read-only; exit code 1 if any FAIL."""
import argparse, fnmatch, re, sys, zipfile
from pathlib import Path
from urllib.parse import urlparse
root = Path(__file__).resolve().parent.parent
res = []
def chk(status, name, detail=""): res.append((status, name, detail)); print(f"{status:5} {name}" + (f"  [{detail}]" if detail else ""))
read = lambda p: (root / p).read_text(encoding="utf-8")
origin = lambda u: "{0.scheme}://{0.netloc}".format(urlparse(u))
SKIP = {"node_modules", ".git", "vendor", "nile-build"}
files = lambda pat: [p for p in root.rglob(pat) if not (set(p.relative_to(root).parts) & SKIP)]
html = [p for p in files("*.html") if p.name != "404.html"]; js = files("*.js")

# 1/3. API contract: every endpoint the frontend calls exists in the Worker with the same method
idx = read("worker/src/index.ts"); routes = set()
for p, m in re.findall(r'path === "(/api/[^"]+)" && m === "(\w+)"', idx): routes.add((m, p))
routes.add(("GET", "/api/health"))
for rx, m in re.findall(r'\(g = /\^(.*?)\$/\.exec\(path\)\) && m === "(\w+)"', idx): routes.add((m, rx.replace("\\/", "/").replace("([^/]+)", ":id")))
used = set()
for f in js:
    for q, path, opts in re.findall(r'api\(\s*([`"\'])(/api/[^`"\']*?)\1\s*(?:\+[^,)]*)?(?:,\s*\{([^}]*)\})?', f.read_text(encoding="utf-8")):
        path = re.sub(r"\$\{[^}]*\}", ":id", path.split("?")[0]); path = path + ":id" if path.endswith("/") else path
        mm = re.search(r'method:\s*"(\w+)"', opts or ""); used.add((mm.group(1) if mm else "GET", path))
miss = sorted(u for u in used if u not in routes)
for m, p in sorted(used): chk("PASS" if (m, p) in routes else "FAIL", f"frontend {m} {p} -> Worker route")
chk("PASS" if ("GET", "/api/deposits/history") in routes and ("GET", "/api/deposits/history") in used else "FAIL", "GET /api/deposits/history implemented in Worker AND called by wallet.js")
unused = sorted(routes - used); chk("INFO", "Worker routes not called by the frontend (admin/system, expected)", ", ".join(f"{m} {p}" for m, p in unused))
# 4. CSP vs config
cfg = read("assets/js/config.js"); SB = origin(re.search(r'SUPABASE_URL = "([^"]+)"', cfg).group(1)); API = origin(re.search(r'API_BASE = "([^"]+)"', cfg).group(1))
bad = []
for h in html:
    t = h.read_text(encoding="utf-8"); c = re.search(r'Content-Security-Policy" content="([^"]+)"', t)
    if not c: bad.append(f"{h.name}: no CSP"); continue
    d = {x.split()[0]: x.split()[1:] for x in (s.strip() for s in c.group(1).split(";")) if x}
    if d.get("script-src") != ["'self'"]: bad.append(f"{h.name}: script-src")
    if SB not in d.get("connect-src", []) or API not in d.get("connect-src", []): bad.append(f"{h.name}: connect-src")
    if API not in d.get("img-src", []): bad.append(f"{h.name}: img-src")
    if re.search(r"<script(?![^>]*\ssrc=)[^>]*>", t) or re.search(r"<[^>]+\son[a-z]+\s*=", t): bad.append(f"{h.name}: inline code")
chk("FAIL" if bad else "PASS", "CSP on every page allows Supabase Auth, Worker API, signed images; script-src 'self'; no inline code", "; ".join(bad))
# 5. assets: local, complete
vend = ["supabase.js", "591.supabase.js", "qrcode.js"]; chk("PASS" if all((root / "assets/js/vendor" / v).exists() for v in vend) else "FAIL", "supabase-js + qrcode are local (assets/js/vendor)")
chk("PASS" if not any(re.search(r"cdn\.jsdelivr|unpkg|cdnjs", f.read_text(encoding="utf-8")) for f in js) and not any(re.search(r'<script[^>]+src="https?:', h.read_text(encoding="utf-8")) for h in html) else "FAIL", "no external script is loaded by any page or module")
broken = []
for h in html:
    for ref in re.findall(r'(?:src|href)="([^"#:?]+)"', h.read_text(encoding="utf-8")):
        if ref.startswith("assets/photos/"): continue   # user-supplied photo slots, reported separately below
        if not ref.startswith(("http", "mailto")) and not (h.parent / ref).exists() and not (h.parent / ref).is_dir(): broken.append(f"{h.relative_to(root)} -> {ref}")
for f in js:
    for ref in re.findall(r'(?:from\s*|import\()\s*"(\.[^"]+)"', f.read_text(encoding="utf-8")):
        if not (f.parent / ref).exists(): broken.append(f"{f.relative_to(root)} -> {ref}")
chk("FAIL" if broken else "PASS", "every local script/style/module reference resolves", "; ".join(broken[:6]))
slots = [("assets/photos/hero.jpg", "home page hero image (optional; the page hides the slot if absent)")]
sql = read("supabase/link_r2_photos.sql") if (root / "supabase/link_r2_photos.sql").exists() else ""
for slug, tier in re.findall(r"\('([a-z0-9_]+)','[^']*','[^']*','[^']*','(regular|premium)'", sql): slots.append((f"assets/photos/{tier}/{slug}.jpg", "blurred teaser for catalog item " + slug))
absent = [f"{p} ({d})" for p, d in slots if not (root / p).exists()]
chk("WARN" if absent else "PASS", "photo slots filled (teasers must be PRE-BLURRED copies, made with tools/make_blurred.py)", "; ".join(absent))
# 6. wrangler.toml (production) and Nile isolation
w = read("worker/wrangler.toml"); n = read("worker/wrangler.nile.toml")
want = {'name = "model-photo"': "Worker name model-photo", 'binding = "R2_PRIVATE"': "R2 binding R2_PRIVATE", 'bucket_name = "model-photo-private"': "R2 bucket model-photo-private",
        'ALLOWED_ORIGIN = "https://girls-to-you.github.io"': "CORS origin = GitHub Pages", 'TRONGRID_BASE = "https://api.trongrid.io"': "TronGrid = Mainnet",
        'USDT_CONTRACT = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t"': "USDT contract = Mainnet (verify on tronscan)", 'TRON_WALLET_ADDRESS = "TE3G3U7p6EZ8xSFWpGtmQXMjeuqs1ojDiY"': "wallet address"}
for k, v in want.items(): chk("PASS" if k in w else "FAIL", "wrangler.toml: " + v)
cr = re.search(r"crons\s*=\s*\[([^\]]*)\]", w); chk("PASS" if cr and len(re.findall(r'"[^"]+"', cr.group(1))) == 2 else "FAIL", "wrangler.toml: exactly two Cron Triggers", cr.group(1).strip() if cr else "none")
chk("PASS" if not re.search(r"nile|REPLACE_|localhost|sb_secret|eyJ", w, re.I) else "FAIL", "wrangler.toml: no Nile/placeholder/secret values (production untouched)")
chk("PASS" if 'name = "model-photo-nile"' in n and "r2_buckets" not in n.replace("# ", "") and 'ALLOWED_ORIGIN = "http://localhost:8080"' in n and "nile.trongrid.io" in n else "FAIL", "wrangler.nile.toml: separate name, no R2 binding, localhost CORS, Nile TronGrid")
chk("WARN" if "REPLACE_WITH" in n else "PASS", "wrangler.nile.toml still has REPLACE_WITH placeholders (expected until you fill the test Supabase values)")
# 8. SUPPORT_CONTACT
sc = re.search(r'SUPPORT_CONTACT = "([^"]*)"', cfg); chk("FAIL" if not sc else ("WARN" if not sc.group(1) else "PASS"), "SUPPORT_CONTACT is a config setting" + ("" if not sc or sc.group(1) else " (EMPTY: you must fill it; nothing invented)"))
# hygiene
for name in [".gitignore", ".nojekyll", ".env.example", "README.md"]:
    if not (root / name).exists() or (name == "README.md" and not read(name).strip()): chk("WARN", f"{name} missing/empty (planned cleanup F13)" if name in (".env.example", "README.md") else f"{name} missing")
    else: chk("PASS", f"{name} present")
# 7. archive
ap = argparse.ArgumentParser(); ap.add_argument("--zip"); a = ap.parse_args()
if a.zip:
    z = zipfile.ZipFile(a.zip); names = [i.filename for i in z.infolist() if not i.is_dir()]
    forb = [".env", ".env.*", ".dev.vars", "*.pem", "*.zip", "*.patch", ".DS_Store", "*.jpg.jpg", "*.pyc"]; forbd = ("node_modules/", ".git/", "public/", "nile-build/", "__pycache__/", "originals/")
    bad = [x for x in names if any(fnmatch.fnmatch(x.split("/")[-1], f) for f in forb) or x.startswith(forbd) or any("/" + d in "/" + x for d in forbd)]
    chk("FAIL" if bad else "PASS", "archive has no .env, node_modules, .git, patches, stray public/, nile-build, double-extension files", ", ".join(bad[:6]))
    pats = [r"sb_secret_[A-Za-z0-9_-]{20,}", r"eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.", r"-----BEGIN [A-Z ]*PRIVATE", r"\b\d{8,10}:AA[\w-]{30,}", r"(TRONGRID_API_KEY|SERVICE_ROLE_KEY|BOT_TOKEN|FILE_SIGNING_SECRET|PRIVATE_KEY|SEED)\s*[=:]\s*[\"'][A-Za-z0-9_+/=-]{16,}[\"']"]
    hits = []
    for x in names:
        try: t = z.read(x).decode("utf-8")
        except UnicodeDecodeError: continue
        for p in pats:
            if re.search(p, t): hits.append(f"{x} ~ {p[:18]}")
    chk("FAIL" if hits else "PASS", "no service-role key, TronGrid key, bot token, JWT or private key inside the archive", "; ".join(hits[:5]))
    imgs = [x for x in names if re.search(r"\.(jpe?g|png|webp|gif)$", x, re.I)]; chk("WARN" if imgs else "PASS", "archive contains no image files (teasers/originals are added by you)", ", ".join(imgs[:5]))
    need = ["index.html", "gallery.html", "premium.html", "wallet.html", "login.html", "register.html", "reset-password.html", "faq.html", "custom-order.html", "404.html", "legal/terms.html", "legal/privacy.html", "legal/refunds.html", "assets/css/main.css", "assets/js/config.js", "assets/js/api.js", "assets/js/auth.js", "assets/js/catalog.js", "assets/js/layout.js", "assets/js/wallet-logic.js", "assets/js/pages/wallet.js", "assets/js/vendor/supabase.js", "assets/js/vendor/qrcode.js", "worker/wrangler.toml", "worker/wrangler.nile.toml", "worker/src/index.ts", "worker/src/lib.ts", "worker/src/payments.ts", "worker/src/notifications.ts", "supabase/link_r2_photos.sql", "supabase/seed_photos.sql", "tools/make_nile_build.py", "tools/make_blurred.py", "docs/NILE_TESTING.md", ".gitignore", ".nojekyll"] + [f"supabase/migrations/{m}" for m in ["20261213000000_init.sql", "20261213010000_refund.sql", "20261213020000_hardening.sql", "20261213030000_purchase_guard.sql"]]
    miss = [x for x in need if x not in names]; chk("FAIL" if miss else "PASS", "archive contains every required file", ", ".join(miss))
f = sum(1 for s, *_ in res if s == "FAIL"); print(f"\n{sum(1 for s,*_ in res if s=='PASS')} PASS, {sum(1 for s,*_ in res if s=='WARN')} WARN, {f} FAIL"); sys.exit(1 if f else 0)
