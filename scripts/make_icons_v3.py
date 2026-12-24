#!/usr/bin/env python3
"""MegaSaverPilas v0.3.0 — ícones da extensão a partir do webp oficial."""

from PIL import Image
import os

SRC = '/tmp/msp-icon.webp'
OUT = '/home/z/my-project/megasaverpilas/assets/icons'

SIZES = [16, 32, 48, 128]

img = Image.open(SRC)
print('origem:', img.format, img.size, img.mode)

if img.mode != 'RGBA':
    img = img.convert('RGBA')

# Recorte quadrado central (999x999 -> quadrado exato)
w, h = img.size
side = min(w, h)
left = (w - side) // 2
top = (h - side) // 2
img = img.crop((left, top, left + side, top + side))

os.makedirs(OUT, exist_ok=True)

for size in SIZES:
    resized = img.resize((size, size), Image.LANCZOS)
    path = os.path.join(OUT, 'icon%d.png' % size)
    resized.save(path, 'PNG')
    print('ok:', path, os.path.getsize(path), 'bytes')

print('concluído.')
