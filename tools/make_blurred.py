"""Makes heavily blurred, low-resolution teasers from your originals.
Usage: pip install pillow && python tools/make_blurred.py originals/premium assets/photos/premium
Name originals prem-01.jpg ... Put ONLY the blurred output in the repo; keep originals out of Git (see .gitignore)."""
import sys, pathlib
from PIL import Image, ImageFilter
src, dst = map(pathlib.Path, sys.argv[1:3]); dst.mkdir(parents=True, exist_ok=True)
for f in sorted(src.glob("*")):
    if f.suffix.lower() not in (".jpg", ".jpeg", ".png", ".webp"): continue
    im = Image.open(f).convert("RGB"); im.thumbnail((360, 450))
    im.filter(ImageFilter.GaussianBlur(14)).save(dst / (f.stem + ".jpg"), quality=55)
    print("ok", f.name)
