"""Original | previous render (f68ea47) | HQ remaster, for the same moment, plus a 1:1 crop.

    python3 qa/hq_compare.py   (writes qa/hq-compare/*.png; needs ffmpeg)
"""
import subprocess, os
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
OUT = os.path.join(HERE, 'hq-compare')
ORIG = os.path.join(ROOT, 'reference', 'reference.mov')
PREV = os.path.join(ROOT, 'out', 'notes-jpg-launch.mp4')
HQ = os.path.join(ROOT, 'out', 'notes-jpg-launch-hq.mp4')

def grab(src, t, path):
    subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-ss', f'{t:.3f}', '-i', src, '-frames:v', '1', path], check=True)
    return Image.open(path).convert('RGB')

# name, original time, previous-render time, HQ time, crop box in HQ pixels (x, y, w, h)
MOMENTS = [
    ('hook', 1.0, 1.0, 1.0, (330, 480, 720, 200)),
    ('photo-window', 7.6, 7.6, 7.6, (420, 150, 720, 420)),
    ('pdf-window', 11.6, 11.6, 11.6, (300, 300, 720, 420)),
    ('html-window', 16.9, 16.9, 16.9, (300, 300, 720, 420)),
    ('word-window', 20.2, 20.2, 20.2, (300, 160, 720, 420)),
    ('zip-window', 23.2, 23.2, 23.2, (300, 160, 720, 420)),
    ('ending', 37.13, 44.93, 47.5, (360, 280, 720, 420)),
]
tmp = os.path.join(OUT, '_tmp.png')
for name, to, tp, th, crop in MOMENTS:
    o = grab(ORIG, to, tmp).resize((480, 360), Image.LANCZOS)
    p = grab(PREV, tp, tmp).resize((480, 360), Image.LANCZOS)
    hq = grab(HQ, th, tmp)
    h = hq.resize((480, 360), Image.LANCZOS)
    x, y, w, hh = crop
    hc = hq.crop((x, y, x + w, y + hh))
    # the previous render's same region, enlarged to the HQ size (what 684 x 512 footage looks like at 1440 x 1080)
    pf = grab(PREV, tp, tmp).resize((1440, 1078), Image.LANCZOS)
    pc = pf.crop((x, y, x + w, y + hh))
    W = Image.new('RGB', (1440 + 20, 360 + 20 + hh + 20), 'white')
    for i, (im, label) in enumerate([(o, 'original (reference)'), (p, 'previous render, 684x512'), (h, 'HQ remaster, 1440x1080')]):
        W.paste(im, (i * 490, 20))
        ImageDraw.Draw(W).text((i * 490 + 4, 4), label, fill='black')
    W.paste(pc, (0, 400 + 20))
    W.paste(hc, (730, 400 + 20))
    ImageDraw.Draw(W).text((4, 404), 'previous render, same region at 1440 px (enlarged)', fill='black')
    ImageDraw.Draw(W).text((734, 404), 'HQ remaster, 1:1 pixels', fill='black')
    W.save(os.path.join(OUT, f'{name}.png'))
os.remove(tmp)
print('ok')
