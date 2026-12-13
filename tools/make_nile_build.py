#!/usr/bin/env python3
"""Builds a LOCAL-ONLY copy of the site wired to the Nile test stack. Never published, never touches production files.
python3 tools/make_nile_build.py --supabase-url https://TEST.supabase.co --supabase-key sb_publishable_... --worker-url https://model-photo-nile.X.workers.dev
Then: cd nile-build && python3 -m http.server 8080   and open http://localhost:8080"""
import argparse, re, shutil, sys
from pathlib import Path
from urllib.parse import urlparse
ap = argparse.ArgumentParser()
ap.add_argument("--supabase-url", required=True); ap.add_argument("--supabase-key", required=True); ap.add_argument("--worker-url", required=True); ap.add_argument("--out", default="nile-build")
a = ap.parse_args(); root = Path(__file__).resolve().parent.parent; out = root / a.out
origin = lambda u: "{0.scheme}://{0.netloc}".format(urlparse(u))
cfg_text = (root / "assets/js/config.js").read_text()
prod_sb = origin(re.search(r'SUPABASE_URL = "([^"]+)"', cfg_text).group(1)); prod_api = origin(re.search(r'API_BASE = "([^"]+)"', cfg_text).group(1))
new_sb, new_api = origin(a.supabase_url), origin(a.worker_url)
if new_sb == prod_sb or new_api == prod_api: sys.exit("REFUSED: that is the production Supabase/Worker. Use the separate Nile test project and model-photo-nile Worker.")
if not a.supabase_key.startswith("sb_publishable_"): sys.exit("REFUSED: pass the PUBLISHABLE key (sb_publishable_...), never a secret/service key.")
if out.exists(): shutil.rmtree(out)
shutil.copytree(root, out, ignore=shutil.ignore_patterns(".git", "node_modules", "worker", "supabase", "docs", "tools", "nile-build", "*.zip", "*.patch", "tests"))
support = re.search(r'SUPPORT_CONTACT = "([^"]*)"', cfg_text); support = support.group(1) if support else ""
(out / "assets/js/config.js").write_text(f'// NILE TEST BUILD (local only)\nexport const SUPABASE_URL = "{a.supabase_url}";\nexport const SUPABASE_PUBLISHABLE_KEY = "{a.supabase_key}";\nexport const API_BASE = "{a.worker_url}";\nexport const SUPPORT_CONTACT = "{support}";\n')
for h in list(out.glob("*.html")) + list(out.glob("legal/*.html")):
    t = h.read_text(); t = t.replace(prod_sb, new_sb).replace(prod_api, new_api); h.write_text(t)
lay = out / "assets/js/layout.js"
lay.write_text(lay.read_text() + '\ndocument.addEventListener("DOMContentLoaded", () => { const b = document.createElement("div"); b.textContent = "NILE TEST BUILD: test tokens only, not real money"; b.style.cssText = "background:#b45309;color:#fff;text-align:center;padding:.4rem;font:600 .85rem sans-serif"; document.body.prepend(b); });\n')
print(f"Built {out}\nServe:  cd {a.out} && python3 -m http.server 8080   ->  http://localhost:8080")
