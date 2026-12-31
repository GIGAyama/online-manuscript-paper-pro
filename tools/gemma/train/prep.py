"""文の集まりを形態素に分けて、同音異字の表・漢字の読みの表・です/ます文を作って保存する。"""
import re,json,pickle,collections,math,random,time,sys
import pyarrow.parquet as pq, warnings; warnings.filterwarnings('ignore')
from kids import *
t0=time.time(); rng=random.Random(0)
def ok(s): return 6<=len(s)<=46 and s[-1] in '。！？」' and not re.search(r'[A-Za-zＡ-Ｚａ-ｚ＊※《》〔〕［］\[\]（）()〈〉…―—＝=/／]',s) and s.count('「')==s.count('」')
S=[]
for l in open('corpus/aozora.txt'):
    s=l.strip().lstrip('　')
    if ok(s) and len(s)<=40: S.append(('a',s))
rng.shuffle(S); S=S[:90000]
for l in open('corpus/tanaka.txt'):
    s=l.strip()
    if ok(s): S.append(('t',s))
for c in ('snow_t15','snow_t23'):
    t=pq.read_table(f'dl/snow/{c}.parquet')
    for r in t.to_pylist():
        s=(r['simplified_ja'] or '').strip()
        if ok(s): S.append(('s',s))
seen=set(); S=[x for x in S if not(x[1] in seen or seen.add(x[1]))]
print(len(S),collections.Counter(x[0] for x in S),round(time.time()-t0)); 
M=[(k,morphs(s)) for k,s in S]; print('morph',round(time.time()-t0))
# 漢字ごとの読み（EM）
W2=collections.Counter()
for k,ms in M:
    for m in ms:
        if len(m[0])>=1 and all(KJ.match(c) for c in m[0]) and KANA.match(m[1] or 'x'): W2[(m[0],m[1])]+=1
P=collections.defaultdict(lambda:collections.defaultdict(float))
def splits(n,r):
    if n==1: 
        if 1<=len(r)<=4: yield (r,)
        return
    for l in range(1,5):
        if len(r)-l<n-1: break
        for q in splits(n-1,r[l:]): yield (r[:l],)+q
for it in range(6):
    C=collections.defaultdict(lambda:collections.defaultdict(float))
    for (w,r),n in W2.items():
        if len(w)>4: continue
        sp=list(splits(len(w),r)); 
        if not sp: continue
        if it: 
            ws=[math.prod(P[c].get(x,1e-6) for c,x in zip(w,q)) for q in sp]
        else: ws=[1.0/(1+sum((len(x)-2)**2 for x in q)) for q in sp]
        z=sum(ws) or 1
        for q,v in zip(sp,ws):
            for c,x in zip(w,q): C[c][x]+=v/z*min(n,5)
    P=collections.defaultdict(dict)
    for c,d in C.items():
        z=sum(d.values())+.5
        P[c]={x:v/z for x,v in d.items()}
A={c:{x:math.log(v) for x,v in d.items() if v>.02} for c,d in P.items()}
pickle.dump(A,open('data/align.pkl','wb'))
import kids; kids._al=A
print([ (w,align(w,r)) for w,r in (('将来','しょうらい'),('幼虫','ようちゅう'),('漢字','かんじ'),('選手','せんしゅ'),('研究','けんきゅう'),('学校','がっこう'))])
# 同音異字
N=collections.defaultdict(collections.Counter); V=collections.defaultdict(collections.Counter); nf={}
for k,ms in M:
    for m in ms:
        if not KJ.search(m[0]): continue
        if m[2]=='名詞' and m[3]=='普通名詞' and KANA.match(m[1] or 'x') and re.fullmatch(r'[\u4e00-\u9fff々]+',m[0]): N[m[1]][m[0]]+=1; nf[m[0]]=m[7]
        elif m[2] in('動詞','形容詞') and KJ.match(m[6][0]) and len(re.findall(KJ,m[6]))==1: V[m[6]][m[4]]+=1; nf[m[6]]=m[7]
hn={}
for r,c in N.items():
    top=[w for w,n in c.items() if n>=6 and w not in OKV]
    for w in c:
        alt=[x for x in top if x!=w and nf.get(x)!=nf.get(w) and len(x)==len(w)]
        if alt: hn[w]=sorted(alt,key=lambda x:-c[x])[:6]
rd={}
for v,c in V.items(): rd[v]=(''.join(m[1] for m in morphs(v)),c.most_common(1)[0][0],sum(c.values()))
G=collections.defaultdict(list)
for v,(r,t,n) in rd.items(): G[(r,t,v[1:])].append((v,n))
hv={}
for k,l in G.items():
    if len(l)<2: continue
    for v,n in l:
        alt=[x[0] for x,q in l if x!=v and q>=6 and nf.get(x)!=nf.get(v) and x not in OKV and v not in OKV]
        if alt: hv[v]=alt[:4]
json.dump({'n':hn,'v':hv},open('data/homo.json','w'),ensure_ascii=False)
print('homo',len(hn),len(hv),{k:hn[k] for k in ('機会','以外','会場','家庭','花','使用') if k in hn},{k:hv[k] for k in list(hv)[:14]})
# です・ます にできるものはしておく（元の文も残す）
O=[]; np_=0
for (k,ms),(kk,s) in zip(M,S):
    O.append((k,ms))
    if s[-1]=='。' and '」' not in s[-2:]:
        p=polite(ms)
        if p:
            t=''.join(p)
            if t!=s and rng.random()<.8: O.append((k+'p',morphs(t))); np_+=1
pickle.dump(O,open('data/clean.pkl','wb')); print('保存',len(O),'うち です・ます に直した文',np_,round(time.time()-t0),'s')
for k,ms in rng.sample([o for o in O if o[0].endswith('p')],12): print('  ',''.join(m[0] for m in ms))
