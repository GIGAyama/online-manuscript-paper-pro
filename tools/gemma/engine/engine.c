/* げんこう先生（作文添削）専用の推論エンジン。
 *
 * 端末の中で動かすのは次の 2 つだけなので、その 2 つに要る計算だけを書いてある。
 *   enc_*  … まちがいを見つける係（ModernBERT-Ja をもとにした誤字検出モデル）
 *   dec_*  … 直し方と問いかけを書く係（Gemma 3 270M をもとにした小さなモデル）
 *
 * 重みは 4bit（GGUF の Q4_0 と同じ丸め方。32 個ごとに倍率を 1 つ持つ）で、
 * 計算しやすいように 8 行ずつ束ねてある（tools/gemma/engine/pack.py が並べかえる）。
 * libc は使わない。三角関数の表は JS が計算して渡す。
 *
 * ビルド: tools/gemma/build-engine.sh（clang だけで通る）
 */
#include <wasm_simd128.h>
#include <stdint.h>
#include <stddef.h>
#define EXPORT(n) __attribute__((export_name(#n)))
typedef v128_t V;

/* ---- メモリ（足りなくなったら伸ばすだけ。解放は巻きもどしで行う） ---- */
extern unsigned char __heap_base;
static size_t top;
EXPORT(mem_alloc) void *mem_alloc(size_t n) {
  if (!top) top = ((size_t)&__heap_base + 63) & ~(size_t)63;
  size_t p = top; top = (p + n + 63) & ~(size_t)63;
  size_t have = (size_t)__builtin_wasm_memory_size(0) << 16;
  if (top > have && __builtin_wasm_memory_grow(0, (top - have + 65535) >> 16) == (size_t)-1) { top = p; return 0; }
  return (void *)p;
}
EXPORT(mem_mark) size_t mem_mark(void) { mem_alloc(0); return top; }
EXPORT(mem_reset) void mem_reset(size_t m) { top = m; }

/* ---- 小さな道具 ---- */
#ifdef __wasm_relaxed_simd__
#define MADD(a, b, c) wasm_f32x4_relaxed_madd(a, b, c)
#else
#define MADD(a, b, c) wasm_f32x4_add(wasm_f32x4_mul(a, b), c)
#endif
#define SPL(x) wasm_f32x4_splat(x)
static inline float hsum(V v) {
  v = wasm_f32x4_add(v, wasm_i32x4_shuffle(v, v, 2, 3, 0, 1));
  return wasm_f32x4_extract_lane(v, 0) + wasm_f32x4_extract_lane(v, 1);
}
static inline float hmax(V v) {
  v = wasm_f32x4_pmax(v, wasm_i32x4_shuffle(v, v, 2, 3, 0, 1));
  float a = wasm_f32x4_extract_lane(v, 0), b = wasm_f32x4_extract_lane(v, 1);
  return a > b ? a : b;
}
/* exp(x)。Cephes の単精度版と同じ多項式 */
static inline V vexp(V x) {
  x = wasm_f32x4_pmin(wasm_f32x4_pmax(x, SPL(-87.3f)), SPL(88.3f));
  V n = wasm_f32x4_nearest(wasm_f32x4_mul(x, SPL(1.44269504088896341f)));
  V r = MADD(n, SPL(-0.693359375f), x); r = MADD(n, SPL(2.12194440e-4f), r);
  V p = SPL(1.9875691500e-4f);
  p = MADD(p, r, SPL(1.3981999507e-3f)); p = MADD(p, r, SPL(8.3334519073e-3f));
  p = MADD(p, r, SPL(4.1665795894e-2f)); p = MADD(p, r, SPL(1.6666665459e-1f));
  p = MADD(p, r, SPL(5.0000001201e-1f)); V r2 = wasm_f32x4_mul(r, r);
  p = wasm_f32x4_add(MADD(p, r2, r), SPL(1.0f));
  V e = wasm_i32x4_shl(wasm_i32x4_add(wasm_i32x4_trunc_sat_f32x4(n), wasm_i32x4_splat(127)), 23);
  return wasm_f32x4_mul(p, e);
}
/* GELU（tanh 近似）… Gemma が使う */
static inline V vgelu_tanh(V x) {
  V x3 = wasm_f32x4_mul(wasm_f32x4_mul(x, x), x);
  V y = wasm_f32x4_mul(MADD(x3, SPL(0.044715f), x), SPL(2.0f * 0.7978845608028654f));
  V s = wasm_f32x4_div(SPL(1.0f), wasm_f32x4_add(SPL(1.0f), vexp(wasm_f32x4_neg(y)))); /* (1+tanh(y/2))/2 */
  return wasm_f32x4_mul(x, s);
}
/* GELU（誤差関数）… ModernBERT が使う。Abramowitz & Stegun 7.1.26（誤差 1.5e-7 以下） */
static inline V vgelu_erf(V x) {
  V z = wasm_f32x4_mul(wasm_f32x4_abs(x), SPL(0.70710678118654752f));
  V t = wasm_f32x4_div(SPL(1.0f), MADD(z, SPL(0.3275911f), SPL(1.0f)));
  V p = SPL(1.061405429f);
  p = MADD(p, t, SPL(-1.453152027f)); p = MADD(p, t, SPL(1.421413741f));
  p = MADD(p, t, SPL(-0.284496736f)); p = MADD(p, t, SPL(0.254829592f));
  V e = wasm_f32x4_mul(wasm_f32x4_mul(p, t), vexp(wasm_f32x4_neg(wasm_f32x4_mul(z, z))));
  V half = wasm_f32x4_mul(e, SPL(0.5f));                 /* (1-erf|z|)/2 */
  V pos = wasm_f32x4_sub(SPL(1.0f), half);
  return wasm_f32x4_mul(x, wasm_v128_bitselect(half, pos, wasm_f32x4_lt(x, SPL(0.0f))));
}
static inline float fdot(const float *a, const float *b, int n) {
  V s = SPL(0), t = SPL(0); int i = 0;
  for (; i + 8 <= n; i += 8) {
    s = MADD(wasm_v128_load(a + i), wasm_v128_load(b + i), s);
    t = MADD(wasm_v128_load(a + i + 4), wasm_v128_load(b + i + 4), t);
  }
  float r = hsum(wasm_f32x4_add(s, t));
  for (; i < n; i++) r += a[i] * b[i];
  return r;
}
static inline void faxpy(float *y, const float *x, float a, int n) {
  V va = SPL(a);
  for (int i = 0; i < n; i += 4) wasm_v128_store(y + i, MADD(va, wasm_v128_load(x + i), wasm_v128_load(y + i)));
}
static void softmax(float *x, int n) {
  float m = x[0]; for (int i = 1; i < n; i++) if (x[i] > m) m = x[i];
  V s = SPL(0), vm = SPL(m); int i = 0;
  for (; i + 4 <= n; i += 4) { V e = vexp(wasm_f32x4_sub(wasm_v128_load(x + i), vm)); wasm_v128_store(x + i, e); s = wasm_f32x4_add(s, e); }
  float t = hsum(s);
  for (; i < n; i++) { x[i] = wasm_f32x4_extract_lane(vexp(SPL(x[i] - m)), 0); t += x[i]; }
  t = 1.0f / t; for (i = 0; i < n; i++) x[i] *= t;
}
/* 半精度 → 単精度（正規化数と 0 だけを想定。倍率にしか使わない） */
static inline float f16(uint16_t h) {
  union { uint32_t u; float f; } o; uint32_t e = (h >> 10) & 31, m = h & 1023, s = (uint32_t)(h & 0x8000) << 16;
  if (!e) { o.f = (float)m * 5.9604644775390625e-8f; o.u |= s; return o.f; }
  o.u = s | ((e + 112) << 23) | (m << 13); return o.f;
}

/* ---- 4bit の重み行列 ----
 * 8 行 × 32 列をひとかたまり（float の倍率 8 個 + 128 バイト）にして並べる。
 * 16 バイトの中身: 4 行 × 4 列ぶん。下 4bit が前の 4 列、上 4bit が後ろの 4 列。値は +8 してある。 */
typedef struct { float s[8]; uint8_t q[128]; } B8;
typedef struct { B8 *b; int rows, cols; } M4;
EXPORT(q4_bytes) size_t q4_bytes(int rows, int cols) { return (size_t)((rows + 7) / 8) * (cols / 32) * sizeof(B8); }
/* ファイルの並び（半精度の倍率 8 個 + 128 バイト）から、計算用の並びへ広げる */
EXPORT(q4_expand) void q4_expand(B8 *d, const uint8_t *f, int n) {
  for (int i = 0; i < n; i++, f += 144) {
    for (int j = 0; j < 8; j++) d[i].s[j] = f16((uint16_t)(f[2 * j] | f[2 * j + 1] << 8));
    for (int j = 0; j < 128; j += 16) wasm_v128_store(d[i].q + j, wasm_v128_load(f + 16 + j));
  }
}
/* 入力を 32 個ごとに 8bit へ丸める（倍率と合計も出す） */
static void quant8(const float *x, int n, int8_t *q, float *s, int32_t *sum) {
  for (int b = 0; b < n / 32; b++, x += 32, q += 32) {
    V m = SPL(0); for (int i = 0; i < 32; i += 4) m = wasm_f32x4_pmax(m, wasm_f32x4_abs(wasm_v128_load(x + i)));
    float a = hmax(m), iv = a > 0 ? 127.0f / a : 0; s[b] = a / 127.0f; V v = SPL(iv), t = wasm_i32x4_splat(0);
    for (int i = 0; i < 32; i += 16) {
      V r[4]; for (int k = 0; k < 4; k++) r[k] = wasm_i32x4_trunc_sat_f32x4(wasm_f32x4_nearest(wasm_f32x4_mul(wasm_v128_load(x + i + 4 * k), v)));
      V h0 = wasm_i16x8_narrow_i32x4(r[0], r[1]), h1 = wasm_i16x8_narrow_i32x4(r[2], r[3]);
      wasm_v128_store(q + i, wasm_i8x16_narrow_i16x8(h0, h1));
      t = wasm_i32x4_add(t, wasm_i32x4_extadd_pairwise_i16x8(wasm_i16x8_add(h0, h1)));
    }
    t = wasm_i32x4_add(t, wasm_i32x4_shuffle(t, t, 2, 3, 0, 1));
    sum[b] = wasm_i32x4_extract_lane(t, 0) + wasm_i32x4_extract_lane(t, 1);
  }
}
/* 8 行ぶんの内積。w: かたまり nb 個, x: 8bit にした入力 */
static inline void dot8(const B8 *w, const int8_t *x, const float *sx, const int32_t *sum, int nb, float *out) {
  V f0 = SPL(0), f1 = SPL(0); const V lo = wasm_i8x16_splat(15);
  for (int b = 0; b < nb; b++, w++, x += 32) {
#ifdef __wasm_relaxed_simd__
    V a0 = wasm_i32x4_splat(0), a1 = a0;
#pragma clang loop unroll(full)
    for (int p = 0; p < 4; p++) {
      V xa = wasm_v128_load32_splat(x + p * 8), xb = wasm_v128_load32_splat(x + p * 8 + 4);
      V v0 = wasm_v128_load(w->q + p * 32), v1 = wasm_v128_load(w->q + p * 32 + 16);
      a0 = wasm_i32x4_relaxed_dot_i8x16_i7x16_add(xa, wasm_v128_and(v0, lo), a0);
      a1 = wasm_i32x4_relaxed_dot_i8x16_i7x16_add(xa, wasm_v128_and(v1, lo), a1);
      a0 = wasm_i32x4_relaxed_dot_i8x16_i7x16_add(xb, wasm_u8x16_shr(v0, 4), a0);
      a1 = wasm_i32x4_relaxed_dot_i8x16_i7x16_add(xb, wasm_u8x16_shr(v1, 4), a1);
    }
#else
    /* 16bit のまま 8 回たしても 15*127*8 = 15240 であふれない */
    V l0 = wasm_i32x4_splat(0), h0 = l0, l1 = l0, h1 = l0;
#pragma clang loop unroll(full)
    for (int p = 0; p < 4; p++) {
      V xa = wasm_i16x8_load8x8(x + p * 8), xb = wasm_i32x4_shuffle(xa, xa, 2, 3, 2, 3); xa = wasm_i32x4_shuffle(xa, xa, 0, 1, 0, 1);
      V v0 = wasm_v128_load(w->q + p * 32), v1 = wasm_v128_load(w->q + p * 32 + 16);
      V n0 = wasm_v128_and(v0, lo), m0 = wasm_u8x16_shr(v0, 4), n1 = wasm_v128_and(v1, lo), m1 = wasm_u8x16_shr(v1, 4);
      l0 = wasm_i16x8_add(l0, wasm_i16x8_add(wasm_i16x8_mul(xa, wasm_u16x8_extend_low_u8x16(n0)), wasm_i16x8_mul(xb, wasm_u16x8_extend_low_u8x16(m0))));
      h0 = wasm_i16x8_add(h0, wasm_i16x8_add(wasm_i16x8_mul(xa, wasm_u16x8_extend_high_u8x16(n0)), wasm_i16x8_mul(xb, wasm_u16x8_extend_high_u8x16(m0))));
      l1 = wasm_i16x8_add(l1, wasm_i16x8_add(wasm_i16x8_mul(xa, wasm_u16x8_extend_low_u8x16(n1)), wasm_i16x8_mul(xb, wasm_u16x8_extend_low_u8x16(m1))));
      h1 = wasm_i16x8_add(h1, wasm_i16x8_add(wasm_i16x8_mul(xa, wasm_u16x8_extend_high_u8x16(n1)), wasm_i16x8_mul(xb, wasm_u16x8_extend_high_u8x16(m1))));
    }
#define FOLD(l, h) ({ V a_ = wasm_i32x4_extadd_pairwise_i16x8(l), b_ = wasm_i32x4_extadd_pairwise_i16x8(h); \
      wasm_i32x4_add(wasm_i32x4_shuffle(a_, b_, 0, 2, 4, 6), wasm_i32x4_shuffle(a_, b_, 1, 3, 5, 7)); })
    V a0 = FOLD(l0, h0), a1 = FOLD(l1, h1);
#endif
    V k = wasm_i32x4_splat(sum[b] * 8), sc = SPL(sx[b]);
    f0 = MADD(wasm_f32x4_mul(wasm_f32x4_convert_i32x4(wasm_i32x4_sub(a0, k)), wasm_v128_load(w->s)), sc, f0);
    f1 = MADD(wasm_f32x4_mul(wasm_f32x4_convert_i32x4(wasm_i32x4_sub(a1, k)), wasm_v128_load(w->s + 4)), sc, f1);
  }
  wasm_v128_store(out, f0); wasm_v128_store(out + 4, f1);
}
static int8_t *Q; static float *QS; static int32_t *QT; static int qcap;   /* 丸めた入力の置き場 */
static void need_q(int n) { if (n > qcap) { Q = mem_alloc(n); QS = mem_alloc(n / 32 * 4); QT = mem_alloc(n / 32 * 4); qcap = n; } }
/* y[n][rows] = x[n][cols] · Wᵀ。y の 1 行は (rows+7)/8*8 個ぶんの場所が要る */
static void mul4(const M4 *w, const float *x, int n, int xs, float *y, int ys) {
  int c = w->cols, nb = c / 32;
  for (int i = 0; i < n; i++) quant8(x + (size_t)i * xs, c, Q + i * c, QS + i * nb, QT + i * nb);
  for (int r = 0; r < (w->rows + 7) / 8; r++)
    for (int i = 0; i < n; i++) dot8(w->b + (size_t)r * nb, Q + i * c, QS + i * nb, QT + i * nb, nb, y + (size_t)i * ys + r * 8);
}
/* 重み行列の 1 行を取り出す（単語の埋めこみ） */
static void row4(const M4 *w, int r, float *y, float mul) {
  int nb = w->cols / 32, g = r / 8, k = r % 8; const B8 *b = w->b + (size_t)g * nb;
  for (int i = 0; i < nb; i++, b++) { float s = b->s[k] * mul;
    for (int p = 0; p < 4; p++) { const uint8_t *q = b->q + p * 32 + k * 4;
      for (int j = 0; j < 4; j++) { *(y + i * 32 + p * 8 + j) = ((int)(q[j] & 15) - 8) * s; *(y + i * 32 + p * 8 + 4 + j) = ((int)(q[j] >> 4) - 8) * s; } } }
}
/* 回転位置埋めこみ。前半と後半を組にして回す */
static void rope(float *x, int h, const float *cs) {
  int n = h / 2; const float *sn = cs + n;
  for (int i = 0; i < n; i += 4) {
    V a = wasm_v128_load(x + i), b = wasm_v128_load(x + n + i), c = wasm_v128_load(cs + i), s = wasm_v128_load(sn + i);
    wasm_v128_store(x + i, wasm_f32x4_sub(wasm_f32x4_mul(a, c), wasm_f32x4_mul(b, s)));
    wasm_v128_store(x + n + i, MADD(b, c, wasm_f32x4_mul(a, s)));
  }
}

/* ==== 直し方と問いかけを書く係（Gemma 3） ==== */
typedef struct { M4 q, k, v, o, gate, up, down; float *n1, *n2, *n3, *n4, *qn, *kn; int global; } DL;
typedef struct { int vocab, dim, layers, heads, hdim, ffn, ctx; float *rl, *rg, *norm; M4 emb; DL *l; float *K, *VV, *x, *h, *t, *u, *w, *att; float escale; } Dec;
EXPORT(dec_new) Dec *dec_new(int vocab, int dim, int layers, int heads, int hdim, int ffn, int ctx, int batch) {
  Dec *m = mem_alloc(sizeof(Dec)); m->vocab = vocab; m->dim = dim; m->layers = layers; m->heads = heads; m->hdim = hdim; m->ffn = ffn; m->ctx = ctx;
  m->l = mem_alloc(sizeof(DL) * layers); size_t kv = (size_t)layers * ctx * hdim * 4; m->K = mem_alloc(kv); m->VV = mem_alloc(kv);
  int big = ffn > heads * hdim ? ffn : heads * hdim;
  m->x = mem_alloc((size_t)batch * dim * 4); m->h = mem_alloc((size_t)batch * dim * 4); m->t = mem_alloc((size_t)batch * big * 4); m->u = mem_alloc((size_t)batch * big * 4); m->w = mem_alloc((size_t)batch * big * 4);
  m->att = mem_alloc((size_t)(ctx + 8) * 4); m->escale = __builtin_sqrtf((float)dim); need_q(batch * big); return m;
}
/* 重みの置き場所を教える。i: 何番目か, k: 種類 */
EXPORT(dec_set) void dec_set(Dec *m, int layer, int k, void *p) {
  int d = m->dim, H = m->heads * m->hdim, h = m->hdim, f = m->ffn;
  if (layer < 0) { if (k == 0) m->emb = (M4){p, m->vocab, d}; else if (k == 1) m->norm = p; else if (k == 2) m->rl = p; else m->rg = p; return; }
  DL *l = m->l + layer;
  switch (k) { case 0: l->q = (M4){p, H, d}; break; case 1: l->k = (M4){p, h, d}; break; case 2: l->v = (M4){p, h, d}; break; case 3: l->o = (M4){p, d, H}; break;
    case 4: l->gate = (M4){p, f, d}; break; case 5: l->up = (M4){p, f, d}; break; case 6: l->down = (M4){p, d, f}; break;
    case 7: l->n1 = p; break; case 8: l->n2 = p; break; case 9: l->n3 = p; break; case 10: l->n4 = p; break; case 11: l->qn = p; break; case 12: l->kn = p; break; case 13: l->global = (int)(size_t)p; }
}
static void rms(float *y, const float *x, const float *g, int n) {   /* g には 1+scale を入れてある */
  float s = fdot(x, x, n) / n; V k = SPL(1.0f / __builtin_sqrtf(s + 1e-6f));
  for (int i = 0; i < n; i += 4) wasm_v128_store(y + i, wasm_f32x4_mul(wasm_f32x4_mul(wasm_v128_load(x + i), k), wasm_v128_load(g + i)));
}
static void addn(float *y, const float *x, int n) { for (int i = 0; i < n; i += 4) wasm_v128_store(y + i, wasm_f32x4_add(wasm_v128_load(y + i), wasm_v128_load(x + i))); }
/* ids[n] を位置 pos から流しこむ。logits が 0 でなければ、最後の 1 つ（all なら全部）の点数を書く */
EXPORT(dec_eval) void dec_eval(Dec *m, const int32_t *ids, int n, int pos, float *logits, int all) {
  int d = m->dim, h = m->hdim, H = m->heads * h, f = m->ffn; float *x = m->x, *y = m->h; float as = 1.0f / __builtin_sqrtf(256.0f);
  for (int i = 0; i < n; i++) row4(&m->emb, ids[i], x + i * d, m->escale);
  for (int L = 0; L < m->layers; L++) {
    DL *l = m->l + L; const float *R = l->global ? m->rg : m->rl; float *K = m->K + (size_t)L * m->ctx * h, *W = m->VV + (size_t)L * m->ctx * h;
    for (int i = 0; i < n; i++) rms(y + i * d, x + i * d, l->n1, d);
    mul4(&l->k, y, n, d, K + (size_t)pos * h, h); mul4(&l->v, y, n, d, W + (size_t)pos * h, h); mul4(&l->q, y, n, d, m->t, H);
    for (int i = 0; i < n; i++) {
      const float *cs = R + (size_t)(pos + i) * h; float *k = K + (size_t)(pos + i) * h; rms(k, k, l->kn, h); rope(k, h, cs);
      for (int a = 0; a < m->heads; a++) { float *q = m->t + i * H + a * h; rms(q, q, l->qn, h); rope(q, h, cs); }
    }
    for (int i = 0; i < n; i++) for (int a = 0; a < m->heads; a++) {
      float *q = m->t + i * H + a * h, *o = m->u + i * H + a * h; int T = pos + i + 1;
      for (int j = 0; j < T; j++) m->att[j] = fdot(q, K + (size_t)j * h, h) * as;
      softmax(m->att, T); for (int j = 0; j < h; j += 4) wasm_v128_store(o + j, SPL(0));
      for (int j = 0; j < T; j++) if (m->att[j] > 1e-7f) faxpy(o, W + (size_t)j * h, m->att[j], h);
    }
    mul4(&l->o, m->u, n, H, y, d);
    for (int i = 0; i < n; i++) { rms(y + i * d, y + i * d, l->n2, d); addn(x + i * d, y + i * d, d); rms(y + i * d, x + i * d, l->n3, d); }
    mul4(&l->gate, y, n, d, m->t, f); mul4(&l->up, y, n, d, m->u, f);
    for (int i = 0; i < n * f; i += 4) wasm_v128_store(m->w + i, wasm_f32x4_mul(vgelu_tanh(wasm_v128_load(m->t + i)), wasm_v128_load(m->u + i)));
    mul4(&l->down, m->w, n, f, y, d);
    for (int i = 0; i < n; i++) { rms(y + i * d, y + i * d, l->n4, d); addn(x + i * d, y + i * d, d); }
  }
  if (!logits) return;
  int s = all ? 0 : n - 1, k = n - s, vs = (m->vocab + 7) / 8 * 8;
  for (int i = 0; i < k; i++) rms(y + i * d, x + (s + i) * d, m->norm, d);
  mul4(&m->emb, y, k, d, logits, vs);
}

/* ==== まちがいを見つける係（ModernBERT） ==== */
typedef struct { M4 qkv, o, wi, wo; float *n1, *n2; int global; } EL;
typedef struct { int vocab, dim, layers, heads, hdim, ffn, ctx, cls; float *rl, *rg, *en, *fn, *hn, *cw, *cb; M4 emb, dense; EL *l; float *x, *y, *t, *u, *att; } Enc;
EXPORT(enc_new) Enc *enc_new(int vocab, int dim, int layers, int heads, int ffn, int ctx, int cls) {
  Enc *m = mem_alloc(sizeof(Enc)); m->vocab = vocab; m->dim = dim; m->layers = layers; m->heads = heads; m->hdim = dim / heads; m->ffn = ffn; m->ctx = ctx; m->cls = cls;
  m->l = mem_alloc(sizeof(EL) * layers); m->x = mem_alloc((size_t)ctx * dim * 4); m->y = mem_alloc((size_t)ctx * dim * 4);
  int big = ffn * 2 > dim * 3 ? ffn * 2 : dim * 3; m->t = mem_alloc((size_t)ctx * big * 4); m->u = mem_alloc((size_t)ctx * big * 4); m->att = mem_alloc((size_t)(ctx + 8) * 4); need_q(ctx * big); return m;
}
EXPORT(enc_set) void enc_set(Enc *m, int layer, int k, void *p) {
  int d = m->dim, f = m->ffn;
  if (layer < 0) { switch (k) { case 0: m->emb = (M4){p, m->vocab, d}; break; case 1: m->en = p; break; case 2: m->fn = p; break; case 3: m->hn = p; break; case 4: m->cw = p; break; case 5: m->cb = p; break; case 6: m->rl = p; break; case 7: m->rg = p; break; case 8: m->dense = (M4){p, d, d}; } return; }
  EL *l = m->l + layer;
  switch (k) { case 0: l->qkv = (M4){p, 3 * d, d}; break; case 1: l->o = (M4){p, d, d}; break; case 2: l->wi = (M4){p, 2 * f, d}; break; case 3: l->wo = (M4){p, d, f}; break; case 4: l->n1 = p; break; case 5: l->n2 = p; break; case 6: l->global = (int)(size_t)p; }
}
static void lnorm(float *y, const float *x, const float *g, int n) {
  V s = SPL(0); for (int i = 0; i < n; i += 4) s = wasm_f32x4_add(s, wasm_v128_load(x + i));
  float mean = hsum(s) / n; V m = SPL(mean), v = SPL(0);
  for (int i = 0; i < n; i += 4) { V a = wasm_f32x4_sub(wasm_v128_load(x + i), m); v = MADD(a, a, v); }
  V k = SPL(1.0f / __builtin_sqrtf(hsum(v) / n + 1e-5f));
  for (int i = 0; i < n; i += 4) wasm_v128_store(y + i, wasm_f32x4_mul(wasm_f32x4_mul(wasm_f32x4_sub(wasm_v128_load(x + i), m), k), wasm_v128_load(g + i)));
}
/* ids[n] → out[n][cls]。文は窓（前後 64 語）より短いことを前提に、全部の語を見わたす */
EXPORT(enc_run) void enc_run(Enc *m, const int32_t *ids, int n, float *out) {
  int d = m->dim, h = m->hdim, f = m->ffn; float *x = m->x, *y = m->y; float as = 1.0f / __builtin_sqrtf((float)h);
  for (int i = 0; i < n; i++) { row4(&m->emb, ids[i], y, 1.0f); lnorm(x + i * d, y, m->en, d); }
  for (int L = 0; L < m->layers; L++) {
    EL *l = m->l + L; const float *R = l->global ? m->rg : m->rl; const float *in = x;
    if (l->n1) { for (int i = 0; i < n; i++) lnorm(y + i * d, x + i * d, l->n1, d); in = y; }
    mul4(&l->qkv, in, n, d, m->t, 3 * d);
    for (int i = 0; i < n; i++) for (int a = 0; a < m->heads; a++) { rope(m->t + i * 3 * d + a * h, h, R + i * h); rope(m->t + i * 3 * d + d + a * h, h, R + i * h); }
    for (int i = 0; i < n; i++) for (int a = 0; a < m->heads; a++) {
      const float *q = m->t + i * 3 * d + a * h; float *o = m->u + i * d + a * h;
      for (int j = 0; j < n; j++) m->att[j] = fdot(q, m->t + j * 3 * d + d + a * h, h) * as;
      softmax(m->att, n); for (int j = 0; j < h; j += 4) wasm_v128_store(o + j, SPL(0));
      for (int j = 0; j < n; j++) if (m->att[j] > 1e-7f) faxpy(o, m->t + j * 3 * d + 2 * d + a * h, m->att[j], h);
    }
    mul4(&l->o, m->u, n, d, y, d);
    for (int i = 0; i < n; i++) { addn(x + i * d, y + i * d, d); lnorm(y + i * d, x + i * d, l->n2, d); }
    mul4(&l->wi, y, n, d, m->t, 2 * f);
    for (int i = 0; i < n; i++) for (int j = 0; j < f; j += 4) wasm_v128_store(m->u + i * f + j, wasm_f32x4_mul(vgelu_erf(wasm_v128_load(m->t + i * 2 * f + j)), wasm_v128_load(m->t + i * 2 * f + f + j)));
    mul4(&l->wo, m->u, n, f, y, d);
    for (int i = 0; i < n; i++) addn(x + i * d, y + i * d, d);
  }
  for (int i = 0; i < n; i++) lnorm(y + i * d, x + i * d, m->fn, d);
  mul4(&m->dense, y, n, d, m->t, d);
  for (int i = 0; i < n; i++) {
    float *z = m->t + i * d; for (int j = 0; j < d; j += 4) wasm_v128_store(z + j, vgelu_erf(wasm_v128_load(z + j))); lnorm(z, z, m->hn, d);
    for (int c = 0; c < m->cls; c++) out[i * m->cls + c] = fdot(z, m->cw + c * d, d) + m->cb[c];
  }
}
