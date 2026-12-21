import numpy as np, glob, json
from PIL import Image
frames=sorted(glob.glob('all/*.png'))
out=[]
def bb(m, minpix=4):
    ys,xs=np.where(m)
    if len(xs)<minpix: return None
    return [int(xs.min()),int(ys.min()),int(xs.max()),int(ys.max()),int(len(xs))]
for i,p in enumerate(frames):
    a=np.asarray(Image.open(p).convert('RGB')).astype(int)
    r,g,b=a[...,0],a[...,1],a[...,2]
    blue=(b>200)&(r<70)&(g>80)&(g<130)
    backing=(abs(r-230)<=4)&(abs(g-227)<=4)&(abs(b-230)<=4)
    title=(abs(r-236)<=2)&(abs(g-232)<=2)&(abs(b-236)<=2)
    capm=np.zeros_like(blue); capm[430:500,:]=True
    dark=(a.sum(2)<260)&capm
    # caption: rows with many dark-ish uniform pixels
    capgrey=(abs(r-b)<=5)&(r<200)&(r>60)&capm&(abs(r-g-3)<=4)
    hook=(a.sum(2)<120); hook[:, :]=hook
    out.append({'f':i,'blue':bb(blue,30),'backing':bb(backing,200),'title':bb(title,300),'cap':bb(capgrey,400),
                'capColor':int(np.median(a[capgrey][:,0])) if capgrey.sum()>400 else None,'dark':bb(a.sum(2)<150,20)})
json.dump(out,open('features.json','w'))
