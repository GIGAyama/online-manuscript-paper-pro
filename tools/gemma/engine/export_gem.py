"""書く係（Gemma 3 をもとにした小さなモデル）の重み → ブラウザ用のファイル。 export_gem.py <重み.pt> <出力>"""
import sys,torch,os; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from pack import write
NOTICE='MODIFIED from Gemma 3 270M: vocabulary pruned, fine-tuned for Japanese essay correction, quantized to 4 bits. Gemma is provided under and subject to the Gemma Terms of Use found at ai.google.dev/gemma/terms'
def tensors(sd,L):
    g=lambda k:sd[k].float().numpy(); one=lambda k:(1+sd[k].float()).numpy()
    T=[('emb','q4',g('emb.weight')),('norm','f32',one('norm.scale'))]
    for i in range(L):
        p=f'blocks.{i}.'; T+=[(f'l{i}.{n}','q4',g(p+n+'.weight')) for n in ('q','k','v','o','gate','up','down')]+[(f'l{i}.{n}','f32',one(p+n+'.scale')) for n in ('n1','n2','n3','n4','qn','kn')]
    return T
def export(sd,cfg,out):
    c=cfg; L=c['layers']; gl=c['globals'] if c['globals'] is not None else [i for i in range(L) if (i+1)%c['global_every']==0]
    return write(out,'dec',{'vocab':c['vocab'],'dim':c['dim'],'layers':L,'heads':c['heads'],'hdim':c['head_dim'],'ffn':c['ffn'],'rl':10000,'rg':1000000,'global':list(gl)},tensors(sd,L),NOTICE)
if __name__=='__main__':
    k=torch.load(sys.argv[1]); print(sys.argv[2],round(export(k['sd'],k['cfg'],sys.argv[2])/1e6,2),'MB')
