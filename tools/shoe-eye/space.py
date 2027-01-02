"""Finds the directions that tell the photos of a set of shoes apart (PCA) and writes the file look.js reads.
Usage: space.py <maps.bin: float32, photos x 49 x 512> <pictures.raw: uint8 RGBA 224 x 224> <out.bin>"""
import sys
import numpy as np

maps = np.fromfile(sys.argv[1], np.float32).reshape(-1, 49, 512)
px = np.fromfile(sys.argv[2], np.uint8).reshape(-1, 224, 224, 4)[:, ::3, ::3, :3].astype(np.float32)
unit = lambda x: x / np.maximum(np.linalg.norm(x, axis=1, keepdims=True), 1e-9)
seen = unit(np.cbrt((maps ** 3).mean(1)))
mean = seen.mean(0)
_, s, v = np.linalg.svd(seen - mean, full_matrices=False)
turn = v[:128].T / s[:128]
scale = np.abs(turn).max(0) / 127
e = np.linalg.norm(maps, axis=2)
w = e - e.min(1, keepdims=True)
w /= w.max(1, keepdims=True)
cell = np.minimum(np.arange(75) * 3 // 33, 6)
W = w.reshape(-1, 7, 7)[:, cell][:, :, cell]
bell = lambda x, c, k: np.exp(-((x[..., None] - np.array(c, np.float32)) ** 2) / (2 * k * k))
r, g, b = px[..., 0], px[..., 1], px[..., 2]
h = np.einsum('nxyl,nxyr,nxyb,nxy->nlrb', bell((r + g + b) / 3, [20, 70, 125, 180, 235], 22), bell(r - g, [-60, -20, 0, 20, 60], 12),
              bell((r + g) / 2 - b, [-70, -25, 0, 25, 70], 14), W, optimize=True).reshape(len(px), -1)
h = np.sqrt(h / h.sum(1, keepdims=True))
with open(sys.argv[3], 'wb') as f:
    for a in (mean, h.mean(0), scale):
        f.write(a.astype('<f4').tobytes())
    f.write(np.round(turn / scale).astype(np.int8).tobytes())
