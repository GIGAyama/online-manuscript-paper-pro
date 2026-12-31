"""Gemma 3 270M を「直し方」と「問いかけ」だけに絞って学習する。
   gem_train.py --fix a.npz,b.npz --ask c.npz --out x.pt --min 60 [--layers 0,1,2,...] [--resume y.pt] [--qat-from .6]"""
import argparse,json,time,math,os,sys,random,numpy as np
from gemma import *
import sentencepiece as spm
ap=argparse.ArgumentParser(); A=ap.add_argument
A('--fix',required=True); A('--ask',required=True); A('--out',required=True); A('--min',type=float,default=30); A('--layers',default=''); A('--resume'); A('--qat-from',type=float,default=.6); A('--lr',type=float,default=1.5e-4); A('--tok',type=int,default=2600); A('--ratio',type=float,default=.72); A('--threads',type=int,default=4); A('--seed',type=int,default=0); a=ap.parse_args()
torch.set_num_threads(a.threads); torch.manual_seed(a.seed); keep=json.load(open('data/gem_keep.json')); SP=spm.SentencePieceProcessor(model_file='data/gem_tok.model')
def base():
    m=load_orbax(os.path.abspath('ckpt/gemma3-270m-it'),'gemma3-270m',torch.float32); E=m.emb.weight.data; w=E[torch.tensor(keep)].clone()
    ref=['【','】','「','」','→','○','小','中','高']      # 印に使う語は、意味の近い語の埋めこみから始める
    full=spm.SentencePieceProcessor(model_file='tokenizer_gemma3.model')
    for i,r in enumerate(ref): w[4+i]=E[full.piece_to_id(r)]*1.0+torch.randn(640)*E.std()*.1
    m.emb=nn.Embedding(len(keep),640); m.emb.weight.data=w; m.c.vocab=len(keep); return m
def cut(m,L):
    g=[i for i,k in enumerate(L) if m.c.is_global(k)]; m.blocks=nn.ModuleList([m.blocks[k] for k in L]); m.c=Config(**{**m.c.__dict__,'layers':len(L),'globals':tuple(g)}); return m
L=[int(x) for x in a.layers.split(',')] if a.layers else list(range(18)); m=cut(base(),L)
if a.resume: m.load_state_dict(torch.load(a.resume)['sd'])
m.train(); print('層',len(L),'語彙',m.c.vocab,'パラメータ',round(sum(p.numel() for p in m.parameters())/1e6,1),'M',flush=True)
def fq(w):
    s=w.shape; x=w.detach().reshape(-1,32); mx=x.amax(1,keepdim=True); mn=x.amin(1,keepdim=True); v=torch.where(-mn>mx,mn,mx); d=v/-8; q=(x*torch.where(d==0,0,1/d)+8.5).trunc_().clamp_(0,15).sub_(8).mul_(d); return w+(q.reshape(s)-w.detach())
class FQ(nn.Module):
    def forward(s,w): return fq(w)
import torch.nn.utils.parametrize as P
def qat_on():
    for n,x in m.named_modules():
        if isinstance(x,(nn.Linear,nn.Embedding)): P.register_parametrization(x,'weight',FQ())
def load(fs):
    D=[np.load(f) for f in fs.split(',')]; o=0; of=[]
    for d in D: of.append(np.stack([d['of'][:-1]+o,d['of'][1:]+o],1)); o+=len(d['ids'])
    return np.concatenate([d['ids'] for d in D]).astype(np.int64),np.concatenate([d['ws'] for d in D]),np.concatenate(of)
DS={'fix':load(a.fix),'ask':load(a.ask)}; VAL={k:v[2][-400:] for k,v in DS.items()}; TR={k:v[2][:-400] for k,v in DS.items()}; print({k:len(v) for k,v in TR.items()},flush=True)
rng=np.random.default_rng(a.seed); pools={k:[] for k in DS}; perm={k:None for k in DS}; cur={k:0 for k in DS}
def batch(k,rows=None):
    ids,ws,_=DS[k]
    if rows is None:
        if not pools[k]:
            n=len(TR[k])
            if perm[k] is None or cur[k]+4096>n: perm[k]=rng.permutation(n); cur[k]=0
            c=TR[k][perm[k][cur[k]:cur[k]+4096]]; cur[k]+=4096; c=c[np.argsort(c[:,1]-c[:,0])]; i=0
            while i<len(c):
                j=i; 
                while j<len(c) and (j-i+1)*((c[j,1]-c[j,0]+3)//4*4)<=a.tok: j+=1
                j=max(j,i+1); pools[k].append(c[i:j]); i=j
            rng.shuffle(pools[k])
        rows=pools[k].pop()
    T=int((rows[:,1]-rows[:,0]).max()); T=(T+3)//4*4; t=np.zeros((len(rows),T),np.int64); w=np.zeros((len(rows),T),np.float32)
    for j,(x,y) in enumerate(rows): t[j,:y-x]=ids[x:y]; w[j,:y-x]=np.array([0,.08,1.])[ws[x:y]]
    return torch.from_numpy(t),torch.from_numpy(w)
def lossf(t,w):
    with torch.autocast('cpu',torch.bfloat16):
        # 形がまちまちだと、計算の下ごしらえの控えがたまってメモリがあふれる。長さを 4 の倍数、答えの数を 256 の倍数にそろえる
        h=m.hidden(t); h=h[:,:-1].flatten(0,1); y=t[:,1:].flatten(); w=w[:,1:].flatten(); s=w.nonzero()[:,0]; n=len(s); s=torch.cat([s,s[:1].expand(-n%256)]); lg=m.logits(h[s]); w=w[s].clone(); w[n:]=0
    l=F.cross_entropy(lg.float(),y[s],reduction='none'); return (l*w).sum()/w.sum()
@torch.no_grad()
def val():
    m.eval(); r={}
    for k,v in VAL.items():
        v=v[np.argsort(v[:,1]-v[:,0])]; r[k]=round(sum(lossf(*batch(k,v[i:i+50])).item() for i in range(0,len(v),50))/8,4)
    m.train(); return r
def show(n=6):
    m.eval(); out=[]
    for k in ('fix','ask'):
        ids,ws,_=DS[k]; R=VAL[k][:n]; pr=[ids[x:y][ws[x:y]<2].tolist() for x,y in R]; g=generate(m,pr,24,eos=(1,))
        for (x,y),p,o in zip(R,pr,g): out.append(f'    {"".join(SP.id_to_piece(q) for q in p[1:])} → {SP.decode(o)}   ［手本 {SP.decode(ids[x:y][ws[x:y]==2].tolist())}］')
    m.train(); print('\n'.join(out),flush=True)
opt=torch.optim.AdamW([{'params':[p for p in m.parameters() if p.dim()>1],'weight_decay':.01},{'params':[p for p in m.parameters() if p.dim()<2],'weight_decay':0.}],lr=a.lr,betas=(.9,.98),fused=True)
rss=lambda:int(next(l for l in open('/proc/self/status') if l.startswith('VmRSS')).split()[1])//1024
t0=time.time(); tot=a.min*60; st=0; al={'fix':0,'ask':0}; tk=0; last=t0; q=False
if a.qat_from<=0: qat_on(); q=True
while time.time()-t0<tot:
    f=(time.time()-t0)/tot
    if not q and f>=a.qat_from: 
        print('ここから 4bit を意識した学習',val(),flush=True); ps={id(p):opt.state[p] for p in opt.state}; qat_on(); q=True
        # parametrize すると元の Parameter が original に移る（同じ物）ので、optimizer はそのまま使える
    k='fix' if rng.random()<a.ratio else 'ask'; t,w=batch(k); lr=a.lr*min(1,(st+1)/80)*(.5*(1+math.cos(math.pi*f))*.96+.04)
    for g in opt.param_groups: g['lr']=lr
    l=lossf(t,w); opt.zero_grad(set_to_none=True); l.backward(); torch.nn.utils.clip_grad_norm_(m.parameters(),1.0); opt.step(); st+=1; tk+=t.numel(); al[k]=.97*al[k]+.03*l.item() if al[k] else l.item()
    if time.time()-last>max(90,tot/10): last=time.time(); print(f'{(last-t0)/60:.1f}分 step{st} {tk/(last-t0):.0f}語/s',{k:round(v,4) for k,v in al.items()},'検証',val(),f'メモリ {rss()}MB',flush=True); torch.save({'sd':{k.replace('parametrizations.','').replace('.original',''):v for k,v in m.state_dict().items()},'cfg':m.c.__dict__,'layers':L},a.out+'.途中')
print('最後',st,val(),flush=True); show()
if q:
    for x in m.modules():
        if P.is_parametrized(x): P.remove_parametrizations(x,'weight',leave_parametrized=False)   # もとの（丸める前の）値を残す
torch.save({'sd':m.state_dict(),'cfg':m.c.__dict__,'layers':L},a.out); print('保存',a.out)
