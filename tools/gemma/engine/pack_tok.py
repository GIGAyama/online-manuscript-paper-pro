"""語の表を、ブラウザ用の小さな JSON にする。 pack_tok.py <det_tok.json> <gem_tok.model> <budoux の ja.json> <出力フォルダー>"""
import sys,json
from sentencepiece import sentencepiece_model_pb2 as pb
d=json.load(open(sys.argv[1]))['model']['vocab']; out=sys.argv[4]; w=lambda n,o:open(f'{out}/{n}','w').write(json.dumps(o,ensure_ascii=False,separators=(',',':')))
b0=next(i for i,(p,_) in enumerate(d) if p=='<0x00>'); w('words-finder.json',{'pieces':[p for p,_ in d],'scores':[round(s,4) for _,s in d],'byte0':b0,'bos':1,'eos':2})
P=pb.ModelProto(); P.ParseFromString(open(sys.argv[2],'rb').read()); V=[p.piece for p in P.pieces]; b0=V.index('<0x00>'); w('words-writer.json',{'pieces':V,'byte0':b0,'first':b0+256})
w('phrases.json',json.load(open(sys.argv[3])))
