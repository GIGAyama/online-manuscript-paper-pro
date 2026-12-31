"""検出係の追加学習。語彙を絞った ModernBERT-Ja 誤字検出モデルを、子どもの作文の誤りに合わせて学習し直す。
   det_train.py <元モデル> <学習データ...> --out <保存先> --min <分> [--qat]"""
import sys,json,time,math,argparse,collections,numpy as np,torch,torch.nn as nn,torch.nn.functional as F,random,os
from transformers import AutoModelForTokenClassification
from tokenizers import Tokenizer
ap=argparse.ArgumentParser(); ap.add_argument('src'); ap.add_argument('data',nargs='+'); ap.add_argument('--out',required=True); ap.add_argument('--min',type=float,default=10); ap.add_argument('--lr',type=float,default=1.2e-4); ap.add_argument('--bs',type=int,default=128); ap.add_argument('--qat',action='store_true'); ap.add_argument('--threads',type=int,default=4); ap.add_argument('--resume'); ap.add_argument('--start',type=int,default=0)
A=ap.parse_args(); torch.set_num_threads(A.threads); torch.manual_seed(0)
keep=json.load(open('data/det_keep.json'))
m=AutoModelForTokenClassification.from_pretrained(A.src,attn_implementation='sdpa')
E=m.model.embeddings.tok_embeddings; w=E.weight.data[torch.tensor(keep)].clone(); ne=nn.Embedding(len(keep),w.shape[1],padding_idx=None); ne.weight.data=w; m.model.embeddings.tok_embeddings=ne; m.config.vocab_size=len(keep)
if A.resume: m.load_state_dict(torch.load(A.resume))
m.float().train()
def fq(w):      # Q4_0 と同じ丸め（32 個ごと）。逆伝播はそのまま通す
    s=w.shape; x=w.reshape(-1,32); i=x.abs().argmax(1,keepdim=True); mx=x.gather(1,i); d=mx/-8; q=torch.where(d==0,torch.zeros_like(x),(x/d+8.5).floor().clamp(0,15)-8)*d
    return w+(q.reshape(s)-w).detach()
class FQ(nn.Module):
    def forward(s,w): return fq(w)
if A.qat:
    import torch.nn.utils.parametrize as P
    for n,x in m.named_modules():
        if isinstance(x,nn.Embedding) or (isinstance(x,nn.Linear) and x.weight.shape[1]%32==0): P.register_parametrization(x,'weight',FQ())
T=Tokenizer.from_file('data/det_tok.json')
ev=[l.rstrip('\n').split('\t') for l in open('eval/err.tsv')]; ok=[l.rstrip('\n').split('\t') for l in open('eval/ok.tsv')]
def probs(X):
    m.eval(); o=[]
    with torch.no_grad(),torch.autocast('cpu',torch.bfloat16):
        for i in range(0,len(X),64):
            e=[T.encode(x).ids for x in X[i:i+64]]; L=max(map(len,e)); t=torch.full((len(e),L),3); 
            for j,z in enumerate(e): t[j,:len(z)]=torch.tensor(z)
            p=1-m(input_ids=t,attention_mask=(t!=3).long()).logits.float().softmax(-1)[...,0]; p=p*(t!=3); o+=p.max(1).values.tolist()
    m.train(); return o
def evaluate():
    a,b,c=probs([x[2] for x in ev]),probs([x[1] for x in ok]),probs([x[3] for x in ev])
    r=[]
    for th in (.3,.5,.7,.9): r.append(f'{th}: 検出{sum(x>th for x in a)}/{len(a)} 誤検出{sum(x>th for x in b)}/{len(b)}+{sum(x>th for x in c)}/{len(c)}')
    return ' | '.join(r)
D=[np.load(f) for f in A.data]
ids=np.concatenate([d['ids'] for d in D]).astype(np.int64); ys=np.concatenate([d['ys'] for d in D]).astype(np.int64); of=[]; o=0
for d in D: of.append(np.stack([d['of'][:-1]+o,d['of'][1:]+o],1)); o+=len(d['ids'])
of=np.concatenate(of); n=len(of); print('件数',n,'語彙',len(keep),'パラメータ',round(sum(p.numel() for p in m.parameters())/1e6,1),'M',flush=True); print('学習前',evaluate(),flush=True)
rng=np.random.default_rng(A.start); perm=rng.permutation(n)
dec=[p for k,p in m.named_parameters() if p.dim()>1]; nod=[p for k,p in m.named_parameters() if p.dim()<=1]
opt=torch.optim.AdamW([{'params':dec,'weight_decay':.01},{'params':nod,'weight_decay':0}],lr=A.lr,betas=(.9,.98)); t0=time.time(); tot=A.min*60; st=0; al=0; cur=0; pool=[]; last=t0
W=torch.ones(9)
while time.time()-t0<tot:
    if not pool:
        if cur+8192>n: perm=rng.permutation(n); cur=0
        c=perm[cur:cur+8192]; cur+=8192; c=c[np.argsort(of[c,1]-of[c,0])]; pool=[c[i:i+A.bs] for i in range(0,len(c),A.bs)]; rng.shuffle(pool)
    c=pool.pop(); L=int((of[c,1]-of[c,0]).max()); t=np.full((len(c),L),3); y=np.full((len(c),L),-100)
    for j,k in enumerate(c): a,b=of[k]; t[j,:b-a]=ids[a:b]; y[j,:b-a]=ys[a:b]
    t=torch.from_numpy(t); y=torch.from_numpy(y)
    f=(time.time()-t0)/tot; lr=A.lr*min(1,(st+1)/150)*(0.5*(1+math.cos(math.pi*min(1,f)))*.95+.05)
    for g in opt.param_groups: g['lr']=lr
    with torch.autocast('cpu',torch.bfloat16): lo=m(input_ids=t,attention_mask=(t!=3).long()).logits
    loss=F.cross_entropy(lo.float().view(-1,9),y.view(-1),weight=W,ignore_index=-100); opt.zero_grad(set_to_none=True); loss.backward(); torch.nn.utils.clip_grad_norm_(m.parameters(),1.0); opt.step(); al=.98*al+.02*loss.item() if st else loss.item(); st+=1
    if time.time()-last>max(60,tot/8): last=time.time(); print(f'{(last-t0)/60:.1f}分 step{st} {st*A.bs/(last-t0):.0f}文/s loss{al:.4f}',evaluate(),flush=True)
print('最後',st,evaluate(),flush=True)
if A.qat:
    for x in m.modules():
        if P.is_parametrized(x): P.remove_parametrizations(x,'weight',leave_parametrized=False)
torch.save(m.state_dict(),A.out)
