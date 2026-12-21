import numpy as np, glob, json
from PIL import Image
frames=sorted(glob.glob('all/*.png'))
out=[]
def cen(m):
    ys,xs=np.where(m)
    return None if len(xs)<3 else [round(float(xs.mean()),1),round(float(ys.mean()),1),int(len(xs))]
for i,p in enumerate(frames):
    a=np.asarray(Image.open(p).convert('RGB')).astype(int); r,g,b=a[...,0],a[...,1],a[...,2]
    red=(r>235)&(g>95)&(g<140)&(b>75)&(b<125)
    green=(r<70)&(g>155)&(g<200)&(b<90)
    blue=(b>200)&(r<70)&(g>80)&(g<130)
    back=(abs(r-230)<=2)&(abs(g-227)<=2)&(abs(b-230)<=2)
    ys,xs=np.where(back)
    bk=None
    if len(xs)>800: bk=[int(np.percentile(xs,1)),int(np.percentile(ys,1)),int(np.percentile(xs,99)),int(np.percentile(ys,99)),int(len(xs))]
    ys,xs=np.where(blue); bl=None
    if len(xs)>20: bl=[int(xs.min()),int(ys.min()),int(xs.max()),int(ys.max()),int(len(xs))]
    out.append({'f':i,'red':cen(red),'green':cen(green),'blue':bl,'back':bk})
json.dump(out,open('feat2.json','w'))
