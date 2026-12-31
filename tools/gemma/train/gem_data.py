"""Gemma（直し方と問いかけを書く係）の学習データ。
   gem_data.py fix <件数> <種> <検出係.pt> <元フォルダー> <出力>   … 直し方
   gem_data.py ask <種> <出力>                                      … 問いかけ"""
import sys,os,json,random,time,re,pickle,numpy as np,torch,torch.nn as nn,warnings; warnings.filterwarnings('ignore')
import sentencepiece as spm
from kids import *
from region import *
SP=spm.SentencePieceProcessor(model_file='data/gem_tok.model')
A_,Q_,L_,R_,S_,K_=4,5,6,7,8,9; BAND={'低':10,'中':11,'高':12}
enc=lambda s:SP.encode(s)
def fix_prompt(w,a,z): return [2,A_]+enc(w[:a])+[L_]+enc(w[a:z])+[R_]+enc(w[z:])+[S_]
def ask_prompt(band,title,prev,s): return [2,Q_,BAND[band]]+enc(title)+[S_]+enc(prev)+[L_]+enc(s)+[R_]
class Det:
    def __init__(s,pt,src,threads=4):
        from transformers import AutoModelForTokenClassification
        from tokenizers import Tokenizer
        torch.set_num_threads(threads); sd=torch.load(pt); s.m=AutoModelForTokenClassification.from_pretrained(src,attn_implementation='sdpa'); s.m.model.embeddings.tok_embeddings=nn.Embedding(sd['model.embeddings.tok_embeddings.weight'].shape[0],s.m.config.hidden_size); s.m.load_state_dict(sd); s.m.eval(); s.T=Tokenizer.from_file('data/det_tok.json')
    @torch.no_grad()
    def run(s,X,bs=256):
        e=s.T.encode_batch(X); o=[None]*len(X); idx=sorted(range(len(X)),key=lambda i:len(e[i].ids))
        for k in range(0,len(X),bs):
            I=idx[k:k+bs]; L=max(len(e[i].ids) for i in I); t=torch.full((len(I),L),3)
            for j,i in enumerate(I): t[j,:len(e[i].ids)]=torch.tensor(e[i].ids)
            with torch.autocast('cpu',torch.bfloat16): lo=s.m(input_ids=t,attention_mask=(t!=3).long()).logits
            p=(1-lo.float().softmax(-1)[...,0]).numpy()
            for j,i in enumerate(I): o[i]=(e[i].offsets,p[j,:len(e[i].ids)])
        return o
def save(path,D):
    ids=[];ws=[];of=[0]
    for p,t,cw in D: ids+=p+t; ws+=[cw]*len(p)+[2]*len(t); of.append(len(ids))
    np.savez(path,ids=np.array(ids,np.uint16),ws=np.array(ws,np.uint8),of=np.array(of,np.int64)); print(path,len(D),'件 平均',round(len(ids)/len(D),1),'語')
if __name__=='__main__':
    t0=time.time()
    if sys.argv[1]=='fix':
        from mkdet import load,sample
        N,seed=int(sys.argv[2]),int(sys.argv[3]); det=Det(sys.argv[4],sys.argv[5]); B=load(); rng=random.Random(seed); random.seed(seed); D=[]; st=[0]*5
        for k in range(0,N,4000):
            X=[sample(B,rng,.72) for _ in range(4000)]
            for (g,c,w,E),(off,p) in zip(X,det.run([x[2] for x in X])):
                if len(w)>70: continue
                th=rng.choice([.1,.2,.35,.5]); RS=regions(w,off,p,th); used=[]
                for a,z,_ in RS:
                    a,z,r=fix(w,E,a,z)
                    if z-a>30 or z<=a: continue
                    used.append((a,z)); src=w[a:z]; ok=r==src; st[0 if not ok else 1]+=1; D.append((fix_prompt(w,a,z),([K_] if ok else enc(r))+[1],0))
                for a,b,r_,t in E:        # 検出係が見のがした誤りも、半分は教える
                    if rng.random()<.5 and not any(x<=a and b<=y for x,y in used):
                        B_=bounds(w); a2=max([x for x in B_ if x<=max(0,a-(a==b))]); z2=min([x for x in B_ if x>=max(b,a+1)] or [len(w)])
                        while z2>max(b,a+1) and w[z2-1] in END: z2-=1
                        a2,z2,r=fix(w,E,a2,z2)
                        if 0<z2-a2<=30: st[2]+=1; D.append((fix_prompt(w,a2,z2),enc(r)+[1],0)); used.append((a2,z2))
                if rng.random()<.22:      # 正しいところに印が付いたとき
                    B_=bounds(w); i=rng.randrange(len(B_)-1); a2,z2=B_[i],B_[min(len(B_)-1,i+rng.choice([1,1,2]))]
                    while z2>a2+1 and w[z2-1] in END: z2-=1
                    a3,z3,r=fix(w,E,a2,z2)
                    if r==w[a3:z3] and not any(x<z3 and a3<y for x,y in used): st[3]+=1; D.append((fix_prompt(w,a3,z3),[K_,1],0))
        # まちがえて印がつきやすい、正しい文（mkneg.py）。印がついても「直さない」と答えることを教える
        N_=[l.strip() for l in open('data/det_neg.txt')] if os.path.exists('data/det_neg.txt') else []; rng.shuffle(N_)
        for w in N_[:22000]:
            if len(w)>70: continue
            B_=bounds(w); i=rng.randrange(len(B_)-1); a2,z2=B_[i],B_[min(len(B_)-1,i+rng.choice([1,1,2]))]
            while z2>a2+1 and w[z2-1] in END: z2-=1
            st[4]+=1; D.append((fix_prompt(w,a2,z2),[K_,1],0))
        rng.shuffle(D); print('誤りを当てた',st[0],'まちがって付けた',st[1],'見のがしを補った',st[2],'正しい所',st[3],'まぎらわしい正しい文',st[4],round(time.time()-t0),'s'); save(sys.argv[6],D)
        for p,t,_ in D[:12]: print('  ',SP.decode([x for x in p if x>18]) if 0 else ''.join(SP.id_to_piece(x) for x in p[1:]).replace('<unused2>','⟨').replace('<unused3>','⟩').replace('<unused0>','').replace('<unused4>',' → ')+('[OK]' if t[0]==K_ else SP.decode(t[:-1])))
    else:
        from qtemplates import make
        rng=random.Random(int(sys.argv[2])); D=[]; n=[0,0,0]
        bad=re.compile(r'[A-Za-z]|教えてください|書いてみ|もう少し|具体的')
        def good(q): return 7<=len(q)<=36 and q.endswith('？') and q.count('？')<=2 and not bad.search(q)
        # 作文つき（教師役）
        for l in open('data/essays_raw.jsonl'):
            d=json.loads(l)
            if '作文：' not in d['o'] or '問い：' not in d['o']: continue
            b,q=d['o'].split('作文：')[1].split('問い：')[:2]; S=[x.strip() for x in b.split('\n') if x.strip()]; band='低' if d['g']<=2 else '中' if d['g']<=4 else '高'
            for x in q.split('\n'):
                if '｜' not in x: continue
                a,c=x.split('｜',1); a=a.strip(); a=a[1:-1] if a.startswith('「') and a.endswith('」') and a not in S else a; c=c.strip().strip('「」')
                if a in S and good(c):
                    i=S.index(a); prev=S[i-1] if i else ''; 
                    for _ in range(3):
                        g=d['g']; z=lambda t:''.join(to_grade(morphs(t),g,rng)) if t else ''
                        D.append((ask_prompt(band,d['t'] if rng.random()<.8 else '',z(prev) if rng.random()<.8 else '',z(a)),enc(z(c))+[1],1)); n[0]+=1
        # 人が書いた手本（data-src/asks.tsv）
        TI=[json.loads(l)['t'] for l in open('data/essays_raw.jsonl')]; H=[l.rstrip('\n').split('\t') for l in open(os.environ.get('ASKS','data/asks.tsv'))]; h=0
        for b,x,q in H:
            assert good(q),q
            for k in range(12):
                g={'低':rng.choice([1,2]),'中':rng.choice([3,4]),'高':rng.choice([5,6])}[b]; z=(lambda t:t) if k<5 else (lambda t:''.join(to_grade(morphs(t),g,rng)))
                D.append((ask_prompt(b,rng.choice(TI) if rng.random()<.25 else '','',z(x)),enc(z(q))+[1],1)); h+=1
        # 題名と、前の文を見てたずねる手本（data-src/asks-context.tsv）
        for l in open(os.environ.get('ASKS_CONTEXT','data/asks-context.tsv')):
            b,t,pv,x,q=l.rstrip('\n').split('\t'); assert good(q),q
            for k in range(14):
                g={'低':rng.choice([1,2]),'中':rng.choice([3,4]),'高':rng.choice([5,6])}[b]; z=(lambda t:t) if k<6 else (lambda t:''.join(to_grade(morphs(t),g,rng)))
                D.append((ask_prompt(b,z(t),z(pv),z(x)),enc(z(q))+[1],1)); h+=1
        # 1 文だけ（教師役）
        try: Tq=[json.loads(l) for l in open('data/q_teacher.jsonl')]
        except FileNotFoundError: Tq=[]
        for d in Tq:
            if good(d['q']):
                g={'低':2,'中':4,'高':6}[d['b']]
                for _ in range(2): D.append((ask_prompt(d['b'],'','',d['s']),enc(''.join(to_grade(morphs(d['q']),g,rng)))+[1],1)); n[1]+=1
        # 型から作ったもの
        E=[morphs(s) for s in json.load(open('data/essay_sents.json'))]; C=pickle.load(open('data/clean.pkl','rb')); rng.shuffle(C)
        from gen_q_filter import okay
        C=[ms for k,ms in C if k in('sp','s','tp','t') and okay(ms)][:9000]; print('型をあてる文',len(C),[''.join(m[0] for m in ms) for ms in C[:12]])
        E+=[morphs(x) for _,x,_ in H]
        for ms in E*5+C:
            band=rng.choice('低中中高高'); g={'低':rng.choice([1,2]),'中':rng.choice([3,4]),'高':rng.choice([5,6])}[band]; c=make(ms,band,rng)
            if not c: continue
            q,_=rng.choice(c); D.append((ask_prompt(band,'','',''.join(to_grade(ms,g,rng))),enc(''.join(to_grade(morphs(q),g,rng)))+[1],1)); n[2]+=1
        rng.shuffle(D); print('作文つき',n[0],'人の手本',h,'1文',n[1],'型',n[2]); save(sys.argv[3],D)
        for p,t,_ in D[:14]: print('  ',''.join(SP.id_to_piece(x) for x in p[2:]).replace('<unused2>','⟨').replace('<unused3>','⟩').replace('<unused4>','／').replace('<unused6>','低 ').replace('<unused7>','中 ').replace('<unused8>','高 '),'→',SP.decode(t[:-1]))
