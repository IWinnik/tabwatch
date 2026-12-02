"""Builds the app icon from a generated PNG.

Usage: python scripts/make-icon.py <source.png>
- removes a solid background from the corners (flood fill from all 4 corners -> transparency, with a soft edge),
- crops to a square with a small margin,
- writes assets/icon.png (512) and assets/icon.ico (16–256).
"""
import sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter, ImageChops

ROOT = Path(__file__).resolve().parent.parent
src = Path(sys.argv[1])
img = Image.open(src).convert("RGBA")
w, h = img.size

# Background mask: flood fill from the corners on a copy, tolerant of slight noise/gradient.
probe = img.convert("RGB").copy()
MARK = (255, 0, 255)
for corner in [(0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1)]:
    ImageDraw.floodfill(probe, corner, MARK, thresh=28)
bg = Image.new("L", (w, h), 0)
px_probe, px_bg = probe.load(), bg.load()
for y in range(h):
    for x in range(w):
        if px_probe[x, y] == MARK:
            px_bg[x, y] = 255
# Soft (anti-aliased) edge instead of jaggies.
bg = bg.filter(ImageFilter.GaussianBlur(1.2))
alpha = ImageChops.multiply(img.getchannel("A"), ImageChops.invert(bg))
img.putalpha(alpha)

# Crop to content and center on a square with a 4% margin.
bbox = img.getbbox() or (0, 0, w, h)
img = img.crop(bbox)
side = int(max(img.size) * 1.04)
canvas = Image.new("RGBA", (side, side), (0, 0, 0, 0))
canvas.paste(img, ((side - img.width) // 2, (side - img.height) // 2), img)

assets = ROOT / "assets"
assets.mkdir(exist_ok=True)
canvas.resize((512, 512), Image.LANCZOS).save(assets / "icon.png")
canvas.resize((256, 256), Image.LANCZOS).save(
    assets / "icon.ico", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]
)
# Small-size preview (to judge legibility).
prev = Image.new("RGBA", (16 + 32 + 48 + 64 + 128 + 60, 140), (30, 30, 30, 255))
x = 10
for s in (16, 32, 48, 64, 128):
    prev.paste(canvas.resize((s, s), Image.LANCZOS), (x, 130 - s), canvas.resize((s, s), Image.LANCZOS))
    x += s + 10
prev.save(assets / "icon-preview.png")
print("OK", assets / "icon.ico", assets / "icon.png")
