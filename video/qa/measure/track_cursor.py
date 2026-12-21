import cv2, numpy as np, glob, json
frames=sorted(glob.glob('all/*.png'))
def gray(p): return cv2.imread(p, cv2.IMREAD_GRAYSCALE)
# template from frame 1039 (file all/1040.png), cursor black tip ~ (170.5,87.5)
g=gray('all/1040.png'); T=g[84:104, 166:182].copy()   # tip at (4.5,3.5) within template
tip0=(4.5,3.5)
res=[]
prev=None
for i,p in enumerate(frames):
    g=gray(p)
    best=(-1,None,None)
    for s in [1.0,1.15,1.3,1.45,1.6,1.75]:
        t=cv2.resize(T,None,fx=s,fy=s,interpolation=cv2.INTER_LINEAR)
        r=cv2.matchTemplate(g,t,cv2.TM_CCOEFF_NORMED)
        _,mx,_,loc=cv2.minMaxLoc(r)
        if mx>best[0]: best=(mx,s,loc)
    mx,s,loc=best
    res.append({'f':i,'score':round(float(mx),3),'scale':s,'x':round(loc[0]+tip0[0]*s,1),'y':round(loc[1]+tip0[1]*s,1)})
json.dump(res,open('cursor_track.json','w'))
