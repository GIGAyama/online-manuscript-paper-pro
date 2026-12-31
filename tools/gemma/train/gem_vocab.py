"""Gemma の語彙（262,144 語）を、日本語の作文に要るものだけに絞る。
   絞った語を組み立てる途中の語（BPE の中間）も残すので、切り方は元とほとんど変わらない。"""
import sys,json,re,random,collections,time,warnings; warnings.filterwarnings('ignore')
import sentencepiece as spm
from sentencepiece import sentencepiece_model_pb2 as pb
sys.argv=[sys.argv[0]]+sys.argv[1:]
from mkdet import load,sample
from kids import *
N=int(sys.argv[1]); MIN=int(sys.argv[2])
P=pb.ModelProto(); P.ParseFromString(open('tokenizer_gemma3.model','rb').read()); sp=spm.SentencePieceProcessor(model_file='tokenizer_gemma3.model')
V=[p.piece for p in P.pieces]; ix={p:i for i,p in enumerate(V)}; print('元',len(V),[ (i,V[i]) for i in (0,1,2,3,4,5,6,7,105,106,107)])
B=load(); rng=random.Random(5); random.seed(5); c=collections.Counter(); t0=time.time(); full=0
X=[]
for i in range(N):
    g,r,w,E=sample(B,rng,.5); X.append(w); X.append(r)
try:
    for l in open('data/q_texts.txt'): X+= [l.strip()]*3
except FileNotFoundError: pass
for e in sp.encode(X): c.update(e)
SPEC=[0,1,2,3]+[ix[f'<unused{i}>'] for i in range(12)]+[105,106,107]
keep=set(SPEC); byt=[i for i,p in enumerate(P.pieces) if p.type==6]; keep|=set(byt)
for i,p in enumerate(V):
    if P.pieces[i].type!=1: continue
    if len(p)==1 and (KANA.match(p) or 'ァ'<=p<='ヶ' or p in GRADE or p in '。、！？「」『』・ー〜（）…―▁　0123456789０１２３４５６７８９々' or ('!'<=p<='~') or c[i]>=2): keep.add(i)
    elif c[i]>=MIN and '▁' not in p: keep.add(i)
# 中間の語を足す
sc=[p.score for p in P.pieces]
def chain(p):
    s=list(p); out=[]
    while len(s)>1:
        b=None
        for k in range(len(s)-1):
            q=s[k]+s[k+1]; j=ix.get(q)
            if j is not None and P.pieces[j].type==1 and (b is None or sc[j]>b[0]): b=(sc[j],k,j)
        if b is None: break
        _,k,j=b; s[k:k+2]=[V[j]]; out.append(j)
    return out,len(s)==1
add=set(); bad=0
for i in list(keep):
    if P.pieces[i].type==1 and len(V[i])>1:
        o,ok=chain(V[i]); add|=set(o); bad+=not ok
print('残す',len(keep),'途中の語',len(add-keep),'組み立てられない',bad); keep|=add
order=[0,1,2,3]+[i for i in SPEC[4:]]+byt+sorted(i for i in keep if i not in set(SPEC) and i not in set(byt)); assert len(order)==len(set(order))
Q=pb.ModelProto(); Q.CopyFrom(P); del Q.pieces[:]
for i in order: Q.pieces.add().CopyFrom(P.pieces[i])
open('data/gem_tok.model','wb').write(Q.SerializeToString()); json.dump(order,open('data/gem_keep.json','w'))
s2=spm.SentencePieceProcessor(model_file='data/gem_tok.model'); print('語彙',s2.vocab_size(),{k:s2.piece_to_id(k) for k in ('<bos>','<eos>','<unused0>','<unused5>','<end_of_turn>','\n')},round(time.time()-t0),'s')
T=X[:20000]; a=sum(map(len,sp.encode(T))); b=sum(map(len,s2.encode(T))); by=sum(sum(1 for z in e if 19<=z<19+256) for e in s2.encode(T)); print('長さの変化',round(b/a,4),'1語あたり',round(sum(map(len,T))/b,2),'字  バイトに落ちた語',by)
for s in ('ぼくわ、きのうがっこうえいきました。','先生に聞いいたら、くわしく教えてくれました。'): print(s2.encode(s,out_type=str))
