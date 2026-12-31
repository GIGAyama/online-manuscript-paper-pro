"""検出係（ModernBERT-Ja）用の学習データを作る。 mkdet.py vocab  → 語彙を絞る / mkdet.py data <件数> <種> <出力> → 学習データ"""
import sys,json,pickle,random,re,collections,time,numpy as np,warnings; warnings.filterwarnings('ignore')
from tokenizers import Tokenizer
from kids import *
SRC='dl/hf/typo-30m/tokenizer.json'
ONO='ばしゃばしゃ どきどき わくわく ふわふわ ぴかぴか きらきら ざらざら つるつる ぬるぬる ごつごつ がたがた がたんごとん ころころ ごろごろ ぴょんぴょん ぶんぶん ぐるぐる にこにこ にやにや げらげら くすくす しくしく わんわん ぽろぽろ ぽたぽた ざあざあ しとしと ぱらぱら びゅうびゅう ひゅうひゅう そよそよ ごうごう ぱちぱち もくもく めらめら じゅうじゅう ぐつぐつ ことこと さくさく もぐもぐ ぱくぱく ごくごく むしゃむしゃ とことこ よちよち てくてく のろのろ すたすた ばたばた どたどた こそこそ ひそひそ がやがや ざわざわ きゃあきゃあ しいん きいん ぽかん ぴたっ さっ ぱっ どん ばん ごくり ぽつん どっ ふわっ ぎゅっ ぐっ すうっ ふうっ はあはあ ぜえぜえ ぶるぶる ぞくぞく ひりひり ずきずき むずむず もやもや うきうき るんるん ゆらゆら ぷかぷか すいすい ちゃぷちゃぷ じゃぶじゃぶ ぺこぺこ ぺろぺろ ぐんぐん にょきにょき ぽつりぽつり とぎれとぎれ どしんどしん がさがさ かさかさ みいんみいん りんりん ちりんちりん がらがら がしゃん ぴいっ どかん'.split()
WHO='ぼく わたし 弟 妹 兄 姉 お母さん お父さん 先生 友だち おじいちゃん おばあちゃん けんくん ゆいちゃん はるとくん みんな'.split()
def load():
    C=pickle.load(open('data/clean.pkl','rb')); B=collections.defaultdict(list)
    for k,ms in C: B[k[0]].append(ms)
    try: B['e']=pickle.load(open('data/essay_sents.pkl','rb'))
    except Exception: pass
    return B
def tweak(ms,rng):
    """子どもの作文に合わせて、三人称を身近な人に、ときどき様子をあらわす言葉や会話を足す"""
    if ms and ms[0][0] in('彼','彼女','トム','メアリー','メアリ') : 
        w=rng.choice(WHO); ms=morphs(w)+list(ms[1:])
    if rng.random()<.07:
        v=[i for i,m in enumerate(ms) if m[2]=='動詞' and i and ms[i-1][2]=='助詞' and m[3]=='一般']
        if v: i=rng.choice(v); o=rng.choice(ONO); ms=ms[:i]+[(o+rng.choice(['と','']) if not o.endswith(('ん','っ','り')) else o+'と','','副詞','','','','','')]+ms[i:]
    if rng.random()<.05 and ms[-1][0]=='。':
        q=rng.choice([('「','。」'),('「','！」'),('「','」')]); tail=rng.choice(['と言いました。','と言った。','と、さけびました。','と思いました。'])
        ms=[(q[0],'','補助記号','','','','','')]+ms[:-1]+[(q[1],'','補助記号','','','','','')]+morphs(tail)
    if rng.random()<.12: ms=[m for m in ms if m[0]!='、']
    return ms
MIX=[('e',.12),('s',.34),('t',.22),('a',.24)]
def sample(B,rng,perr=.5):
    ks=[(k,w) for k,w in MIX if B.get(k)]
    while True:
        ms=rng.choice(B[rng.choices([k for k,_ in ks],[w for _,w in ks])[0]])
        if len(ms)>3: break
    ms=tweak(ms,rng); g=rng.choice([1,2,2,3,3,4,4,5,5,6,6]); ime=rng.random()<(0,.1,.2,.35,.45,.55,.6)[g]
    su=[x[0] for x in ms] if ime else to_grade(ms,g,rng); s=Sent(su,ms)
    if rng.random()<perr: w,E=corrupt(s,g,rng,ime=ime)
    else: w,E=s.t,[]
    return g,s.t,w,E
def sub(a,b):   # a が b の部分列か
    it=iter(b); return all(c in it for c in a)
def lab(w,r,t):
    if t=='bun': return 8
    if len(r)>len(w) and sub(w,r): return 1
    if len(w)>len(r) and sub(r,w): return 2 if len(w)-len(r)==1 else 3
    if len(w)==len(r) and sorted(w)==sorted(r): return 7
    if KJ.search(w+r): return 4
    return 6
def labels(off,w,E):
    y=[0]*len(off)
    for a,b,r,t in E:
        l=lab(w[a:b],r,t)
        lo,hi=(a,b) if b>a else (max(0,a-1),a+1)
        for i,(p,q) in enumerate(off):
            if q>p and p<hi and q>lo: y[i]=l
    return y
if __name__=='__main__':
    B=load(); print({k:len(v) for k,v in B.items()}); t0=time.time()
    if sys.argv[1]=='vocab':
        rng=random.Random(1); random.seed(1); T=Tokenizer.from_file(SRC); J=json.load(open(SRC)); V=J['model']['vocab']; c=collections.Counter(); N=int(sys.argv[2])
        for i in range(N//2000):
            X=[sample(B,rng,.4) for _ in range(2000)]
            for e in T.encode_batch([x[2] for x in X]): c.update(e.ids)
        jo=set('亜哀挨愛曖悪握圧扱宛嵐安案暗')|{x for x in GRADE}
        keep=[]; mn=int(sys.argv[3])
        for i,(p,s) in enumerate(V):
            q=p
            if i<20 and i<7: keep.append(i)
            elif re.fullmatch(r'<0x[0-9A-F]{2}>',p): keep.append(i)
            elif len(q)==1 and (KANA.match(q) or 'ァ'<=q<='ヶ' or q in GRADE or q in '。、！？「」『』・ー〜（）…―　 0123456789０１２３４５６７８９々' or c[i]>=2): keep.append(i)
            elif c[i]>=mn and '▁' not in p: keep.append(i)
        tot=sum(c.values()); kk=set(keep); print('語彙',len(V),'→',len(keep),'残した語が占める割合',round(sum(n for i,n in c.items() if i in kk)/tot,5),round(time.time()-t0),'s')
        J['model']['vocab']=[V[i] for i in keep]; J['model']['unk_id']=0
        J['added_tokens']=[dict(a,id=keep.index(a['id'])) for a in J['added_tokens'] if a['id'] in kk]
        J['pre_tokenizer']=None; J['decoder']=None; J['post_processor']['single'][0]; 
        json.dump(J,open('data/det_tok.json','w'),ensure_ascii=False); json.dump(keep,open('data/det_keep.json','w'))
        T2=Tokenizer.from_file('data/det_tok.json')
        for s in ('きょう、ぼくわがっこうでどっじぼうるをしました。','自由研きゅうで、氷のじっけんをしました。','鬱陶しい'): e=T2.encode(s); print(e.tokens,e.ids[:4])
    else:
        N=int(sys.argv[2]); seed=int(sys.argv[3]); rng=random.Random(seed); random.seed(seed); T=Tokenizer.from_file('data/det_tok.json')
        ids=[];ys=[];of=[0]
        for i in range(0,N,2000):
            X=[sample(B,rng) for _ in range(2000)]
            for x,e in zip(X,T.encode_batch([x[2] for x in X])):
                if len(e.ids)>64: continue
                ids+=e.ids; ys+=labels(e.offsets,x[2],x[3]); of.append(len(ids))
        np.savez(sys.argv[4],ids=np.array(ids,np.uint16),ys=np.array(ys,np.uint8),of=np.array(of,np.int64)); print('件数',len(of)-1,'平均の長さ',round(len(ids)/(len(of)-1),1),round(time.time()-t0),'s')
