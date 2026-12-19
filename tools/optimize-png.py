"""Shrink the docs screenshots: 256-colour palette PNGs, re-saved with optimize. Pillow only.
Run: python tools/optimize-png.py docs/screenshots/*.png
Screenshots of the interface have few colours, so the text stays sharp and the files get much smaller.
"""
import os
import sys

from PIL import Image

for name in sys.argv[1:]:
    before = os.path.getsize(name)
    with Image.open(name) as img:
        if img.mode == 'P':
            print(f'{name}: already a palette PNG, left alone')
            continue
        small = img.convert('RGB').quantize(colors=256, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.FLOYDSTEINBERG)
    small.save(name, optimize=True)
    print(f'{name}: {before // 1024} KB -> {os.path.getsize(name) // 1024} KB')
