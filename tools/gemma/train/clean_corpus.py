"""青空文庫（著作権の切れた児童文学）と田中コーパスから、いまの書き方の文だけを取り出す。"""
import re, glob, random, collections, sys
OLD = re.compile(r'[ゐゑヰヱ實學國會來體氣變讀圖書寫聲萬圓畫應對當發經驗關係歸與戀獨醫藝廣處假兒兩參惡惠戰拂收數曾榮櫻殘澤濱燈爐狹畳盡眞稱縣繩繪續總聽膽臺舊莊號虛蟲蠶裝覺觀觸譽轉輕辭遲邊邉郞鄕醉鐵鑛隨雙雜靈靜顏顯飜餘驛髮鬪鷄麥黃點黨齋齒龍龜]'.replace('書', '').replace('会', ''))
OLDK = re.compile(r'(やう[なにだで]|でせう|ませう|だらう|ゐ[るたて]|かう[い]|さう[いだでに]|ちよつと|つて|しまつ|なつて|つた|思ふ|言ふ|云ふ|いふ|へる|まふ|あふ|けふ|きのふ|をり|をか[しし]|さへ|くわ[いんう]|ぢや|ゃう)')
def clean_line(s):
    s = re.sub(r'《[^》]*》', '', s); s = re.sub(r'［＃[^］]*］', '', s); s = re.sub(r'〔[^〕]*〕', '', s)
    return s.replace('｜', '').replace('　', '').replace('\u3000', '').strip()
def split_sent(p):
    out, buf, dep = [], '', 0
    for ch in p:
        buf += ch
        if ch in '「『（(': dep += 1
        elif ch in '」』）)': dep = max(0, dep - 1)
        if ch in '。！？!?' and dep == 0: out.append(buf); buf = ''
    if buf.strip(): out.append(buf)
    return out
def aozora():
    res = []
    skip = 0
    for f in sorted(glob.glob('corpus/azt/*/files/*/*.txt')):
        t = open(f, 'rb').read().decode('cp932', 'ignore').replace('\r', '')
        body = t
        if '-------------------------------------------------------' in t:
            ps = t.split('-------------------------------------------------------'); body = ps[2] if len(ps) > 2 else ps[-1]
        body = body.split('\n底本：')[0]
        n = len(body) + 1
        if len(OLD.findall(body)) / n > 0.002 or len(OLDK.findall(body)) / n > 0.002: skip += 1; continue
        for ln in body.split('\n'):
            for s in split_sent(clean_line(ln)): res.append(s)
    print('aozora skipped old files', skip, 'sentences', len(res), file=sys.stderr)
    return res
OKCH = re.compile(r'^[ぁ-んァ-ヶー一-龠々〆、。！？「」『』（）・…―\s0-9０-９]+$')
def ok(s, mx=70):
    if not (6 <= len(s) <= mx) or not OKCH.match(s): return False
    if OLD.search(s) or OLDK.search(s): return False
    if s.count('「') != s.count('」') or s.count('『') != s.count('』'): return False
    if len(re.findall(r'[一-龠]', s)) / len(s) > 0.5: return False
    return True
if __name__ == '__main__':
    a = [s for s in aozora() if ok(s)]
    t = [l.replace(' ', '').strip() for l in open('corpus/train.ja', encoding='utf8')]
    t = [s for s in t if ok(s)]
    a = list(dict.fromkeys(a)); t = list(dict.fromkeys(t))
    random.seed(0)
    print(len(a), len(t)); print('\n'.join(random.sample(a, 14))); print('--'); print('\n'.join(random.sample(t, 8)))
    open('corpus/aozora.txt', 'w').write('\n'.join(a)); open('corpus/tanaka.txt', 'w').write('\n'.join(t))
