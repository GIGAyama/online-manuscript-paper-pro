"""検出係の重み（PyTorch）→ ブラウザ用のファイル。 export_det.py <重み.pt> <設定のあるフォルダー> <出力>"""
import sys,json,torch,os; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from pack import write
sd=torch.load(sys.argv[1]); c=json.load(open(sys.argv[2]+'/config.json')); g=lambda k:sd[k].float().numpy(); L=c['num_hidden_layers']
T=[('emb','q4',g('model.embeddings.tok_embeddings.weight')),('en','f32',g('model.embeddings.norm.weight')),('fn','f32',g('model.final_norm.weight')),('hn','f32',g('head.norm.weight')),('dense','q4',g('head.dense.weight')),('cw','f32',g('classifier.weight')),('cb','f32',g('classifier.bias'))]
for i in range(L):
    p=f'model.layers.{i}.'
    T+=[(f'l{i}.qkv','q4',g(p+'attn.Wqkv.weight')),(f'l{i}.o','q4',g(p+'attn.Wo.weight')),(f'l{i}.wi','q4',g(p+'mlp.Wi.weight')),(f'l{i}.wo','q4',g(p+'mlp.Wo.weight')),(f'l{i}.n2','f32',g(p+'mlp_norm.weight'))]
    if p+'attn_norm.weight' in sd: T.append((f'l{i}.n1','f32',g(p+'attn_norm.weight')))
n=write(sys.argv[3],'enc',{'vocab':T[0][2].shape[0],'dim':c['hidden_size'],'layers':L,'heads':c['num_attention_heads'],'ffn':c['intermediate_size'],'cls':9,'rl':10000,'rg':160000,'global':[i for i,t in enumerate(c['layer_types']) if t=='full_attention']},T,'Modified from sbintuitions/ja-typo-detector-modernbert-ja (MIT License, Copyright (c) 2026 SB Intuitions): vocabulary pruned, fine-tuned on writing errors typical of children, quantized to 4 bits')
print(sys.argv[3],round(n/1e6,2),'MB')
