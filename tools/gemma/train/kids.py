"""きれいな文を「その学年の子が書いた文」に近づけ、さらに子どもらしい誤りを入れる。
   入れた場所と直し方が分かっているので、そのまま学習データになる。"""
import json,random,re,pickle,collections,math,sys
from tables import HOMO_VERB,HOMO_NOUN,OKURI,KANA_FIX
KJ=re.compile(r'[\u4e00-\u9fff々]'); KANA=re.compile(r'^[ぁ-んー]+$')
GRADE={c:int(g) for g,s in json.load(open('data/kanji_grade.json')).items() for c in s}
def lv(s): return max([GRADE.get(c,7) for c in s if KJ.match(c)],default=0)
def hira(s): return ''.join(chr(ord(c)-96) if 'ァ'<=c<='ヶ' else c for c in s)
_tk=None
def tk():
    global _tk
    if _tk is None:
        import sudachipy; _tk=sudachipy.Dictionary(dict='core').create()
    return _tk
def morphs(text,mode='C'):
    import sudachipy
    M={'A':sudachipy.SplitMode.A,'B':sudachipy.SplitMode.B,'C':sudachipy.SplitMode.C}[mode]
    out=[]
    for m in tk().tokenize(text,M):
        p=m.part_of_speech(); out.append((m.surface(),hira(m.reading_form()),p[0],p[1],p[4],p[5],m.dictionary_form(),m.normalized_form()))
    return out   # 0表層 1読み 2品詞 3細分類 4活用型 5活用形 6辞書形 7正規形
# ---- です・ます にそろえる
I={'カ':'き','ガ':'ぎ','サ':'し','タ':'ち','ナ':'に','バ':'び','マ':'み','ラ':'り','ワア':'い'}
def polite(ms):
    """文の終わりの述語を です・ます にする。できなければ None"""
    e=len(ms)
    while e and ms[e-1][2] in('補助記号','空白'): e-=1
    if not e: return None
    tail=''.join(m[0] for m in ms[e:]); b=ms[:e]; past=False
    if b[-1][0] in('た','だ') and b[-1][2]=='助動詞' and b[-1][6] in('た',) : past=True; b=b[:-1]
    if not b: return None
    v=b[-1]; h=[m[0] for m in b[:-1]]
    if v[2]=='助動詞' and v[4]=='助動詞-ダ':
        return h+[('でした' if past else 'です')+tail] if (past or v[0]=='だ') else None
    if v[2]=='形容詞' or (v[2]=='助動詞' and v[4].startswith('助動詞-ナイ')):
        return h+[v[0]+('た' if past else '')+'です'+tail] if (past and v[0].endswith('かっ')) or (not past and v[5].startswith('終止')) else None
    if v[2] in('動詞','助動詞') and v[4]:
        d=v[6]; t=v[4]
        if t.startswith('五段'):
            r=I.get(t.split('-')[1].replace('行','')); s=d[:-1]+r if r else None
        elif t.startswith(('上一段','下一段')) or t in('助動詞-レル',): s=d[:-1]
        elif t.startswith('サ行変格'): s=d[:-2]+'し' if d.endswith('する') else None
        elif t.startswith('カ行変格'): s=d[:-2]+('来' if d.endswith('来る') else 'き') if d.endswith(('来る','くる')) else None
        else: s=None
        if s is None or (not past and not v[5].startswith('終止')): return None
        return h+[s+('ました' if past else 'ます')+tail]
    return None
# ---- 漢字ごとの読みの割り当て（交ぜ書き「しょう来」を作るため）
_al=None
def align(w,r):
    """熟語 w の読み r を漢字ごとに分ける。分けられなければ None"""
    global _al
    if _al is None:
        try: _al=pickle.load(open('data/align.pkl','rb'))
        except Exception: _al={}
    n=len(w); best={(0,0):(0.0,None)}
    if not all(KJ.match(c) for c in w): return None
    for i,c in enumerate(w):
        for (a,b),(s,_) in list(best.items()):
            if a!=i: continue
            for l in range(1,5):
                if b+l>len(r): break
                p=_al.get(c,{}).get(r[b:b+l])
                if p is None: continue
                k=(i+1,b+l); v=s+p
                if k not in best or best[k][0]<v: best[k]=(v,(a,b))
    if (n,len(r)) not in best: return None
    out=[]; k=(n,len(r))
    while best[k][1] is not None: p=best[k][1]; out.append(r[p[1]:k[1]]); k=p
    return out[::-1]
def to_grade(ms,g,rng):
    ms=[(m[0],'わたし')+tuple(m[2:]) if m[1]=='わたくし' and m[0]=='私' else (m[0],'わたしたち')+tuple(m[2:]) if m[0]=='私たち' else m for m in ms]
    """学年までに習った漢字だけで書く（ときどき、使えるのに使わない／背のびして使う も混ぜる）"""
    o=[]
    for m in ms:
        s,r=m[0],m[1]; l=lv(s)
        if not l or m[2]=='補助記号' or not r or not KANA.match(r): o.append(s); continue
        keep=(rng.random()<.9) if l<=g else (rng.random()<.06)
        if keep: o.append(s); continue
        ks=[c for c in s if KJ.match(c)]
        if l>g and len(ks)==len(s)>=2 and min(GRADE.get(c,7) for c in ks)<=g and rng.random()<.6:
            a=align(s,r)
            if a: o.append(''.join(c if GRADE.get(c,7)<=g else x for c,x in zip(s,a))); continue
        o.append(r)
    return o
# ---- 誤りを入れる。どれも (開始, 終わり, 置きかえる文字列, 種類) を返す
DK=dict(zip('かきくけこさしすせそたちつてとはひふへほ','がぎぐげござじずぜぞだぢづでどばびぶべぼ')); HD=dict(zip('はひふへほ','ぱぴぷぺぽ'))
UD={v:k for k,v in DK.items()}; UD.update({v:k for k,v in HD.items()})
SM=dict(zip('ゃゅょ','やゆよ')); OROW='おこそとのほもよろをごぞどぼぽょ'; EROW='えけせてねへめれげぜでべぺ'; IROW='きしちにひみりぎじびぴ'
SIM=[ '大太犬','土士','未末','待持特','間問聞','右石','名各','鳥島','牛午','体休','貝見','読続','話語','住注往','複復','積績','則側測','径経','議義','講構','険検験','官管','適敵','券巻','日目','白百','王玉','人入','木本','力刀','千干','天夫','矢失','氷水永','池地','雪雲電','晴時','朝期','線緑','村材林','作昨','住主','坂板','進近','遠園','親新','考老孝','場湯','真直','飲飯','員買','終紙','漢難','様機','席度','席庭','記紀','感惑','徒従','働動','責貴','任仕','担坦','命令','諸緒','密蜜','専博']
SIMK={}
for s in SIM:
    for c in s: SIMK.setdefault(c,set()).update(set(s)-{c})
OKV={'聴く','観る','造る','創る','想う','解る','判る','逢う','遭う','視る','診る','獲る','採る','執る','摂る','訊く','識る','憶える','於く','居る','射る','煎る','要る','臭う','匂う','哭く','啼く','廻る','周る','唄う','謡う','謳う','呑む','喰う','停まる','留まる','泊まる','昇る','上る','下りる','降りる','点く','着ける','付ける','掛ける','架ける','懸ける','賭ける','駆ける','欠ける','描く','画く','皮','川','河','跳ぶ','翔ぶ','踏む','履む','伸びる','延びる','元','下','基','本','様','樣','所','処','町','街','時','刻','丸い','円い','堅い','硬い','柔らかい','軟らかい','良い','善い','好い','哀しい','淋しい','寂しい'}
def load_homo():
    try: return json.load(open('data/homo.json'))
    except Exception: return {'n':{},'v':{}}
HOMO=None
class Sent:
    def __init__(s,surf,ms):
        s.t=''.join(surf); s.m=[]; p=0
        for x,m in zip(surf,ms): s.m.append((p,p+len(x),x,m)); p+=len(x)
def particles(s):   # は・を・へ のまちがい
    c=[]
    for i,(a,b,x,m) in enumerate(s.m):
        if m[2]=='助詞':
            if x=='は': c.append((a,b,'わ','jo'))
            elif x=='を': c.append((a,b,'お','jo')); c.append((a,b,'お','jo'))
            elif x=='へ': c.append((a,b,'え','jo')); c.append((a,b,'え','jo'))
            elif x in('では','には','とは'): c.append((b-1,b,'わ','jo'))
    return c
def longv(s):       # 長音
    c=[]
    for a,b,x,m in s.m:
        if m[2] in('補助記号','助詞') or not re.search('[ぁ-ん]',x): continue
        for i in range(1,len(x)):
            p,q=x[i-1],x[i]
            if q=='う' and p in OROW and not(m[2]=='動詞' and i==len(x)-1) and m[2]!='助動詞': c.append((a+i,a+i+1,'お','cho'))
            elif q=='お' and p in 'おこそとのほもよろごどぼ': c.append((a+i,a+i+1,'う','cho'))
            elif q=='い' and p in EROW and m[2] in('名詞','形状詞','副詞','接尾辞'): c.append((a+i,a+i+1,'え','cho'))
            elif q=='え' and p in EROW and m[2]=='名詞': c.append((a+i,a+i+1,'い','cho'))
            elif q in 'ああいいううええおお' and p==q and m[2]=='名詞': c.append((a+i,a+i+1,'','cho'))
            if q=='う' and p in 'ゅょ' and m[2]=='名詞': c.append((a+i,a+i+1,'','cho'))
    return c
def small(s):       # っ・ゃゅょ
    c=[]
    for i,q in enumerate(s.t):
        if q=='っ' and 0<i<len(s.t)-1:
            c+= [(i,i+1,'','soku')]*3+[(i,i+1,'つ','soku')]
            if re.match('[ぁ-ん]',s.t[i-1]) and i>1 and s.t[i-1] in 'かしたてまいきちり': c.append((i-1,i+1,'っ'+s.t[i-1],'soku'))
        elif q in SM and i: c.append((i,i+1,SM[q],'soku')); c.append((i,i+1,'','soku'))
    for m in re.finditer('(しま|きま|りま|いま|ちま|みま|びま|にま|ぎま|でき)(し)(た)',s.t): c.append((m.start(2),m.end(2),'っし','soku'))
    for m in re.finditer('(です|ます)(。|」|$)',s.t): 
        if s.t[m.start()]=='ま': c.append((m.start(1),m.start(1)+1,'っま','soku'))
    return c
def kanaz(s):       # かなづかい・決まった言い方
    c=[]
    for a,vs in KANA_FIX.items():
        p=s.t.find(a)
        while p>=0:
            for v in vs: c.append((p,p+len(a),v,'kz'))
            p=s.t.find(a,p+1)
    for i,q in enumerate(s.t):
        if q=='づ': c+= [(i,i+1,'ず','kz')]*2
        elif q=='ぢ': c+= [(i,i+1,'じ','kz')]*2
    for a,b,x,m in s.m:
        if x in('まず','必ず','ひとまず','ずつ'): c.append((b-1 if x!='ずつ' else a,b if x!='ずつ' else a+1,'づ','kz'))
        if m[6]=='いう' and x.startswith('い'): c+= [(a,a+1,'ゆ','kz')]*2
    return c
def daku(s):
    c=[]
    for a,b,x,m in s.m:
        if m[2]=='補助記号': continue
        for i,q in enumerate(x):
            h=hira(q); kt=q!=h
            if h in UD: c.append((a+i,a+i+1,chr(ord(UD[h])+96) if kt else UD[h],'daku'))
            elif h in DK and len(x)>1 and i: c.append((a+i,a+i+1,chr(ord(DK[h])+96) if kt else DK[h],'daku')) if random.random()<.3 else None
            if h in 'ばびぶべぼ' : c.append((a+i,a+i+1,(lambda z:chr(ord(z)+96) if kt else z)(HD[UD[h]]),'daku')) if random.random()<.3 else None
    return c
def drop(s):        # 脱字
    c=[]
    for k,(a,b,x,m) in enumerate(s.m):
        if m[2] in('補助記号',): continue
        if m[2] in('助動詞','動詞','形容詞') or (m[2]=='助詞' and m[3]=='接続助詞'):
            for i,q in enumerate(x):
                if re.match('[ぁ-ん]',q) and (a+i)>0: c.append((a+i,a+i+1,'','datsu'))
        elif len(x)>=3 and re.search('[ぁ-んァ-ン]',x):
            for i in range(1,len(x)):
                if re.match('[ぁ-んァ-ンー]',x[i]): c.append((a+i,a+i+1,'','datsu')) if random.random()<.35 else None
        if m[2]=='助詞' and x in('を','に','で','が','と','の') and k+1<len(s.m) and s.m[k+1][3][2] in('動詞','形容詞','名詞') and k and s.m[k-1][3][2] in('名詞','代名詞','接尾辞'):
            if not(x=='の' and s.m[k+1][3][2]!='名詞') and not(x!='の' and s.m[k+1][3][2]=='名詞'): c+= [(a,b,'','jonuke')]*2
    return c
def dup(s):         # 余分な字
    c=[]
    for k,(a,b,x,m) in enumerate(s.m):
        if m[2]=='補助記号': continue
        if m[2]=='助詞' and len(x)==1 and x not in 'やかなねよさ': c+= [(b,b,x,'en')]*2
        for i,q in enumerate(x):
            if re.match('[ぁ-ん]',q) and q!='ー' and (i or len(x)>1): c.append((a+i+1,a+i+1,q,'en'))
        if 2<=len(x)<=4 and re.search('[ぁ-ん]$',x) and m[2] in('助動詞','動詞','名詞'): c.append((b,b,x[-2:],'en'))
    n=len(s.t)
    for m in re.finditer('(ました|でした|ている|ていた|します|したい|んでい|から|ので|けど)',s.t): c.append((m.end(1),m.end(1),m.group(1)[-2:],'en'))
    for _ in range(2):
        i=random.randrange(1,n) if n>1 else 0
        if i and re.match('[ぁ-ん]',s.t[i-1]) and re.match('[ぁ-ん]',s.t[i]): c.append((i,i,random.choice('いうしたてはをにのでなんかとも'),'en'))
    return c
def swap(s):
    c=[]
    for m in re.finditer('[ぁ-んー]{3,}',s.t):
        for i in range(m.start(),m.end()-1):
            if s.t[i]!=s.t[i+1]: c.append((i,i+2,s.t[i+1]+s.t[i],'ten'))
    return c
def okuri(s):
    c=[]
    for a,vs in OKURI.items():
        p=s.t.find(a)
        while p>=0:
            for v in vs: c.append((p,p+len(a),v,'oku'))
            p=s.t.find(a,p+1)
    return c
def kanji(s):
    global HOMO
    if HOMO is None: HOMO=load_homo()
    c=[]
    for a,b,x,m in s.m:
        if not KJ.search(x): continue
        if m[2] in('動詞','形容詞') and m[6] in HOMO_VERB and x[0]==m[6][0]:
            for q in HOMO_VERB[m[6]]: c+= [(a,a+1,q,'kan')]*2
        elif m[2] in('動詞','形容詞') and x and x[0]==m[6][0] and m[6] in HOMO['v']:
            for q in HOMO['v'][m[6]][:4]: c.append((a,a+1,q,'kan'))
        elif m[2] in('名詞','接尾辞','形状詞','副詞','代名詞') :
            if x in HOMO_NOUN:
                for q in HOMO_NOUN[x]: c+= [(a,b,q,'kan')]*2 if q!=x else []
            if x in HOMO['n']:
                for q in HOMO['n'][x][:6]: c.append((a,b,q,'kan'))
        for i,q in enumerate(x):
            if q in SIMK and random.random()<.35: c.append((a+i,a+i+1,random.choice(sorted(SIMK[q])),'kan'))
    for m in re.finditer('(ま)(した|す。|せん)',s.t):
        if random.random()<.12: c.append((m.start(1),m.start(1)+1,'間','kan'))
    return c
def gram(s):        # 活用・言いまわし
    c=[]; t=s.t
    for a,b in (('かった','いかった'),('いのに','いなのに'),('いから','いだから'),('なりました','なったでした'),('べて','べれて'),('ませんでした','ませんした'),('なければ','なけれは'),('なくて','なくて、なくて'),('ことです','たいです'),('ようになり','よになり'),('ように','よに'),('てしまい','てしっまい'),('ている','ってる'),('たのは','たは'),('ことが','とが'),('てもらい','てもらって'),('てきました','てきしました'),('ていきました','ていっきました'),('られた','れた'),('られました','れました'),('られません','れません')):
        p=t.find(a)
        while p>0:
            if a=='かった' and t[p-1] in 'なたらかわ分多良向助': pass
            elif a in('られた','られました','られません') and not re.search('(べ|見|み|き|起|ね|寝|着|け|え|め|出|来)$',t[:p]): pass
            else: c.append((p,p+len(a),b,'bun'))
            p=t.find(a,p+1)
    for m in re.finditer('(夢|目標|めあて|願い|ねがい)(は[^。]*?)(になること|をすること|にいくこと|に行くこと)(です|だ)',t):
        z={'になること':'になりたい','をすること':'をしたい','にいくこと':'にいきたい','に行くこと':'に行きたい'}[m.group(3)]; c+= [(m.start(3),m.end(3),z,'bun')]*6
    return c
NI={'乗る','着く','会う','なる','気づく','さわる','住む','入る','登る','参加','勝つ','負ける','遊び','行く','帰る','出る','のる','つく','あう','はいる','のぼる','かつ','まける','いく','かえる','すわる','座る','立つ','たつ','ふれる','なれる','慣れる','えらばれる','選ばれる'}
WO={'食べる','飲む','見る','読む','書く','作る','買う','使う','持つ','歌う','投げる','着る','洗う','開ける','閉める','切る','拾う','たべる','のむ','みる','よむ','かく','つくる','かう','つかう','もつ','うたう','なげる','きる','あらう','あける','しめる','ひろう','飼う','育てる','そだてる','教える','おしえる','運ぶ','はこぶ','習う','ならう','覚える','おぼえる','決める','きめる','つかまえる','えらぶ','選ぶ'}
def wrongj(s):      # 助詞の取りちがえ
    c=[]
    for k,(a,b,x,m) in enumerate(s.m[:-1]):
        n=s.m[k+1][3]
        if m[2]!='助詞' or not k or s.m[k-1][3][2] not in('名詞','代名詞','接尾辞'): continue
        if x=='に' and n[6] in NI: c+= [(a,b,q,'jochi') for q in ('を','が')]
        elif x=='を' and n[6] in WO: c+= [(a,b,q,'jochi') for q in ('に','が','で')]
        elif x=='で' and n[6] in('遊ぶ','あそぶ','食べる','たべる','泳ぐ','およぐ','練習','働く','はたらく'): c+= [(a,b,q,'jochi') for q in ('を','が')]
        elif x=='と' and n[6] in('遊ぶ','あそぶ','けんか','話す','はなす'): c.append((a,b,'を','jochi'))
        elif x=='の' and n[2]=='名詞' and s.m[k-1][3][2]=='名詞' and n[3]=='普通名詞': c.append((a,b,random.choice('をがに'),'jochi'))
    return c
ROM=dict(zip('かきくけこさしすせそたちつてとなにぬねのまみむめもやゆよらりるれろわがぎぐげござじずぜぞだでどばびぶべぼ',
 'ka ki ku ke ko sa si su se so ta ti tu te to na ni nu ne no ma mi mu me mo ya yu yo ra ri ru re ro wa ga gi gu ge go za zi zu ze zo da de do ba bi bu be bo'.split()))
def roma(s):        # ローマ字の打ちのこし
    c=[]
    for i,q in enumerate(s.t):
        if q in ROM and i: r=ROM[q]; c.append((i,i+1,random.choice([r[0]+dict(zip('aiueo','あいうえお'))[r[-1]],r,r[0]+q]),'roma'))
    return c
KIND=[('jo',particles),('cho',longv),('soku',small),('kz',kanaz),('daku',daku),('datsu',drop),('en',dup),('ten',swap),('oku',okuri),('kan',kanji),('bun',gram),('jochi',wrongj),('roma',roma)]
W={1:[22,14,16,10,8,12,8,5,1,1,2,3,1],2:[20,12,15,11,7,12,9,5,3,4,3,4,1],3:[15,9,12,11,6,13,10,5,6,10,5,6,1],4:[12,7,10,10,6,13,10,5,9,14,6,6,1],5:[9,5,8,10,6,14,11,5,9,18,8,7,1],6:[8,4,7,10,5,14,11,5,9,20,9,7,1]}
WI=[8,4,8,8,6,14,12,7,5,30,7,9,2]   # 変換ソフトで打ったとき（漢字の変換まちがい・打ちまちがいが多い）
BOOST={'kz':1.8,'oku':2.0,'kan':1.8,'bun':1.3,'jochi':1.5}
def corrupt(s,g,rng,k=None,ime=False):
    """誤りを k 個入れる → (誤りのある文, [(開始,終わり,直した文字列,種類)])。位置は誤りのある文でのもの"""
    k=k or rng.choices([1,2,3],[78,18,4])[0]; ed=[]; tries=0
    wt=WI if ime else W[g]
    C=[(n,f(s),w*BOOST.get(n,1)) for (n,f),w in zip(KIND,wt)]; C=[x for x in C if x[1]]
    while C and len(ed)<k and tries<12:
        tries+=1; n,c,_=rng.choices(C,[x[2] for x in C])[0]
        a,b,r,t=rng.choice(c)
        if s.t[a:b]==r or any(not(b+1<x[0] or x[1]+1<a) for x in ed): continue
        ed.append((a,b,r,t))
    ed.sort(); o=[]; p=0; q=0; E=[]
    for a,b,r,t in ed:
        o.append(s.t[p:a]); q+=a-p; o.append(r); E.append((q,q+len(r),s.t[a:b],t)); q+=len(r); p=b
    o.append(s.t[p:]); w=''.join(o)
    return (w,E) if w!=s.t else (s.t,[])
def restore(w,E):
    for a,b,r,_ in sorted(E,reverse=True): w=w[:a]+r+w[b:]
    return w
if __name__=='__main__':
    rng=random.Random(3); random.seed(3)
    for t in ['友だちと公園で遊んだ。','おとうさんといっしょに、大きなかぶを引きました。','ぼくの将来の夢は、医者になることです。','遠足で動物園へ行って、写真を撮った。','努力を続けることが大切だと思った。','弟が生まれたとき、とてもうれしかった。','図書館で借りた本を、少しずつ読んでいる。','朝早く起きて、走る練習をした。']:
        ms=morphs(t); p=polite(ms)
        if p: t2=''.join(p); ms=morphs(t2)
        for g in (1,3,5):
            su=to_grade(ms,g,rng); s=Sent(su,ms); w,E=corrupt(s,g,rng); assert restore(w,E)==s.t
            print(g,s.t,'|',w,'|',[(w[a:b],r,k) for a,b,r,k in E])
