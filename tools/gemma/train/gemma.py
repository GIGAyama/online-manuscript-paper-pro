"""Gemma 3（テキスト）の小さな実装。学習・評価・変換のすべてでこれを使う。"""
import json, math, re, torch, torch.nn as nn, torch.nn.functional as F
from dataclasses import dataclass, asdict

@dataclass
class Config:
    vocab: int = 262144
    dim: int = 640
    layers: int = 18
    heads: int = 4
    kv_heads: int = 1
    head_dim: int = 256
    ffn: int = 2048
    window: int = 512
    q_scale: float = 256.0
    global_every: int = 6
    rope_scale_global: float = 1.0
    globals: tuple = None          # 層を間引いたときに、どの層が大域注意だったかを持ち越す

    def is_global(self, i):
        if self.globals is not None: return i in self.globals
        return (i + 1) % self.global_every == 0

CFG = {
    'gemma3-270m': Config(),
    'gemma3-1b': Config(dim=1152, layers=26, heads=4, kv_heads=1, head_dim=256, ffn=6912),
    'gemma3-4b': Config( dim=2560, layers=34, heads=8, kv_heads=4, head_dim=256, ffn=10240, window=1024, rope_scale_global=8.0),
}

class RMSNorm(nn.Module):
    def __init__(s, d):
        super().__init__(); s.scale = nn.Parameter(torch.zeros(d))
    def forward(s, x):
        t = x.dtype; x = x.float()
        x = x * torch.rsqrt(x.pow(2).mean(-1, keepdim=True) + 1e-6)
        return (x * (1 + s.scale.float())).to(t)

def rope(pos, hd, base, scale=1.0):
    f = 1.0 / (base ** (torch.arange(0, hd, 2).float() / hd))
    a = (pos.float() / scale)[..., None] * f
    return torch.cos(a), torch.sin(a)

def apply_rope(x, cos, sin):         # x: B,H,T,D
    a, b = x.float().chunk(2, -1)
    c, s_ = cos[:, None], sin[:, None]
    return torch.cat([a * c - b * s_, b * c + a * s_], -1).to(x.dtype)

class Block(nn.Module):
    def __init__(s, c, i):
        super().__init__(); s.c = c; s.glob = c.is_global(i)
        s.q = nn.Linear(c.dim, c.heads * c.head_dim, bias=False)
        s.k = nn.Linear(c.dim, c.kv_heads * c.head_dim, bias=False)
        s.v = nn.Linear(c.dim, c.kv_heads * c.head_dim, bias=False)
        s.o = nn.Linear(c.heads * c.head_dim, c.dim, bias=False)
        s.qn, s.kn = RMSNorm(c.head_dim), RMSNorm(c.head_dim)
        s.gate = nn.Linear(c.dim, c.ffn, bias=False)
        s.up = nn.Linear(c.dim, c.ffn, bias=False)
        s.down = nn.Linear(c.ffn, c.dim, bias=False)
        s.n1, s.n2, s.n3, s.n4 = (RMSNorm(c.dim) for _ in range(4))
    def forward(s, x, rl, rg, mask, cache=None):
        c = s.c; B, T, _ = x.shape
        h = s.n1(x)
        q = s.q(h).view(B, T, c.heads, c.head_dim).transpose(1, 2)
        k = s.k(h).view(B, T, c.kv_heads, c.head_dim).transpose(1, 2)
        v = s.v(h).view(B, T, c.kv_heads, c.head_dim).transpose(1, 2)
        q, k = s.qn(q), s.kn(k)
        cos, sin = rg if s.glob else rl
        q, k = apply_rope(q, cos, sin), apply_rope(k, cos, sin)
        if cache is not None:
            if 'k' in cache: k, v = torch.cat([cache['k'], k], 2), torch.cat([cache['v'], v], 2)
            cache['k'], cache['v'] = k, v
        if c.kv_heads != c.heads:
            r = c.heads // c.kv_heads
            k, v = k.repeat_interleave(r, 1), v.repeat_interleave(r, 1)
        a = F.scaled_dot_product_attention(q, k, v, attn_mask=mask, scale=c.q_scale ** -0.5)
        x = x + s.n2(s.o(a.transpose(1, 2).reshape(B, T, -1)))
        h = s.n3(x)
        x = x + s.n4(s.down(F.gelu(s.gate(h), approximate='tanh') * s.up(h)))
        return x

class Gemma(nn.Module):
    def __init__(s, c):
        super().__init__(); s.c = c
        s.emb = nn.Embedding(c.vocab, c.dim)
        s.blocks = nn.ModuleList([Block(c, i) for i in range(c.layers)])
        s.norm = RMSNorm(c.dim)
    def hidden(s, ids, pos=None, mask=None, caches=None):
        B, T = ids.shape
        if pos is None: pos = torch.arange(T)[None].expand(B, T)
        x = s.emb(ids) * (s.c.dim ** 0.5)
        rl = rope(pos, s.c.head_dim, 10000.0); rg = rope(pos, s.c.head_dim, 1e6, s.c.rope_scale_global)
        if mask is None: mask = torch.ones(T, T, dtype=torch.bool).tril()[None, None]
        for i, b in enumerate(s.blocks):
            x = b(x, rl, rg, mask, None if caches is None else caches[i])
        return s.norm(x)
    def logits(s, h): return F.linear(h, s.emb.weight)

def load_orbax(path, name, dtype=torch.float32):
    """公式の Orbax（ocdbt + zarr）を読む。"""
    import tensorstore as ts, numpy as np
    c = CFG[name]
    kv = ts.KvStore.open({'driver': 'ocdbt', 'base': 'file://' + path.rstrip('/') + '/'}).result()
    keys = [k.decode() for k in kv.list().result()]
    roots = sorted({k[:-len('.zarray')].rstrip('/') for k in keys if k.endswith('.zarray')})
    def get(suffix):
        m = [r for r in roots if r.endswith(suffix)]
        assert len(m) == 1, (suffix, m[:4], roots[:4])
        a = ts.open({'driver': 'zarr', 'kvstore': {'driver': 'ocdbt', 'base': 'file://' + path.rstrip('/') + '/', 'path': m[0] + '/'}}).result().read().result()
        a = np.asarray(a)
        if a.dtype.name == 'bfloat16': return torch.from_numpy(a.view(np.uint16).astype(np.int32) << 16).view(torch.float32).to(dtype)
        return torch.from_numpy(np.array(a)).to(dtype)
    with torch.device('meta'): m = Gemma(c)
    sd = {'emb.weight': get('embedder.input_embedding'), 'norm.scale': get('transformer/final_norm.scale')}
    for i in range(c.layers):
        p = f'transformer/layer_{i}/'; o = f'blocks.{i}.'
        q = get(p + 'attn/q_einsum.w'); sd[o + 'q.weight'] = q.permute(0, 2, 1).reshape(-1, c.dim)
        kvw = get(p + 'attn/kv_einsum.w')
        sd[o + 'k.weight'] = kvw[0].permute(0, 2, 1).reshape(-1, c.dim)
        sd[o + 'v.weight'] = kvw[1].permute(0, 2, 1).reshape(-1, c.dim)
        sd[o + 'o.weight'] = get(p + 'attn/attn_vec_einsum.w').reshape(-1, c.dim).T
        sd[o + 'qn.scale'] = get(p + 'attn/_query_norm.scale'); sd[o + 'kn.scale'] = get(p + 'attn/_key_norm.scale')
        g = get(p + 'mlp/gating_einsum.w')
        if g.shape[1] == c.dim: g = g.transpose(1, 2)      # 版によって (2,dim,ffn) と (2,ffn,dim) がある
        sd[o + 'gate.weight'] = g[0]; sd[o + 'up.weight'] = g[1]
        sd[o + 'down.weight'] = get(p + 'mlp/linear.w').T
        for a, b in (('n1', 'pre_attention_norm'), ('n2', 'post_attention_norm'), ('n3', 'pre_ffw_norm'), ('n4', 'post_ffw_norm')):
            sd[o + a + '.scale'] = get(p + b + '.scale')
    sd = {k: v.contiguous() for k, v in sd.items()}
    m.load_state_dict(sd, assign=True)
    return m

@torch.no_grad()
def generate(m, prompts, max_new=64, temp=0.0, top_p=0.95, eos=(1, 106), seed=None):
    """左づめのバッチ生成。prompts は id の列のリスト。"""
    if seed is not None: torch.manual_seed(seed)
    B = len(prompts); L = max(map(len, prompts))
    ids = torch.zeros(B, L, dtype=torch.long); valid = torch.zeros(B, L, dtype=torch.bool)
    for i, p in enumerate(prompts): ids[i, L - len(p):] = torch.tensor(p); valid[i, L - len(p):] = True
    pos = (valid.long().cumsum(1) - 1).clamp(min=0)
    caches = [dict() for _ in m.blocks]
    mask = (torch.ones(L, L, dtype=torch.bool).tril()[None] & valid[:, None, :])
    mask = mask | torch.eye(L, dtype=torch.bool)[None]
    h = m.hidden(ids, pos, mask[:, None], caches)[:, -1:]
    out = [[] for _ in range(B)]; done = torch.zeros(B, dtype=torch.bool); cur = pos[:, -1:]
    for _ in range(max_new):
        lg = m.logits(h)[:, -1].float()
        if temp <= 0: t = lg.argmax(-1)
        else:
            pr = torch.softmax(lg / temp, -1); sp, si = pr.sort(-1, descending=True)
            keep = (sp.cumsum(-1) - sp) < top_p; sp = sp * keep
            t = si.gather(1, torch.multinomial(sp / sp.sum(-1, keepdim=True), 1))[:, 0]
        for i in range(B):
            if not done[i]:
                if int(t[i]) in eos: done[i] = True
                else: out[i].append(int(t[i]))
        if done.all(): break
        cur = cur + 1; valid = torch.cat([valid, torch.ones(B, 1, dtype=torch.bool)], 1)
        h = m.hidden(t[:, None], cur, valid[:, None, None, :], caches)
    return out
