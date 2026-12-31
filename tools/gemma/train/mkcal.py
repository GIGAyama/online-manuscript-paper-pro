"""線引き（どのくらいあやしければ指摘するか）を決めるための場所を集める。mkcal.py <まちがい入りの文の数> <正しい文の数> <種> <出力>
   学習と同じ作り方だが、別の種でまちがいを入れるので、同じまちがい文は（ほとんど）出てこない"""
import sys,random,json
sys.argv=[sys.argv[0],'x']+sys.argv[1:]
from gem_data import *
from mkdet import load,sample
ne,nc,seed,out=int(sys.argv[2]),int(sys.argv[3]),int(sys.argv[4]),sys.argv[5]
det=Det('det70r.pt','dl/hf/typo-70m',1); B=load(); rng=random.Random(seed); random.seed(seed); O=[]
X=[sample(B,rng,1.) for _ in range(ne)]+[sample(B,rng,0.) for _ in range(nc)]
for (g,c,w,E),(off,p) in zip(X,det.run([x[2] for x in X])):
    if len(w)>58: continue
    for a,z,s in regions(w,off,p,.3):
        a,z,r=fix(w,E,a,z)
        if z-a>30 or z<=a: continue
        O.append(dict(u=w,a=a,z=z,gold=r,err=r!=w[a:z],c=round(float(s),4),kind=E[0][4] if E and len(E[0])>4 else ('-' if not E else str(E[0][-1])),src='err' if E else 'ok'))
json.dump(O,open(out,'w'),ensure_ascii=False); print(len(O),'まちがいの場所',sum(o['err'] for o in O),'正しい文につけた印',sum(o['src']=='ok' for o in O))
for o in O[:4]+O[-6:]: print(o)
