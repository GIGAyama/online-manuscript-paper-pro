"""問いかけの型をあてはめてよい文か。大人の話や、昔の言い方の文を外し、子どもの作文に出てくる言葉でできた文だけを残す。"""
import re,json
BAD=re.compile('彼|彼女|トム|メアリ|ジョン|ビル|ケン|ナンシー|私達|殺|死|戦|酒|煙草|たばこ|妻|夫|恋|愛し|裸|会社|社長|政府|株|貴方|あなた|君は|わたくし|お前|てめ|刑|銃|警察|借金|結婚|離婚|妊娠|女房|女の|男の|なくなった|亡|会議|上司|部下|ホテル|アメリカ|ニューヨーク|ロンドン|東京|神戸|大阪')
_V=None
def words(ms): return [m[7] or m[6] for m in ms if m[2] in('名詞','動詞','形容詞','形状詞','副詞') and m[3]!='数詞' and m[3]!='非自立可能']
def vocab():
    global _V
    if _V is None:
        from kids import morphs
        S=[l.split('\t')[1] for l in open('data/asks.tsv',encoding='utf-8')]+json.load(open('data/essay_sents.json')); _V={w for s in S for w in words(morphs(s))}
    return _V
def okay(ms):
    t=''.join(m[0] for m in ms)
    if not(9<=len(t)<=36 and re.search('(ました|でした|かったです|た)。$',t) and not BAD.search(t) and '？' not in t): return False
    w=words(ms); V=vocab(); return len(w)>=2 and sum(x not in V for x in w)<=(1 if len(w)>=4 else 0)
