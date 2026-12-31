"""学習した重みを、ブラウザ用の 1 つのファイルにまとめる（4bit に丸めて 8 行ずつ束ねる）。
   形式: "GENKO1\\0\\0" + 見出しの長さ(u32) + 見出し(JSON) + 本体（64 バイト境界）"""
import json,struct,numpy as np
def q4pack(W):
    """GGUF の Q4_0 と同じ丸め → 8 行 × 32 列ごとに [倍率 f16×8][128 バイト]"""
    W=np.asarray(W,np.float32); R,C=W.shape; assert C%32==0,(R,C)
    if R%8: W=np.concatenate([W,np.zeros((8-R%8,C),np.float32)]); R=W.shape[0]
    x=W.reshape(R,C//32,32); i=np.abs(x).argmax(-1); mx=np.take_along_axis(x,i[...,None],-1)[...,0]; d=mx/-8
    inv=np.where(d==0,0,1/np.where(d==0,1,d)); q=np.minimum(15,(x*inv[...,None]+8.5).astype(np.int8)).astype(np.uint8)
    d16=d.astype(np.float16); G=R//8; B=C//32
    q=q.reshape(G,8,B,4,2,4)                       # 群, 行, かたまり, 組, 前後, 列
    q=q.transpose(0,2,3,1,5,4)                     # 群, かたまり, 組, 行(8), 列(4), 前後
    by=(q[...,0]|(q[...,1]<<4)).reshape(G,B,128)   # 組ごとに 8行×4列 = 32 バイト
    s=np.ascontiguousarray(d16.reshape(G,8,B).transpose(0,2,1)).view(np.uint8).reshape(G,B,16)
    return np.concatenate([s,by],-1).tobytes()
def write(path,kind,cfg,tensors,notice=''):
    """tensors: [(名前, 'q4'|'f32', 配列)]"""
    ts=[];blobs=[];o=0
    for n,t,a in tensors:
        a=np.asarray(a,np.float32); b=q4pack(a) if t=='q4' else a.tobytes(); ts.append({'n':n,'t':t,'s':list(a.shape),'o':o,'b':len(b)}); blobs.append(b); o+=len(b)
        if o%64: blobs.append(b'\0'*(64-o%64)); o+=64-o%64
    h=json.dumps({'kind':kind,**({'notice':notice} if notice else {}),'cfg':cfg,'tensors':ts,'bytes':o},ensure_ascii=False,separators=(',',':')).encode(); pad=(-(12+len(h)))%64; h+=b' '*pad
    with open(path,'wb') as f: f.write(b'GENKO1\0\0'+struct.pack('<I',len(h))+h); [f.write(b) for b in blobs]
    return 12+len(h)+o
