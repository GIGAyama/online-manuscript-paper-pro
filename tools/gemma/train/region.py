"""検出係が付けた印を、文節（BudouX・Apache 2.0）にそろえて「直す範囲」にする。アプリの JS と同じ手順。"""
import budoux
_p=budoux.load_default_japanese_parser()
END='、。！？」』）　 '
def bounds(t):
    b=[0]; 
    for x in _p.parse(t): b.append(b[-1]+len(x))
    return b
def regions(t,off,p,th,maxlen=24):
    """off: 語ごとの (開始,終わり)。p: 誤りの確からしさ。→ [(開始,終わり,いちばん高い確からしさ)]"""
    f=[i for i,(a,b) in enumerate(off) if b>a and p[i]>th]
    if not f: return []
    g=[[f[0],f[0]]]
    for i in f[1:]:
        if i-g[-1][1]<=2: g[-1][1]=i
        else: g.append([i,i])
    B=bounds(t); out=[]
    for i,j in g:
        a,b=off[i][0],off[j][1]
        A=max(x for x in B if x<=a); Z=min(x for x in B if x>=b)
        if Z-A>maxlen: A,Z=max(A,a-4),min(Z,b+4)
        while Z>b and t[Z-1] in END: Z-=1
        while A<a and t[A] in '「『（　 ': A+=1
        s=max(p[k] for k in range(i,j+1))
        if out and A<=out[-1][1]: out[-1]=(out[-1][0],max(Z,out[-1][1]),max(s,out[-1][2]))
        else: out.append((A,Z,s))
    return out
def fix(w,E,A,Z):
    """範囲 [A,Z) の正しい文字列。またがる誤りがあれば範囲を広げる → (A,Z,正しい文字列)"""
    for a,b,r,_ in E:
        if a<Z and b>A or (a==b and A<=a<=Z): A,Z=min(A,a),max(Z,b)
    s=w[A:Z]
    for a,b,r,_ in sorted(E,reverse=True):
        if a>=A and b<=Z: s=s[:a-A]+r+s[b-A:]
    return A,Z,s
