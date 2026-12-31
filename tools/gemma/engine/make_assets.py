"""学習した重みを、アプリが読む部品（ai/model/ と ai/manifest.json）にまとめる。
   make_assets.py <見つける係.pt> <その設定フォルダー> <書く係.pt> <語の表のフォルダー> <engine のフォルダー> <出力 ai/> [しきい値の JSON]"""
import sys,json,os,hashlib,shutil,torch; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
import subprocess
from export_gem import export
det,cfgd,gem,words,eng,out=sys.argv[1:7]; opt=json.loads(sys.argv[7]) if len(sys.argv)>7 else {}
M=os.path.join(out,'model'); shutil.rmtree(M,ignore_errors=True); os.makedirs(M); tmp=os.path.join(out,'_tmp.bin')
def split(name,limit=24*1024*1024):
    """重みの切れ目で 24MB ほどに分ける（GitHub の目安に収め、取りこみが切れても続きから始められるように）"""
    b=open(tmp,'rb').read(); n=int.from_bytes(b[8:12],'little'); h=json.loads(b[12:12+n]); s=12+n; cut=[0]
    for t in h['tensors']:
        if s+t['o']+t['b']-cut[-1]>limit: cut.append(s+t['o'])
    cut.append(len(b)); P=[]
    for i,(x,y) in enumerate(zip(cut,cut[1:])):
        f=f'{name}.bin' if len(cut)==2 else f'{name}-{i+1}.bin'; open(os.path.join(M,f),'wb').write(b[x:y]); P.append(f)
    return P
subprocess.check_call([sys.executable,os.path.join(os.path.dirname(os.path.abspath(__file__)),'export_det.py'),det,cfgd,tmp]); finder=split('finder')
k=torch.load(gem); export(k['sd'],k['cfg'],tmp); writer=split('writer'); os.remove(tmp)
for f in ('words-finder.json','words-writer.json','phrases.json'): shutil.copy(os.path.join(words,f),M)
for f in ('engine-relaxed.wasm','engine-simd.wasm'): shutil.copyfile(os.path.join(eng,f),os.path.join(M,f)); os.chmod(os.path.join(M,f),0o644)
order=['engine-relaxed.wasm','engine-simd.wasm','phrases.json','words-finder.json','words-writer.json']+finder+writer
F=[{'name':f,'bytes':os.path.getsize(os.path.join(M,f)),'sha256':hashlib.sha256(open(os.path.join(M,f),'rb').read()).hexdigest()} for f in order]
m={'version':hashlib.sha256(''.join(x['sha256'] for x in F).encode()).hexdigest()[:8],'notice':'Gemma is provided under and subject to the Gemma Terms of Use found at ai.google.dev/gemma/terms / writer-*.bin はもとの Gemma 3 270M から変更しています（NOTICE.txt）','finder':finder,'writer':writer,'opt':opt,'files':F}
json.dump(m,open(os.path.join(out,'manifest.json'),'w'),ensure_ascii=False,indent=1); open(os.path.join(out,'manifest.json'),'a').write('\n'); print('版',m['version'],'合計',round(sum(x['bytes'] for x in F)/1048576,1),'MB',[(x['name'],round(x['bytes']/1048576,1)) for x in F])
