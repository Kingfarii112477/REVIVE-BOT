"""Logo behind the 3D shoe: three grey pictures side by side (shape, bevel height, glow), made from the official round logo.

python3 logo.py <logo.png with a transparent background, cut to the circle>
"""
import pathlib
import sys

import cv2
import numpy as np
from PIL import Image

OUT = pathlib.Path(__file__).resolve().parents[2] / 'netlify/public/shop/img/logo-3d.webp'
logo = Image.open(sys.argv[1]).convert('RGBA')
logo = logo.crop(logo.getchannel('A').point(lambda v: 255 * (v > 128)).getbbox())
k = max(logo.size)
square = Image.new('RGB', (k, k))
square.paste(logo, ((k - logo.width) // 2, (k - logo.height) // 2), logo)
a = np.clip((np.asarray(square.convert('L')).astype(np.float32) - 40) / 170, 0, 1)
y, x = np.mgrid[:k, :k]
a[np.hypot(x - k / 2, y - k / 2) > k * .47] = 0  # the outer edge of the black circle
shape = cv2.resize(a, (1024, 1024), interpolation=cv2.INTER_AREA)
big = (cv2.resize(shape, (2048, 2048), interpolation=cv2.INTER_CUBIC) > .5).astype(np.uint8)
h = np.clip(cv2.distanceTransform(big, cv2.DIST_L2, 5) / 14, 0, 1)
bevel = cv2.GaussianBlur(cv2.resize((1 - (1 - h) ** 2).astype(np.float32), (1024, 1024), interpolation=cv2.INTER_AREA), (0, 0), 1.1)
wide = cv2.copyMakeBorder(shape, 200, 200, 200, 200, cv2.BORDER_CONSTANT)
glow = (.55 * cv2.GaussianBlur(wide, (0, 0), 13) + .45 * cv2.GaussianBlur(wide, (0, 0), 44))[200:-200, 200:-200]
Image.fromarray((np.hstack([shape, bevel, glow / glow.max()]) * 255).clip(0, 255).astype(np.uint8)).convert('RGB').save(OUT, quality=86, method=6)
