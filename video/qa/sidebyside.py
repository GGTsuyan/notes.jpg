"""Original frame | recreation | difference (x3), stacked. Usage: sidebyside.py orig.png rec.png out.png"""
import sys
import numpy as np
from PIL import Image, ImageChops, ImageDraw

o = Image.open(sys.argv[1]).convert('RGB').resize((684, 512))
r = Image.open(sys.argv[2]).convert('RGB').resize((684, 512))
d = ImageChops.difference(o, r)
d = Image.fromarray(np.clip(255 - np.asarray(d).astype(int) * 3, 0, 255).astype('uint8'))
W = Image.new('RGB', (684 * 3 + 20, 532), 'white')
for i, (im, label) in enumerate([(o, 'original'), (r, 'remotion'), (d, 'difference x3')]):
    W.paste(im, (i * 694, 20))
    ImageDraw.Draw(W).text((i * 694 + 4, 4), label, fill='black')
W.save(sys.argv[3])
