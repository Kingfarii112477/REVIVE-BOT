"""
Builds the 3D shoe of the shop's hero (netlify/public/shop/shoe-mesh.js and img/shoe-trace.webp).

The only source is the side photo img/hero.webp. Everything seen in it is traced: outline, sole lines, collar, eyestay,
heel band, eyelets, laces. What the photo does not show (width, other side, tongue, bottom) follows normal shoe
proportions, mirrored from the visible side. Coordinates are photo pixels: x to the heel, y down, z to the viewer.

  python3 tools/hero-shoe/build.py        needs numpy, scipy, numba, pillow, opencv
"""
import base64, os, sys
import cv2
import numpy as np
from numba import njit
from PIL import Image
from scipy.interpolate import PchipInterpolator as Pchip, splev, splprep

HERE = os.path.dirname(os.path.abspath(__file__))
SHOP = os.path.join(HERE, '../../netlify/public/shop')
CX, CY, UNIT = 704.0, 352.0, 400.0
NT = 208                                   # steps around the shoe
A = lambda *p: np.array(p, float)
curve = lambda pts: (lambda f, lo, hi: (lambda x: f(np.clip(x, lo, hi))))(Pchip(*zip(*pts)), pts[0][0], pts[-1][0])

# ------------------------------------------------------------------ traced lines (photo pixels)
SOLE_TOP = curve([(58, 434), (70, 443), (88, 462), (112, 485), (155, 511), (250, 533), (350, 540), (450, 540), (550, 535), (650, 522), (750, 503), (850, 486), (950, 480), (1050, 478), (1150, 474), (1250, 467), (1336, 456)])
GROOVE = curve([(58, 490), (80, 514), (104, 537), (200, 574), (300, 591), (420, 598), (520, 595), (620, 582), (750, 553), (850, 531), (950, 521), (1050, 518), (1150, 516), (1250, 510), (1336, 499)])
SOLE_BOTTOM = curve([(58, 508), (80, 533), (130, 565), (200, 590), (262, 604), (400, 620), (560, 632), (700, 629), (850, 623), (1000, 618), (1150, 612), (1250, 604), (1300, 592), (1336, 566)])
TOPLINE = [(1264, 140, 0), (1254, 139, 38), (1231, 139, 68), (1200, 152, 88), (1175, 184, 96), (1150, 218, 101), (1120, 241, 104), (1080, 249, 106), (1030, 238, 105), (980, 214, 102), (930, 180, 95), (890, 146, 86), (860, 132, 78), (830, 134, 72), (800, 148, 68), (740, 184, 63), (640, 232, 57), (560, 272, 51), (490, 306, 43), (452, 320, 27), (438, 324, 0)]
EYELETS = [(492, 331), (578, 293), (660, 251), (740, 212), (822, 168)]
EYESTAY = [(384, 342), (396, 356), (430, 363), (480, 362), (512, 350), (538, 327), (570, 317), (604, 311), (616, 292), (650, 272), (692, 257), (750, 241), (796, 222), (822, 230), (850, 233), (900, 226), (936, 204), (960, 196), (900, 100), (760, 110), (420, 300)]
HEEL_BAND = [(954, 456), (1000, 421), (1080, 366), (1180, 306), (1300, 249), (1370, 236), (1370, 290), (1306, 301), (1232, 331), (1164, 374), (1124, 408), (1108, 444), (1104, 476), (954, 476)]
CREASES = [[(782, 184), (806, 205), (850, 216), (888, 212), (918, 199)], [(1120, 420), (1150, 385), (1212, 344)]]
LOGO_AT = (1238, 398, 82)                  # centre and height of the R on the heel

# ------------------------------------------------------------------ helpers
def loop(pts, n=1600):
    """Closed smooth curve through the points, evenly spaced."""
    p = np.array(pts + [pts[0]], float).T
    tck, _ = splprep(p, s=0, per=True)
    q = np.array(splev(np.linspace(0, 1, n * 4, endpoint=False), tck)).T
    d = np.r_[0, np.cumsum(np.linalg.norm(np.diff(np.r_[q, q[:1]], axis=0), axis=1))]
    t = np.linspace(0, d[-1], n, endpoint=False)
    return np.stack([np.interp(t, d, np.r_[q[:, k], q[:1, k]]) for k in range(p.shape[0])], 1)

def at(l, f):
    """Point of a loop at fraction f (0..1)."""
    n = len(l); i = (np.asarray(f) % 1) * n; a = i.astype(int) % n; w = (i - np.floor(i))[..., None]
    return l[a] * (1 - w) + l[(a + 1) % n] * w

def frac(l, x, side):
    """Fraction of the loop where it passes x on the near (+1) or far (-1) side."""
    n = len(l); k = np.arange(n); half = k < n // 2 if side > 0 else k >= n // 2
    return k[half][np.argmin(np.abs(l[half, 0] - x))] / n

def smooth_periodic(v, s):
    k = int(s * 4) | 1; g = np.exp(-.5 * (np.arange(-k, k + 1) / s) ** 2); g /= g.sum()
    return np.stack([np.convolve(np.r_[v[-k:, j], v[:, j], v[:k, j]], g, 'valid') for j in range(v.shape[1])], 1)

def outline(near, far, tip, back, lean):
    """Plan outline (x, z): heel centre, near side to the toe, far side back. `lean` bends the toe to the inside."""
    pts = [(back, 0)] + near + [(tip, 0)] + far[::-1]
    l = loop(pts); l[:, 1] -= lean * np.clip((520 - l[:, 0]) / 460, 0, 1) ** 1.6
    return l

NEAR = [(1306, 64), (1272, 112), (1200, 150), (1100, 166), (1000, 170), (880, 173), (760, 181), (640, 195), (520, 211), (420, 219), (320, 213), (230, 190), (160, 153), (112, 106), (86, 56)]
FAR = [(1306, -64), (1272, -110), (1200, -146), (1100, -158), (1000, -156), (880, -150), (760, -152), (640, -170), (520, -197), (420, -214), (320, -212), (230, -190), (160, -154), (112, -107), (86, -56)]
grow = lambda pts, d: [(x + (704 - x) / 704 * -d * .9, z + np.sign(z) * d) for x, z in pts]
LEAN = 30.0
base = outline(NEAR, FAR, 78, 1316, LEAN)
sole = outline(grow(NEAR, 11), grow(FAR, 11), 66, 1328, LEAN)
top = loop([(x, y, z) for x, y, z in TOPLINE] + [(x, y, -z) for x, y, z in TOPLINE[1:-1]][::-1])
top[:, 2] -= LEAN * np.clip((520 - top[:, 0]) / 460, 0, 1) ** 1.6

# ------------------------------------------------------------------ upper: sole line -> topline, around the whole shoe
th = np.arange(NT) / NT
pairs = [(1316, 1262), (1200, 1205), (1080, 1100), (950, 950), (800, 815), (640, 655), (470, 535), (330, 478), (200, 455), (120, 444), (78, 438)]
def pairing(side):
    b = [0 if side > 0 else 1] + [frac(base, x, side) for x, _ in pairs[1:-1]] + [.5]
    t = [0 if side > 0 else 1] + [frac(top, x, side) for _, x in pairs[1:-1]] + [.5]
    o = np.argsort(b); return np.array(b)[o], np.array(t)[o]
b1, t1 = pairing(1); b2, t2 = pairing(-1)
b_of = th
t_of = np.where(th <= .5, Pchip(b1, t1)(np.clip(th, 0, .5)), Pchip(b2, t2)(np.clip(th, .5, 1)))
B2, T3 = at(base, b_of), at(top, t_of)
pad = np.interp(T3[:, 0], [438, 700, 860, 960, 1264], [5, 5, 9, 17, 20])
T3[:, 1] += pad * .9                        # the traced line is the top of the padding, which is added below
yb = SOLE_TOP(B2[:, 0]) + 8; yb = np.where(B2[:, 0] < 110, 494, yb)
B3 = np.stack([B2[:, 0], yb, B2[:, 1]], 1)

ROWS = 46
tt = np.linspace(0, 1, ROWS)
# how far in (h) and how far up (v) the wall has gone; toe and heel are the photo's own outline
KEYS = [  # position on the outline, v values, h values
    (1316, [0, .196, .354, .544, .70, .83, .94, 1], [0, -.10, -.05, .13, .28, .50, .74, 1]),
    (1180, [0, .20, .38, .56, .72, .85, .95, 1], [0, -.10, -.08, .06, .26, .52, .80, 1]),
    (1000, [0, .20, .38, .56, .72, .85, .95, 1], [0, -.06, -.02, .12, .33, .58, .84, 1]),
    (820, [0, .20, .39, .57, .73, .86, .95, 1], [0, -.03, .03, .16, .36, .60, .84, 1]),
    (640, [0, .20, .40, .59, .76, .885, .965, 1], [0, -.02, .035, .16, .36, .60, .83, 1]),
    (430, [0, .22, .43, .62, .78, .895, .965, 1], [0, -.015, .035, .15, .34, .58, .82, 1]),
    (230, [0, .23, .43, .60, .74, .86, .95, 1], [0, -.012, .03, .14, .33, .58, .82, 1]),
    (110, [0, .26, .43, .55, .67, .79, .90, 1], [0, -.006, .025, .11, .28, .53, .78, 1]),
    (78, [0, .30, .455, .555, .645, .765, .885, 1], [0, -.004, .03, .125, .30, .575, .82, 1]),
]
def profiles(side):
    pos = [0 if side > 0 else 1] + [frac(base, k[0], side) for k in KEYS[1:-1]] + [.5]
    V, H = [], []
    for _, v, h in KEYS:
        v, h = np.array(v), np.array(h); d = np.r_[0, np.cumsum(np.hypot(np.diff(v), np.diff(h)))]; d /= d[-1]
        V.append(Pchip(d, v)(tt)); H.append(Pchip(d, h)(tt))
    o = np.argsort(pos); pos = np.array(pos)[o]
    return Pchip(pos, np.array(V)[o]), Pchip(pos, np.array(H)[o])
Vn, Hn = profiles(1); Vf, Hf = profiles(-1)
near = th <= .5
V = np.where(near[:, None], Vn(np.clip(th, 0, .5)), Vf(np.clip(th, .5, 1)))
H = np.where(near[:, None], Hn(np.clip(th, 0, .5)), Hf(np.clip(th, .5, 1)))
V, H = smooth_periodic(V, 1.2), smooth_periodic(H, 1.2)
wall = np.empty((NT, ROWS, 3))
wall[..., 0] = B3[:, None, 0] + (T3 - B3)[:, None, 0] * H
wall[..., 2] = B3[:, None, 2] + (T3 - B3)[:, None, 2] * H
wall[..., 1] = B3[:, None, 1] + (T3 - B3)[:, None, 1] * V

# the photo gives the toe outline from the side only: even out what lies between the known lines
fore = np.clip((470 - wall[..., 0]) / 160, 0, 1); fore = fore * fore * (3 - 2 * fore)
keep = np.minimum(1, np.minimum(tt / .42, (1 - tt) / .06))[None] ** 1.5
for _ in range(50):
    avg = (np.roll(wall, 1, 0) + np.roll(wall, -1, 0)) / 2; up = wall.copy(); up[:, 1:-1] = (wall[:, :-2] + wall[:, 2:]) / 2
    wall += (((avg - wall) * .7 + (up - wall) * .3) * (fore * keep * .8)[..., None])

# padded edge rolling over the topline, then the inside down to the insole
tan = np.roll(T3, -1, 0) - np.roll(T3, 1, 0); tan[:, 1] = 0; tan /= np.linalg.norm(tan, axis=1)[:, None]
inward = np.stack([-tan[:, 2], 0 * tan[:, 0], tan[:, 0]], 1)
if (inward[NT // 4] * (A(1000, 0, 0) - T3[NT // 4]))[2] < 0: inward = -inward
roll = [T3 + inward * (pad * (1 - np.cos(a)))[:, None] + A(0, -1, 0) * (pad * .9 * np.sin(a))[:, None] for a in np.linspace(.35, np.pi, 7)]
inner_base = at(base, b_of) * A(1, .84) + A(0, 0); inner_base[:, 0] = 704 + (inner_base[:, 0] - 704) * .95
IN = np.stack([inner_base[:, 0], np.full(NT, 452.0), inner_base[:, 1]], 1)
start = roll[-1]
inside = [start * (1 - k) + IN * k + A(0, 1, 0) * (30 * np.sin(np.pi * k))[None] * 0 for k in (.12, .35, .65, 1)]
floor_ = [IN * A(1, 1, 0) + IN * A(0, 0, k) for k in (.5, 0)]
upper = np.concatenate([wall, np.stack(roll, 1)], 1)
lining = np.stack([roll[-1]] + inside + floor_, 1)

# ------------------------------------------------------------------ sole
S2 = at(sole, b_of); sx = S2[:, 0]
nrm = np.roll(S2, -1, 0) - np.roll(S2, 1, 0); nrm = np.stack([nrm[:, 1], -nrm[:, 0]], 1); nrm /= np.linalg.norm(nrm, axis=1)[:, None]
if (nrm[NT // 4] * (S2[NT // 4] - A(704, 0)))[1] < 0: nrm = -nrm
yt, yg, yd = SOLE_TOP(sx), GROOVE(sx), SOLE_BOTTOM(sx)
heel = np.clip((sx - 760) / 200, 0, 1); heel = heel * heel * (3 - 2 * heel)          # the second cushion exists at the heel only
back = np.clip((sx - 1180) / 150, 0, 1)
def ring(d, y): return np.stack([sx + nrm[:, 0] * d, y, S2[:, 1] + nrm[:, 1] * d], 1)
mix = lambda a, b, k: a + (b - a) * k
foam = np.stack([ring(-30 + 0 * sx, yt + 10), ring(-15 + 0 * sx, yt + 1), ring(-8 + 0 * sx, yt - 2.5), ring(-3 + 0 * sx, yt - 1), ring(1.5 + 0 * sx, yt + 4), ring(5 + 0 * sx, mix(yt, yg, .28)), ring(6.5 + 0 * sx, mix(yt, yg, .5)),
                 ring(6 + 0 * sx, mix(yt, yg, .72)), ring(3.5 + 0 * sx, mix(yt, yg, .9)), ring(0 * sx - 1, yg), ring(-5 - 6 * heel, yg + 3), ring(-6 - 9 * heel, yg + 6)], 1)
low = np.stack([ring(-6 - 9 * heel, yg + 6), ring(-4 - 3 * heel, mix(yg, yd, .2) + 3 * heel), ring(-1 + 5 * heel + 9 * back, mix(yg, yd, .36)), ring(0 + 7 * heel + 12 * back, mix(yg, yd, .52)), ring(0 + 6 * heel + 11 * back, mix(yg, yd, .68)),
                ring(-1 + 3 * heel + 7 * back, mix(yg, yd, .8))], 1)
tread = [ring(-1 + 3 * heel + 7 * back, mix(yg, yd, .8)), ring(0 + 3 * heel + 6 * back, mix(yg, yd, .86)), ring(-3 + 2 * heel + 3 * back, yd - 1), ring(-9 + 0 * sx, yd + 1.5)]
edge = ring(-9 + 0 * sx, yd + 1.5)
for k in (.8, .55, .28, 0):
    tread.append(np.stack([mix(704, edge[:, 0], mix(1, .985, 1 - k)), SOLE_BOTTOM(edge[:, 0]) + 1.5 - 5 * (1 - k * k), edge[:, 2] * k], 1))
tread = np.stack(tread, 1)

# ------------------------------------------------------------------ tongue: thick, rounded, arched over the foot
def tube(center, nor, hw, ht, arch, n, power=1.0):
    out = []
    ph = np.arange(n) / n * 2 * np.pi
    c, s = np.cos(ph), np.sin(ph); c = np.sign(c) * np.abs(c) ** power; s = np.sign(s) * np.abs(s) ** power
    for k in range(len(center)):
        out.append(center[k] + nor[k] * (s * ht[k] - arch[k] * c * c)[:, None] + A(0, 0, 1) * (c * hw[k])[:, None])
    return np.array(out)
u = np.linspace(0, 1, 40); key = np.linspace(0, 1, 8)
tc = np.stack([Pchip(key, [448, 540, 624, 704, 772, 834, 878, 902])(u), Pchip(key, [338, 296, 254, 213, 170, 127, 98, 80])(u), 0 * u], 1)
dt = np.gradient(tc, axis=0); dt /= np.linalg.norm(dt, axis=1)[:, None]; tn = np.stack([dt[:, 1], -dt[:, 0], 0 * u], 1)
if tn[20, 1] > 0: tn = -tn
cap = np.sqrt(np.clip(1 - np.clip((u - .93) / .0705, 0, 1) ** 2, 0, 1))
tongue = tube(tc, tn, Pchip(key, [40, 60, 70, 78, 86, 94, 97, 92])(u) * (.4 + .6 * cap), Pchip(key, [7, 8, 9, 12, 20, 30, 35, 33])(u) * np.maximum(cap, .02), Pchip(key, [10, 18, 22, 25, 28, 30, 30, 28])(u), 26, .86)
tongue[:, :, 2] -= LEAN * np.clip((520 - tongue[:, :, 0]) / 460, 0, 1) ** 1.6

# ------------------------------------------------------------------ eyelets and laces, placed on the finished upper
def normals(g, wrap):
    du = (np.roll(g, -1, 0) - np.roll(g, 1, 0)) if wrap else np.gradient(g, axis=0)
    n = np.cross(du, np.gradient(g, axis=1)); l = np.linalg.norm(n, axis=2, keepdims=True); return n / np.maximum(l, 1e-9)
WN = normals(wall, True)
if WN[NT // 4, 10, 2] < 0: WN = -WN
def on_upper(x, y, side):
    d = np.hypot(wall[..., 0] - x, wall[..., 1] - y) + np.where(np.sign(wall[..., 2]) == side, 0, 1e6)
    i, j = np.unravel_index(np.argsort(d, axis=None)[:6], d.shape); w = 1 / (d[i, j] + .5) ** 2; w /= w.sum()
    n = (WN[i, j] * w[:, None]).sum(0); return (wall[i, j] * w[:, None]).sum(0), n / np.linalg.norm(n)
def sweep(path, up, hw, ht, n=9, steps=26):
    tck, _ = splprep(np.array(path, float).T, s=0, k=3); t = np.linspace(0, 1, steps); p = np.array(splev(t, tck)).T
    d = np.gradient(p, axis=0); d /= np.linalg.norm(d, axis=1)[:, None]
    ups = np.stack([np.interp(t, np.linspace(0, 1, len(up)), np.array(up)[:, k]) for k in range(3)], 1)
    b = np.cross(d, ups); b /= np.linalg.norm(b, axis=1)[:, None]; m = np.cross(b, d)
    a = np.arange(n) / n * 2 * np.pi; return p[:, None] + b[:, None] * (np.cos(a) * hw)[None, :, None] + m[:, None] * (np.sin(a) * ht)[None, :, None]
tongue_top = lambda x: np.interp(x, tc[:, 0], tc[:, 1]) - np.interp(x, tc[:, 0], Pchip(key, [7, 8, 9, 12, 20, 30, 35, 33])(u))
rings, laces = [], []
E3 = {(i, s): on_upper(x, y, s) for i, (x, y) in enumerate(EYELETS) for s in (1, -1)}
for (i, s), (p, n) in E3.items():
    e1 = np.cross(n, A(0, 1, 0)); e1 /= np.linalg.norm(e1); e2 = np.cross(n, e1)
    a, b = np.arange(16) / 16 * 2 * np.pi, np.arange(6) / 6 * 2 * np.pi; r = 10.5 if i < 4 else 8.5
    rad = e1 * np.cos(a)[:, None] + e2 * np.sin(a)[:, None]
    rings.append(p + n * 1.0 + rad[:, None] * (r + 2.9 * np.cos(b))[None, :, None] + n * (2.5 * np.sin(b))[None, :, None])
def lace(i, j, side, lift):
    (p, n), (q, m) = E3[(i, side)], E3[(j, -side)]
    def edge_pt(e, s, k): return A(e[0] + k * 14, np.interp(e[0] + k * 14, [t[0] for t in TOPLINE[::-1]], [t[1] for t in TOPLINE[::-1]]) - 9, s * (np.interp(e[0], [t[0] for t in TOPLINE[::-1]], [t[2] for t in TOPLINE[::-1]]) - 3))
    f = 1 if j >= i else -1; mx = (p[0] + q[0]) / 2 + 8; mid = A(mx, tongue_top(mx) - 5 - lift, 0)
    path = [p - n * 7, p + n * 7, edge_pt(p, side, .55 * f + .2), mid, edge_pt(q, -side, -.55 * f + .2), q + m * 6, q - m * 6]
    laces.append(sweep(path, [n, n, A(0, -1, .5 * side), A(-.3, -1, 0), A(0, -1, -.5 * side), m, m], 14.5, 6.8))
lace(0, 0, 1, 2)
for i in range(4):
    lace(i, i + 1, 1, 9 if i % 2 else 2); lace(i, i + 1, -1, 2 if i % 2 else 9)
lace(4, 4, 1, 4)

# ------------------------------------------------------------------ parts: name, grid, wraps around in (u, v), material
PARTS = [('upper', upper, (1, 0), 0), ('lining', lining, (1, 0), 6), ('foam', foam, (1, 0), 2), ('low', low, (1, 0), 7), ('tread', tread, (1, 0), 3), ('tongue', tongue, (0, 1), 1)]
PARTS += [('lace', l, (0, 1), 4) for l in laces] + [('ring', r, (1, 1), 5) for r in rings]

def tris(nu, nv, wu, wv, o):
    i, j = np.meshgrid(np.arange(nu if wu else nu - 1), np.arange(nv if wv else nv - 1), indexing='ij'); i, j = i.ravel(), j.ravel()
    a, b, c, d = i * nv + j, ((i + 1) % nu) * nv + j, i * nv + (j + 1) % nv, ((i + 1) % nu) * nv + (j + 1) % nv
    return np.r_[np.c_[a, b, c], np.c_[c, b, d]] + o

P, F, o = [], [], 0
for _, g, (wu, wv), _ in PARTS:
    F.append(tris(*g.shape[:2], wu, wv, o)); P.append(g.reshape(-1, 3)); o += g.shape[0] * g.shape[1]
P, F = np.concatenate(P), np.concatenate(F)
Q = (P - A(CX, CY, 0)) * A(1, -1, 1) / UNIT            # x to the heel, y up, z to the viewer

# ------------------------------------------------------------------ light visibility from every side (soft self-shadowing at any angle)
@njit(cache=True)
def depth(p, f, n):
    z = np.full((n, n), -1e9)
    for k in range(len(f)):
        a, b, c = p[f[k, 0]], p[f[k, 1]], p[f[k, 2]]
        x0, x1 = int(max(0, min(a[0], b[0], c[0]))), int(min(n - 1, max(a[0], b[0], c[0]) + 1)); y0, y1 = int(max(0, min(a[1], b[1], c[1]))), int(min(n - 1, max(a[1], b[1], c[1]) + 1))
        q = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])
        if abs(q) < 1e-9: continue
        for y in range(y0, y1 + 1):
            for x in range(x0, x1 + 1):
                w1 = ((x - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (y - a[1])) / q; w2 = ((b[0] - a[0]) * (y - a[1]) - (x - a[0]) * (b[1] - a[1])) / q
                if w1 >= -.001 and w2 >= -.001 and w1 + w2 <= 1.001:
                    d = a[2] + w1 * (b[2] - a[2]) + w2 * (c[2] - a[2])
                    if d > z[y, x]: z[y, x] = d
    return z
def vertex_normals():
    out, o = [], 0
    for name, g, (wu, wv), _ in PARTS:
        q = Q[o:o + g.shape[0] * g.shape[1]].reshape(g.shape); o += g.shape[0] * g.shape[1]
        du = np.roll(q, -1, 0) - np.roll(q, 1, 0) if wu else np.gradient(q, axis=0); dv = np.roll(q, -1, 1) - np.roll(q, 1, 1) if wv else np.gradient(q, axis=1)
        n = np.cross(du, dv); n /= np.maximum(np.linalg.norm(n, axis=2, keepdims=True), 1e-9); out.append(n.reshape(-1, 3))
    return out
VN = vertex_normals()
def outward(k):                                        # which way round each part is wound
    name, g = PARTS[k][0], PARTS[k][1]; q = (g - A(CX, CY, 0)) * A(1, -1, 1) / UNIT; n = VN[k].reshape(g.shape)
    if name in ('upper', 'foam', 'low'): r = q[:, 4:9] * A(1, 0, 1); return (n[:, 4:9] * r).sum() > 0
    if name == 'tread': return n[:, -3:, 1].sum() < 0
    if name == 'lining': return n[:, -2, 1].sum() > 0
    c = q.mean(1 if name != 'ring' else 1, keepdims=True); return (n * (q - c)).sum() > 0
SIGN = [1 if outward(k) else -1 for k in range(len(PARTS))]
N = np.concatenate([v * s for v, s in zip(VN, SIGN)])
K = 420; g = (1 + 5 ** .5) / 2; i = np.arange(K); yy = 1 - 2 * (i + .5) / K; rr = np.sqrt(1 - yy * yy); D = np.stack([np.cos(2 * np.pi * i / g) * rr, yy, np.sin(2 * np.pi * i / g) * rr], 1)
acc = np.zeros((len(Q), 4)); R = 620
for d in D:
    e1 = np.cross(d, A(0, 1, 0) if abs(d[1]) < .9 else A(1, 0, 0)); e1 /= np.linalg.norm(e1); e2 = np.cross(d, e1)
    pr = np.stack([Q @ e1, Q @ e2, Q @ d], 1); s = (R - 8) / 4.2; pr[:, :2] = pr[:, :2] * s + R / 2
    z = depth(pr, F, R); q = Q + N * .012; x, y = (q @ e1) * s + R / 2, (q @ e2) * s + R / 2
    vis = z[np.clip(np.rint(y).astype(int), 0, R - 1), np.clip(np.rint(x).astype(int), 0, R - 1)] <= q @ d + .012
    acc += vis[:, None] * np.r_[1, d][None]
ao = acc[:, :1] / K; dirv = acc[:, 1:] / K * 3
VIS = np.c_[ao, dirv]                                   # visibility(direction) ~ ao + dot(dirv, direction)
# smooth over each grid: the sampling noise must not show on black fabric
o = 0
for name, g, (wu, wv), _ in PARTS:
    n = g.shape[0] * g.shape[1]; v = VIS[o:o + n].reshape(g.shape[0], g.shape[1], 4)
    for _ in range(2 if name not in ('lace', 'ring') else 1):
        a = np.roll(v, 1, 0) + np.roll(v, -1, 0) if wu else np.concatenate([v[:1], v[:-1]]) + np.concatenate([v[1:], v[-1:]])
        v = v * .5 + a * .25; b = np.roll(v, 1, 1) + np.roll(v, -1, 1) if wv else np.concatenate([v[:, :1], v[:, :-1]], 1) + np.concatenate([v[:, 1:], v[:, -1:]], 1)
        v = v * .5 + b * .25
    VIS[o:o + n] = v.reshape(-1, 4); o += n

# ------------------------------------------------------------------ write: each grid as differences, which compress very well
def pack(g, lim, bits):
    q = np.rint(g / lim * (2 ** (bits - 1) - 1)).astype(np.int64); d = q.copy(); d[1:] -= q[:-1]; e = d.copy(); e[:, 1:] -= d[:, :-1]
    return np.moveaxis(e, 2, 0).astype(np.int16 if bits > 8 else np.int8)
blob, head, o = [], [], 0
hi, lo8, small = [], [], []
for (name, g, (wu, wv), mat), s in zip(PARTS, SIGN):
    n = g.shape[0] * g.shape[1]
    p16 = pack(Q[o:o + n].reshape(g.shape), 2.0, 13).ravel(); v8 = pack(np.clip(VIS[o:o + n].reshape(g.shape[0], g.shape[1], 4) / 1.6, -1, 1), 1, 7).ravel()
    head.append([g.shape[0], g.shape[1], int(wu), int(wv), mat, s]); zz = ((p16.astype(np.int32) << 1) ^ (p16.astype(np.int32) >> 31)).astype(np.uint16)
    hi.append((zz >> 8).astype(np.uint8)); lo8.append((zz & 255).astype(np.uint8)); small.append(v8.view(np.uint8)); o += n
raw = np.concatenate(lo8 + hi + small).tobytes()
with open(os.path.join(SHOP, 'shoe-mesh.js'), 'w') as f:
    f.write('// Made by tools/hero-shoe/build.py from img/hero.webp. Do not edit.\n')
    f.write('export const parts = ' + str(head).replace(' ', '') + ';\n')
    f.write("export const data = '" + base64.b64encode(raw).decode() + "';\n")

# ------------------------------------------------------------------ side view map: overlays (R), creases (G), the R mark (B); 128 = edge
W, HH, SC = 1024, 512, 2; X0, Y0, STEP = 48.0, 40.0, 1.28      # photo pixels per texel
def field(polys, soft, closed=True):
    m = np.zeros((HH * SC, W * SC), np.uint8)
    for p in polys:
        q = np.array(p, float)
        if closed:
            d = np.r_[q, q[:1]].T; tck, _ = splprep(d, s=len(q) * 1.5, per=True) if len(q) > 60 else (None, None)
        q = np.rint((q - A(X0, Y0)) / STEP * SC * 16).astype(np.int32)
        if closed: cv2.fillPoly(m, [q], 255, cv2.LINE_AA, 4)
        else: cv2.polylines(m, [q], False, 255, 3, cv2.LINE_AA, 4)
    if closed: m = cv2.GaussianBlur(m, (0, 0), 5)               # rounds the corners of the traced outline
    a = (m > 127).astype(np.uint8); d = cv2.distanceTransform(a, cv2.DIST_L2, 5) - cv2.distanceTransform(1 - a, cv2.DIST_L2, 5)
    d = cv2.resize(d.astype(np.float32), (W, HH), interpolation=cv2.INTER_AREA) / SC
    return np.clip(128 + d * soft, 0, 255).astype(np.uint8)
smooth_line = lambda p, k=1.0: (lambda t: list(zip(*splev(np.linspace(0, 1, 60), t))))(splprep(np.array(p, float).T, s=k * len(p), k=min(3, len(p) - 1))[0])
mark = np.asarray(Image.open(os.path.join(SHOP, 'img/mark-lg.webp')).convert('RGBA'))[..., 3]
mh = LOGO_AT[2] / STEP * SC; mk = cv2.resize(mark, (int(mh * mark.shape[1] / mark.shape[0]), int(mh)), interpolation=cv2.INTER_AREA)
lm = np.zeros((HH * SC, W * SC), np.uint8); cx, cy = [int((LOGO_AT[k] - (X0, Y0)[k]) / STEP * SC) for k in (0, 1)]
lm[cy - mk.shape[0] // 2:cy - mk.shape[0] // 2 + mk.shape[0], cx - mk.shape[1] // 2:cx - mk.shape[1] // 2 + mk.shape[1]] = mk
a = (lm > 127).astype(np.uint8); d = cv2.distanceTransform(a, cv2.DIST_L2, 5) - cv2.distanceTransform(1 - a, cv2.DIST_L2, 5)
logo = np.clip(128 + cv2.resize(d.astype(np.float32), (W, HH), interpolation=cv2.INTER_AREA) / SC * 16, 0, 255).astype(np.uint8)
Image.fromarray(np.dstack([field([EYESTAY, HEEL_BAND], 9), field([smooth_line(c) for c in CREASES], 14, False), logo])).save(os.path.join(SHOP, 'img/shoe-trace.webp'), lossless=True, quality=100, method=6)
import zlib
print('vertices', len(Q), 'triangles', len(F), 'raw kB', len(raw) // 1024, 'compressed kB', len(zlib.compress(open(os.path.join(SHOP, 'shoe-mesh.js'), 'rb').read(), 9)) // 1024, 'trace kB', os.path.getsize(os.path.join(SHOP, 'img/shoe-trace.webp')) // 1024, 'signs', SIGN[:7])
if len(sys.argv) > 1: np.savez(sys.argv[1], Q=Q, F=F, N=N, VIS=VIS)
