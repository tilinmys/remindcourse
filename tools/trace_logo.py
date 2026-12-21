"""Trace the ReMind logo artwork into SVG paths (fill + per-curve outline layers)."""
import sys, json
import numpy as np
from PIL import Image, ImageFilter
import potrace
from scipy import ndimage

SRC = sys.argv[1]
OUT = sys.argv[2]
S = 4  # upscale factor before tracing
src = Image.open(SRC).convert('RGB')

def masks(box):
    im = src.crop(box)
    im = im.resize((im.width * S, im.height * S), Image.LANCZOS).filter(ImageFilter.GaussianBlur(1.2))
    a = np.asarray(im).astype(float)
    R, G, B = a[..., 0], a[..., 1], a[..., 2]
    lum = .3 * R + .59 * G + .11 * B
    pink = (R > 185) & (R - G > 55) & (R - B > 45)
    dark = (lum < 150) & ~pink
    return dark, pink, im.size

def P(p):
    return (p.x, p.y) if hasattr(p, 'x') else (p[0], p[1])

def curve_d(c, k=1.0):
    x, y = P(c.start_point)
    d = [f"M{x/k:.1f} {y/k:.1f}"]
    for s in c.segments if hasattr(c, 'segments') else c:
        if s.is_corner:
            cx, cy = P(s.c); ex, ey = P(s.end_point)
            d.append(f"L{cx/k:.1f} {cy/k:.1f}L{ex/k:.1f} {ey/k:.1f}")
        else:
            a1, b1 = P(s.c1); a2, b2 = P(s.c2); ex, ey = P(s.end_point)
            d.append(f"C{a1/k:.1f} {b1/k:.1f} {a2/k:.1f} {b2/k:.1f} {ex/k:.1f} {ey/k:.1f}")
    d.append("Z")
    return "".join(d)

def trace(mask, turd=40):
    path = potrace.Bitmap(~mask).trace(turdsize=turd, alphamax=1.0, opttolerance=0.4)
    return [curve_d(c, S) for c in path]

out = {}
# --- woman mark ---
box = (612, 122, 958, 356)
dark, pink, size = masks(box)
lab, n = ndimage.label(dark)
# dark puzzle piece: component(s) whose centre lies in the piece's area
px0, py0, px1, py1 = [(v - o) * S for v, o in zip((715, 232, 789, 299), (612, 122, 612, 122))]
piece = np.zeros_like(dark)
for i in range(1, n + 1):
    ys, xs = np.where(lab == i)
    cx, cy = xs.mean(), ys.mean()
    if px0 <= cx <= px1 and py0 <= cy <= py1 and len(xs) > 2000:
        piece |= lab == i
out['mark'] = {
    'w': size[0] / S, 'h': size[1] / S,
    'body': trace(dark & ~piece),
    'piece_dark': trace(piece),
    'piece_pink': trace(pink),
}
# --- wordmark "ReMind" (dot over i handled as a circle) ---
box = (377, 368, 1221, 566)
dark, pink, size = masks(box)
ys, xs = np.where(pink)
lab, n = ndimage.label(pink)
sizes = ndimage.sum(pink, lab, range(1, n + 1))
big = np.argmax(sizes) + 1
ys, xs = np.where(lab == big)
out['wordmark'] = {
    'w': size[0] / S, 'h': size[1] / S,
    'body': trace(dark, 20),
    'dot': {'cx': xs.mean() / S, 'cy': ys.mean() / S, 'r': (np.sqrt(len(xs) / np.pi)) / S},
}
# --- "by Her" ---
box = (716, 578, 884, 642)
dark, pink, size = masks(box)
out['byher'] = {'w': size[0] / S, 'h': size[1] / S, 'body': trace(dark, 10)}
json.dump(out, open(OUT, 'w'))
for k, v in out.items():
    print(k, v['w'], v['h'], {kk: len(vv) for kk, vv in v.items() if isinstance(vv, list)})
