import cv2, numpy as np, json
CUR=json.load(open('cursor-track-raw.json')); RED=json.load(open('features-per-frame.json'))
ref_id=204
ids=[204,205,206,207,208,209,216,259]
imgs={i:cv2.imread(f'ph/f{i}.png') for i in ids}
H,W=imgs[204].shape[:2]
orb=cv2.ORB_create(6000)
def feats(im):
    g=cv2.cvtColor(im,cv2.COLOR_BGR2GRAY); return orb.detectAndCompute(g,None)
kr,dr=feats(imgs[ref_id])
bf=cv2.BFMatcher(cv2.NORM_HAMMING,crossCheck=True)
# output canvas: page coords of frame 204, extended vertically
pad_top,pad_bot=420,520
outH=H+pad_top+pad_bot
T0=np.array([[1,0,0],[0,1,pad_top]],float)
acc=np.zeros((outH,W,3),float); best=np.full((outH,W),-1.0)
for i in ids:
    im=imgs[i]; k,d=feats(im)
    m=sorted(bf.match(d,dr),key=lambda x:x.distance)[:800]
    src=np.float32([k[x.queryIdx].pt for x in m]); dst=np.float32([kr[x.trainIdx].pt for x in m])
    A,inl=cv2.estimateAffinePartial2D(src,dst,method=cv2.RANSAC,ransacReprojThreshold=2.0)
    s=np.hypot(A[0,0],A[0,1])
    print(i,'scale to ref',round(s,3),'inliers',int(inl.sum()))
    # occlusion mask in source frame: caption band, cursor (dark pure black blobs dilated), non-page (title bar/background)
    mask=np.ones(im.shape[:2],np.uint8)*255
    hh,ww=im.shape[:2]
    mask[int(hh*0.86):int(hh*0.955), int(ww*0.33):int(ww*0.67)]=0   # caption
    K=1078/684
    c=CUR[i]
    if c['score']>=0.6:
        cx,cy,sc=c['x']*K,c['y']*K,c['scale']*K
        mask[max(0,int(cy-8*sc)):int(cy+26*sc), max(0,int(cx-8*sc)):int(cx+20*sc)]=0
    r=RED[i]['red']
    if r and r[1]*K>5:
        mask[:int((r[1]+20)*K),:]=0   # title bar and everything above it
    # background (near-white #FCF9FC) and title bar: exclude bright low-texture pixels outside page
    bgm=(np.abs(im.astype(int)-np.array([252,249,252])).sum(2)<10).astype(np.uint8)
    bgm=cv2.dilate(bgm,np.ones((15,15),np.uint8)); mask[bgm>0]=0
    mask=cv2.erode(mask,np.ones((5,5),np.uint8))
    M=np.vstack([A,[0,0,1]]); M=np.vstack([T0,[0,0,1]])@M
    warped=cv2.warpAffine(im,M[:2],(W,outH),flags=cv2.INTER_CUBIC)
    wm=cv2.warpAffine(mask,M[:2],(W,outH),flags=cv2.INTER_NEAREST)
    wm=cv2.erode(wm,np.ones((7,7),np.uint8))
    quality=s   # source pixels per output pixel (>=1 good)
    q=1.0/quality
    sel=(wm>0)&(q>best)
    acc[sel]=warped[sel]; best[sel]=q
cv2.imwrite('mosaic.png',acc.astype(np.uint8))
cv2.imwrite('mosaic_q.png',(np.clip(best,0,1)*255).astype(np.uint8))
