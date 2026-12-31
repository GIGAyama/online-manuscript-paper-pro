"""候補のえらび方（ai/review.js の pick）と、指摘する・しないの判定（judge）の重みを決める。
     python train/fit.py 決めるのに使う.json … [-- 確かめるのに使う.json …]
   入力は train/feat.mjs の出力。計算の順番は review.js の mend と同じにしてある（変えるときは両方直すこと）。
   漢字の入れかえだけにかける、きびしめの線（swap）と、言葉どうしの間に「の」などを入れる直しに印を入れない決まり（joins）は、
   ここで決めた確からしさに、あとから足したもの。正しい文を多めに読ませて、よけいな指摘を数えて決めた。"""
import json, math, os, sys
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
FIXED = {}  # もとの文集にはじめからまちがいが入っていた所（人が読んで付け直したもの）
for l in open(os.path.join(HERE, '../data-src/spots.tsv'), encoding='utf-8'):
    if not l.startswith('#'):
        a, b = l.rstrip('\n').split('\t'); FIXED[a] = b
i = sys.argv.index('--') if '--' in sys.argv else len(sys.argv)
logit = lambda p: math.log(max(p, 1e-4) / max(1 - p, 1e-4))


def load(files, relabel):
    D = []
    for f in files:
        for d in json.load(open(f, encoding='utf-8')):
            if relabel and not d['err'] and d['W'] in FIXED:
                if FIXED[d['W']] == '?': continue
                d['err'], d['gold'] = True, None if FIXED[d['W']] == '-' else FIXED[d['W']]
            if d['top']: D.append(d)
    return D


def best(d, pick):
    S = sorted(((pick[0] * v + pick[1] * known - pick[2] * logit(q), x, q, known) for x, v, q, known in d['top']), reverse=True)
    s, x, q, known = S[0]
    return x, [1, logit(d['c']), -logit(q), min(6, s - S[1][0]) if len(S) > 1 else 6, known]


def fit(X, y, reg=.3):
    b = np.zeros(X.shape[1])
    for _ in range(50):
        p = 1 / (1 + np.exp(-X @ b))
        b += np.linalg.solve((X * (p * (1 - p))[:, None]).T @ X + np.eye(len(b)) * reg, X.T @ (y - p) - reg * np.r_[0, b[1:]])
    return b


D = load(sys.argv[1:i], True)
G = [d for d in D if d['err'] and any(x[0] == d['gold'] for x in d['top'])]
grid = [(sum(best(d, (t, l, k))[0] == d['gold'] for d in G), -abs(math.log(k)), (t, l, k)) for t in (.6, .8, 1) for l in (1, 3, 5) for k in (.6, .8, 1, 1.3)]
n, _, pick = max(grid)
print('印のついた場所', len(D), '（まちがい', sum(d['err'] for d in D), '、正しい', sum(not d['err'] for d in D), '）')
print('pick:', list(pick), ' 正しい直し方が候補にある', len(G), '場所のうち', n, 'で、それを選べる')
F = [best(d, pick) for d in D]
X, y = np.array([f for _, f in F], float), np.array([x == d['gold'] and d['err'] for (x, _), d in zip(F, D)], float)
w = fit(X, y)
print('judge:', [round(float(v), 3) for v in w])


def report(name, D, P):
    print('■', name, '印のついた場所', len(D))
    for th in (.3, .4, .5, .6, .7, .8):
        S = [(x, d) for (x, _), d, p in P if p >= th]
        print(f'   {th} 以上: 正しく直す {sum(d["err"] and x == d["gold"] for x, d in S)}  まちがいを別の形に {sum(d["err"] and x != d["gold"] for x, d in S)}  正しい所を指摘 {sum(not d["err"] for x, d in S)}')


# 重みを決めるのに使った文での成績は甘く出るので、10 に分けて「残りの 9 つで決めた重み」で測る
fold, cv = np.random.default_rng(0).permutation(len(D)) % 10, np.zeros(len(D))
for k in range(10): cv[fold == k] = 1 / (1 + np.exp(-X[fold == k] @ fit(X[fold != k], y[fold != k])))
report('決めるのに使った文（10 分割で測ったもの）', D, list(zip(F, D, cv)))
for f in sys.argv[i + 1:]:
    E = load([f], False); H = [best(d, pick) for d in E]
    report(os.path.basename(f), E, [(h, d, 1 / (1 + math.exp(-float(np.dot(w, h[1]))))) for h, d in zip(H, E)])
