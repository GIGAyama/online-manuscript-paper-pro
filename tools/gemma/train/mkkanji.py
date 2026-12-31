"""取りちがえやすい漢字の表（data-src/kanji.tsv）を、文の集まりから作る。書く係に見せる「直し方の候補」に使う。
     語  … 小学生の作文に出てくる熟語（2〜3 字）。多く出てくる順
     音  … 読みごとの漢字（熟語の中での読み）
     訓  … 送りがなと、それをつけて同じ読みになる漢字（取る・撮る・捕る）
     一  … 1 字で同じ読みになる言葉（花・鼻）
     形  … 形の似た漢字"""
import pickle,json,collections,re,math,sys
import kids; from tables import *; from kids import KJ,KANA,GRADE,SIM,OKV
C=pickle.load(open('data/clean.pkl','rb')); A=pickle.load(open('data/align.pkl','rb')); print(len(C),flush=True)
seen=set(); W=collections.Counter(); one=collections.defaultdict(collections.Counter); V=collections.Counter()
for rec in C:
    ms=next(x for x in rec if isinstance(x,list)) if isinstance(rec,tuple) else rec
    k=''.join(m[0] for m in ms)
    if k in seen: continue
    seen.add(k)
    for i,m in enumerate(ms):
        s=m[0]
        if re.fullmatch(r'[\u4e00-\u9fff々]{2,3}',s) and m[2] in('名詞','形状詞','副詞','代名詞') and m[3]!='固有名詞': W[s]+=1
        elif re.fullmatch(r'[\u4e00-\u9fff]',s) and m[2]=='名詞' and m[3]=='普通名詞' and KANA.match(m[1] or 'x'): one[kids.hira(m[1])][s]+=1
        elif m[2] in('動詞','形容詞') and KJ.match(m[6][0]) and len(re.findall(KJ,m[6]))==1: V[m[6]]+=1
easy=lambda s:all(GRADE.get(c,9)<=6 or c=='々' for c in s)
print('熟語',len(W),{n:sum(1 for w,c in W.items() if c>=n and easy(w)) for n in(2,3,4,6,8,12)},'中学の漢字も',{n:sum(1 for w,c in W.items() if c>=n and not easy(w)) for n in(8,12,20,40)})
pickle.dump((W,one,V),open('data/kanji_count.pkl','wb'))
# ---- 学校の作文によく出るのに、もとの文に少ない語
SCHOOL='''給食 学級 学年 学期 委員 委員会 児童 児童会 図工 図書 図書館 図書室 体育 体育館 校庭 校長 教頭 担任 合唱 合奏 鉄棒 組体操 徒競走 運動会 発表会 学芸会 音楽会 展覧会 遠足 社会科 理科 国語 算数 道徳 書写 習字 漢字 作文 日記 感想 感想文 原稿 原稿用紙 宿題 自習 休校 登校 下校 登下校 集団 班長 班員 日直 当番 清掃 掃除 係活動 朝会 集会 朝礼 始業式 終業式 入学式 卒業式 修了式 修学旅行 林間学校 臨海学校 自然 自然教室 自由研究 研究 実験 観察 飼育 栽培 花壇 学習 復習 予習 発言 発表 意見 質問 話合 司会 記録 計時 提案 多数決 目標 努力 練習 協力 団結 応援 優勝 準優勝 入賞 金賞 銀賞 銅賞 記事 新聞 取材 編集 体験 体操 水泳 平泳 背泳 息継 競泳 陸上 短距離 長距離 走幅跳 走高跳 跳箱 縄跳 鬼 野球 卓球 庭球 籠球 蹴球 剣道 柔道 空手 書道 茶道 華道 楽器 演奏 指揮 指揮者 伴奏 独唱 歌詞 舞台 主役 脇役 台本 照明 衣装 小道具 観客 拍手 緊張 失敗 成功 挑戦 工夫 完成 作品 展示 絵画 彫刻 版画 粘土 工作 料理 調理 調理実習 家庭科 裁縫 栄養 野菜 果物 牛乳 弁当 水筒 帽子 手袋 長靴 制服 体操服 通学 通学路 交通 安全 横断 信号 歩道 避難 避難訓練 地震 台風 災害 防災 消防 警察 救急 救急車 病院 保健 保健室 身体 測定 視力 歯科 健康 給水 将来 夢 職業 医者 選手 監督 先生 先輩 後輩 友達 親友 仲間 仲間外 家族 祖父 祖母 祖父母 両親 兄弟 姉妹 誕生日 正月 元日 大晦日 節分 七夕 花火 花火大会 夏休 冬休 春休 連休 旅行 旅館 温泉 新幹線 飛行機 電車 自転車 自動車 動物園 水族館 博物館 美術館 科学館 遊園地 公園 映画 映画館 図鑑 恐竜 昆虫 昆虫採集 植物 動物 金魚 子犬 子猫 散歩 世話 責任 責任感 自信 自分 自身 勇気 元気 感動 感謝 感心 関心 興味 印象 記憶 思出 経験 成長 協調 平和 戦争 歴史 伝統 文化 世界 日本 国際 外国 英語 環境 地球 温暖化 節電 節水 資源 再利用 分別 募金 福祉 高齢者 障害 点字 手話 車椅子 任命 任務 担当 役割 副班長 副委員長 委員長 部長 部活 部活動 入部 入会 入場 退場 開会 閉会 開会式 閉会式 決勝 準決勝 予選 得点 失点 同点 逆転 最後 最初 最高 最低 途中 一緒 一番 一生 一生懸命 全力 全員 全部 必死 必要 機会 機械 以外 意外 以上 以下 簡単 複雑 上手 下手 得意 苦手 大切 大事 大変 大丈夫 残念 自由 不思議 有名 立派 親切 正直 素直 丁寧 静止 移動 集合 整列 出発 到着 解散 帰宅 起床 就寝 朝食 昼食 夕食 夕飯 朝飯 時間 時刻 予定 計画 準備 用意 後片付 注意 相談 約束 仲直 喧嘩 反省 謝罪 理由 原因 結果 結論 考察 課題 問題 解決 方法 順番 順位 記念 記念品 記念写真 写真 撮影 絵本 物語 小説 読書 読書感想文 朗読 音読 暗記 暗唱 筆算 計算 面積 体積 図形 分数 小数 整数 倍数 約数 平均 割合 比例 速さ'''.split()
keep=[w for w,c in W.most_common() if (c>=3 and easy(w)) or (c>=10 and not easy(w))]
D=dict.fromkeys(keep); n0=len(D)
for w in SCHOOL:
    if re.fullmatch(r'[\u4e00-\u9fff々]{2,3}',w): D.setdefault(w)
D=list(D); K=set(''.join(D)); print('熟語',n0,'→',len(D),'漢字',len(K))
R=collections.defaultdict(list)
for c in sorted(K,key=lambda c:-sum(W[w] for w in D if c in w)):
    for r,lp in A.get(c,{}).items():
        if math.exp(lp)>=.08 and not r.endswith('っ') : R[r].append(c)
R={r:''.join(x) for r,x in R.items() if len(x)>1}
# 訓: 読みと送りがながそろう動詞・形容詞
par={}
def find(x):
    while par.setdefault(x,x)!=x: x=par[x]
    return x
tot=collections.Counter()
def good(l): return GRADE.get(l[0],9)<=6 or V[l]>=25
H=kids.load_homo()
E=collections.defaultdict(set)
for d,h in ((H['v'],0),(HOMO_VERB,1)):
    for a,L in d.items():
        for q in L:
            b=q+a[1:]
            if h or (good(a) and good(b) and V[a]>=6 and V[b]>=6): E[a[1:]].add(frozenset((a[0],q)))
# 送りがなはちがうのに、活用すると同じ読みになるもの（言った・行った、買った・勝った）と、変換でまちがえやすいもの
KUN=[(o,x) for o,x in (('っ','行言入'),('っ','買勝飼'),('っ','打売'),('っ','立経建断'),('っ','会合有'),('っ','帰返変'),('っ','思重'),('っ','切着'),('ん','読呼'),('ん','飛富'),('ん','住済'),('く','行言'),('た','来着'),('ま','来着'),('い','書描'))]
for ok,ps in E.items():
    par.clear()
    for p in ps:
        a,b=sorted(p); par[find(a)]=find(b)
    g=collections.defaultdict(list)
    for p in ps:
        for c in p: g[find(c)].append(c) if c not in g[find(c)] else None
    KUN+= [(ok,''.join(x)) for x in g.values()]
ONE=[]
for r,c in one.items():
    x=[w for w,n in c.most_common() if (n>=5 and GRADE.get(w,9)<=6) or n>=40]
    if len(x)>1: ONE.append((r,''.join(x[:8])))
L=['# 取りちがえやすい漢字の表。書く係（Gemma）に見せる「直し方の候補」を作るときに使う。','# ここに語を足すと、その語への直し方を思いつけるようになる（AI の学習はいらない）。足したら node tools/gemma/words.mjs と npm run build。','#   語 … 熟語（空白で区切る。2〜3 字）','#   音 … 熟語の中で同じ読みになる漢字','#   訓 … 送りがなと、それをつけて取りちがえやすい漢字','#   一 … 1 字で同じ読みになる言葉','#   形 … 形の似た漢字','# もとにした文: 田中コーパス、やさしい日本語コーパス、青空文庫（読みは SudachiDict）。「行きました」と「言きました」のような打ちまちがいは手で足した。']
for i in range(0,len(D),40): L.append('語\t'+' '.join(D[i:i+40]))
L+= [f'音\t{r}\t{x}' for r,x in sorted(R.items())]+[f'訓\t{o}\t{x}' for o,x in sorted(KUN)]+[f'一\t{r}\t{x}' for r,x in sorted(ONE)]+[f'形\t{x}' for x in SIM]
open('data/kanji.tsv','w').write('\n'.join(L)+'\n'); print('音',len(R),sum(map(len,R.values())),'訓',len(KUN),'一',len(ONE),'大きさ',len('\n'.join(L).encode()))
