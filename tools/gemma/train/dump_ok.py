"""正しい文（いろいろな学年の表記）を 1 行 1 文で書き出す。きまりの表が、正しい文をまちがいと言わないかを確かめるため。"""
import json,random,pickle,warnings,sys; warnings.filterwarnings('ignore')
from tables import *; from kids import *
P=pickle.load(open('data/clean.pkl','rb')); rng=random.Random(4); rng.shuffle(P); n=0; seen=set()
with open('data/ok_corpus.txt','w') as f:
    def put(s):
        global n
        s=s.replace('\n','').strip(); h=hash(s)
        if s and h not in seen: seen.add(h); f.write(s+'\n'); n+=1
    for k,ms in P:
        put(''.join(m[0] for m in ms))
        for g in ((1,2) if k[0]!='a' else (rng.choice([1,2,3,4]),)): put(''.join(to_grade(ms,g,rng)))
        if rng.random()<.5: put(''.join(to_grade(ms,rng.choice([3,4,5]),rng)))
print(len(P),n)
