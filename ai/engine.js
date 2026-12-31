/* 推論エンジン（engine-*.wasm。原本は tools/gemma/engine/engine.c）を動かすための薄い包み。
 * ブラウザの Worker と Node の両方で動く。 */
export const RELAXED_PROBE = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 96, 0, 0, 3, 2, 1, 0, 10, 20, 1, 18, 0, 65, 0, 253, 17, 65, 0, 253, 17, 65, 0, 253, 17, 253, 147, 2, 26, 11,
]);
export function rope(ctx, h, base) {
  // 前半 cos、後半 sin
  const n = h / 2,
    t = new Float32Array(ctx * h);
  for (let p = 0; p < ctx; p++)
    for (let i = 0; i < n; i++) {
      const a = p / Math.pow(base, (2 * i) / h);
      t[p * h + i] = Math.cos(a);
      t[p * h + n + i] = Math.sin(a);
    }
  return t;
}
export async function open(wasm) {
  const { instance } = await WebAssembly.instantiate(wasm, {});
  return instance.exports;
}
export function parse(buf) {
  // buf: Uint8Array（先頭から見出しまで入っていればよい）
  const dv = new DataView(buf.buffer, buf.byteOffset);
  const n = dv.getUint32(8, true);
  return { ...JSON.parse(new TextDecoder().decode(buf.subarray(12, 12 + n))), start: 12 + n };
}
const f32 = (E, p, n) => new Float32Array(E.memory.buffer, p, n),
  i32 = (E, p, n) => new Int32Array(E.memory.buffer, p, n);
/** read(位置, 大きさ) は Uint8Array か、その Promise を返す。位置は前から順に進む */
export async function load(E, H, read, { ctx = 512, batch = 64 } = {}) {
  const alloc = (n) => {
    const p = E.mem_alloc(n);
    if (!p) throw new Error('out of memory');
    return p;
  };
  const c = H.cfg,
    put = (a) => {
      const p = alloc(a.byteLength);
      f32(E, p, a.length).set(a);
      return p;
    };
  const T = {},
    tmpN = 144 * 4096;
  for (const t of H.tensors) {
    if (t.t === 'f32') {
      const p = alloc(t.b),
        a = await read(t.o, t.b);
      new Uint8Array(E.memory.buffer, p, t.b).set(a);
      T[t.n] = p;
      continue;
    }
    const p = alloc(E.q4_bytes(t.s[0], t.s[1])),
      m = E.mem_mark(),
      tmp = alloc(tmpN);
    for (let o = 0, k = 0; o < t.b; o += tmpN, k += 4096) {
      const b = Math.min(tmpN, t.b - o),
        a = await read(t.o + o, b);
      new Uint8Array(E.memory.buffer, tmp, b).set(a);
      E.q4_expand(p + k * 160, tmp, b / 144);
    }
    E.mem_reset(m);
    T[t.n] = p;
  }
  const h = c.hdim || c.dim / c.heads,
    rl = put(rope(ctx, h, c.rl)),
    rg = put(rope(ctx, h, c.rg));
  if (H.kind === 'dec') {
    const m = E.dec_new(c.vocab, c.dim, c.layers, c.heads, h, c.ffn, ctx, batch);
    E.dec_set(m, -1, 0, T.emb);
    E.dec_set(m, -1, 1, T.norm);
    E.dec_set(m, -1, 2, rl);
    E.dec_set(m, -1, 3, rg);
    for (let i = 0; i < c.layers; i++) {
      ['q', 'k', 'v', 'o', 'gate', 'up', 'down', 'n1', 'n2', 'n3', 'n4', 'qn', 'kn'].forEach((n, k) => E.dec_set(m, i, k, T[`l${i}.${n}`]));
      E.dec_set(m, i, 13, c.global.includes(i) ? 1 : 0);
    }
    const ids = E.mem_alloc(batch * 4),
      vs = Math.ceil(c.vocab / 8) * 8,
      out = E.mem_alloc(vs * 4);
    return {
      cfg: c,
      ctx,
      eval(tok, pos, want = true) {
        // tok: 番号の配列。最後の語の次に来る語の点数を返す
        if (pos + tok.length > ctx) throw new Error('長すぎます');
        for (let i = 0; i < tok.length; i += batch) {
          const s = tok.slice(i, i + batch),
            last = i + batch >= tok.length;
          i32(E, ids, s.length).set(s);
          E.dec_eval(m, ids, s.length, pos + i, last && want ? out : 0, 0);
        }
        return want ? f32(E, out, c.vocab) : null;
      },
    };
  }
  const m = E.enc_new(c.vocab, c.dim, c.layers, c.heads, c.ffn, ctx, c.cls);
  ['emb', 'en', 'fn', 'hn', 'cw', 'cb'].forEach((n, k) => E.enc_set(m, -1, k, T[n]));
  E.enc_set(m, -1, 6, rl);
  E.enc_set(m, -1, 7, rg);
  E.enc_set(m, -1, 8, T.dense);
  for (let i = 0; i < c.layers; i++) {
    ['qkv', 'o', 'wi', 'wo', 'n1', 'n2'].forEach((n, k) => E.enc_set(m, i, k, T[`l${i}.${n}`] || 0));
    E.enc_set(m, i, 6, c.global.includes(i) ? 1 : 0);
  }
  const ids = E.mem_alloc(ctx * 4),
    out = E.mem_alloc(ctx * c.cls * 4);
  return {
    cfg: c,
    ctx,
    run(tok) {
      if (tok.length > ctx) throw new Error('長すぎます');
      i32(E, ids, tok.length).set(tok);
      E.enc_run(m, ids, tok.length, out);
      return f32(E, out, tok.length * c.cls);
    },
  };
}
