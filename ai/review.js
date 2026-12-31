/* 作文 1 つを読んで、赤ペンの案をならべる。
 *   ① きまり（rules.js）      … 言い切れるまちがいと、段落・かぎかっこなどの決まり
 *   ② 見つける係（finder）    … あやしい文節に印をつける
 *   ③ 書く係（writer=Gemma） … 印のところを見て、直した形を書く。まちがいでなければ「直さない」と答える。
 *      迷ったときは、書きまちがいを逆にたどった候補（edits.js）に点をつけて、いちばんこの文らしいものを選ぶ
 *   ④ 見つける係がもう一度読む … 直した文があやしくなくなったかを確かめる
 *   ⑤ 書く係が、くわしく書きたくなる問いかけを考える
 * ②③④の意見を合わせて、確かなものだけを出すので、正しい文に赤を入れてしまうことが少ない。 */
import { regions } from './text.js';
import { applied, bandOf, explain, formChecks, gradeOf, lookAgain, splitSentences } from './rules.js';

// tools/gemma/train/gem_data.py と同じ印の番号
const FIX = 4,
  ASK = 5,
  L = 6,
  R = 7,
  SEP = 8,
  OK = 9,
  BAND = { 低: 10, 中: 11, 高: 12 },
  BOS = 2,
  EOS = 1;
/* find   … 見つける係が、これより強くあやしいと思ったところを、書く係に見せる
 * margin … 候補の点（logp の合計）が、いちばんよいものからこれより離れたら、そこで計算をやめる
 * steps  … 候補に点をつけるときの、計算の回数の上限
 * top    … 見つける係に読み直してもらう候補の数
 * pick   … 候補のえらび方。[点の重み, 書きまちがいを逆にたどった形にたす点, 読み直したときの自然さの重み]
 * judge  … その直し方が正しい確からしさを出す式の重み。[切片, 見つける係のあやしさ, 書く係の「直す」の強さ, 読み直したときの自然さ, 候補の点, 2 番めとの差]
 * show   … 確からしさがこれより高いものだけを出す
 * look   … 直し方が決まらなくても、これより強くあやしければ「読み直してみよう」と伝える
 * asks   … 問いかけの数の上限
 * pick と judge は、評価用とは別の文で合わせた値（tools/gemma/train/fit.py）。部品を作り直したら、合わせ直すこと */
export const DEFAULTS = {
  find: 0.3,
  margin: 5,
  steps: 40,
  top: 6,
  pick: [1, 1, 0.4],
  judge: [-2, 0.5, 0.4, 0.4, 0.2, 0.3],
  show: 0.5,
  look: 0.9,
  asks: 3,
};
/** 確からしさ（0〜1）を、足し算できる形にする */
const logit = (p) => Math.log(Math.max(p, 1e-4) / Math.max(1 - p, 1e-4));
const KANA = /^[ぁ-んァ-ヶー、。！？「」『』（）・…〜 　]*$/;

export class Reviewer {
  constructor({ rules, phrases, edits, finder, writer, opt = {} }) {
    Object.assign(this, { rules, ph: phrases, edits, f: finder, w: writer });
    this.opt = { ...DEFAULTS, ...opt };
    this.seen = [];
  }
  /** 文の各語が「まちがい」である確からしさ */
  find(s) {
    const { ids, off } = this.f.tok.encode(s),
      p = new Float32Array(ids.length);
    // 絵文字や、よその国の文字ばかりが続く文は、1 字が 3〜4 語になって入りきらない。読めない文なので、何も言わない
    if (ids.length > this.f.net.ctx) return { off, p };
    const o = this.f.net.run(ids),
      k = this.f.net.cfg.cls;
    for (let i = 0; i < ids.length; i++) {
      let m = -Infinity,
        t = 0;
      for (let c = 0; c < k; c++) m = Math.max(m, o[i * k + c]);
      for (let c = 0; c < k; c++) t += Math.exp(o[i * k + c] - m);
      p[i] = 1 - Math.exp(o[i * k] - m) / t;
    }
    return { off, p };
  }
  /** 印の列を流しこんで、続きを書かせる → { ids, sum, logp, pOk, first }。
   *  sum は点（logp）の合計、logp はその平均、pOk は「直さない」と答える確からしさ、first は 1 語目の点の表 */
  gen(prompt, max, { temp = 0, rnd = Math.random, bad } = {}) {
    if (prompt.length > this.w.net.ctx - 8) return { ids: [], sum: -99, logp: -99, pOk: 1 }; // 読めない文（find と同じ）
    // 前に読ませた列と先頭が同じところは、計算し直さない（言い直しや、同じ文のべつの印のとき速くなる）
    let same = 0;
    while (same < prompt.length - 1 && this.seen[same] === prompt[same]) same++;
    let lg = this.w.net.eval(prompt.slice(same), same),
      pos = prompt.length,
      sum = 0;
    const ids = [],
      first = lg.slice();
    let pOk = 0;
    this.seen = prompt.slice();
    for (let n = 0; n < max; n++) {
      let m = -Infinity;
      for (let i = 0; i < lg.length; i++) if (lg[i] > m) m = lg[i];
      let z = 0;
      for (let i = 0; i < lg.length; i++) z += Math.exp(lg[i] - m);
      if (!n) pOk = Math.exp(lg[OK] - m) / z;
      let t = 0;
      const P = (i) => Math.exp(lg[i] - m) / z;
      if (!temp) {
        let b = -Infinity;
        for (let i = 0; i < lg.length; i++)
          if (lg[i] > b && !(bad && bad(i, n))) {
            b = lg[i];
            t = i;
          }
      } else {
        const c = [];
        for (let i = 0; i < lg.length; i++) if (lg[i] > m - 4 && !(bad && bad(i, n))) c.push([i, Math.exp((lg[i] - m) / temp)]);
        let u = rnd() * c.reduce((s, x) => s + x[1], 0);
        for (const [i, v] of c) {
          u -= v;
          t = i;
          if (u <= 0) break;
        }
      }
      sum += Math.log(Math.max(1e-9, P(t)));
      if (t === EOS) break;
      ids.push(t);
      if (pos >= this.w.net.ctx - 1) break;
      this.seen[pos] = t;
      lg = this.w.net.eval([t], pos++);
    }
    return { ids, sum, logp: sum / (ids.length + 1), pOk, first };
  }
  /** 候補 list のうち、prompt の続きとしてありそうなものを、書く係に選ばせる → [[候補, 点], …]（よい順、多くて top 個）。
   *  候補を 1 語ずつの枝分かれにして、いま点の高い枝から先に計算する。ほとんどの枝は、計算しないで済む */
  rank(prompt, first, list) {
    const { margin, steps, top } = this.opt,
      { net, tok } = this.w,
      ids = list.map((x) => [...tok.encode(x), EOS]),
      out = [],
      open = []; // まだ計算していない枝 { path: 語の列, who: ここを通る候補, v: ここまでの点 }
    const grow = (path, who, sum, lg) => {
      let m = -Infinity,
        z = 0;
      for (const v of lg) if (v > m) m = v;
      for (const v of lg) z += Math.exp(v - m);
      const by = new Map();
      for (const i of who) {
        const t = ids[i][path.length];
        if (by.has(t)) by.get(t).push(i);
        else by.set(t, [i]);
      }
      for (const [t, w] of by) open.push({ path: [...path, t], who: w, v: sum + lg[t] - m - Math.log(z) });
    };
    grow([], [...list.keys()], 0, first);
    for (let left = steps; open.length && out.length < top;) {
      let k = 0;
      for (let i = 1; i < open.length; i++) if (open[i].v > open[k].v) k = i;
      const { path, who, v } = open.splice(k, 1)[0];
      if (out.length && v < out[0][1] - margin) break;
      if (path[path.length - 1] === EOS) {
        out.push([list[who[0]], v]);
        continue;
      }
      // いま覚えている列と同じところまでは、計算し直さない
      const all = [...prompt, ...path];
      let same = 0;
      while (same < all.length - 1 && this.seen[same] === all[same]) same++;
      if (left <= 0 || all.length >= net.ctx) continue;
      left -= Math.min(path.length, all.length - same);
      this.seen = all;
      grow(path, who, v, net.eval(all.slice(same), same));
    }
    return out;
  }
  /** 印のところを直す → { right, pOk, sum, prompt, first } */
  fix(s, a, z) {
    const e = (t) => this.w.tok.encode(t),
      prompt = [BOS, FIX, ...e(s.slice(0, a)), L, ...e(s.slice(a, z)), R, ...e(s.slice(z)), SEP],
      r = this.gen(prompt, z - a + 10, { bad: (i, n) => n > 0 && i === OK });
    const right = r.ids[0] === OK ? s.slice(a, z) : this.w.tok.decode(r.ids);
    return { right: right.trim(), pOk: r.pOk, sum: r.sum, prompt, first: r.first };
  }
  /** a〜z を right に置きかえた文を、見つける係が読んだときの、そこのあやしさ */
  again(u, a, z, right) {
    const { off, p } = this.find(u.slice(0, a) + right + u.slice(z));
    let q = 0;
    off.forEach(([i, j], n) => {
      if (j > i && i < a + right.length && j > a) q = Math.max(q, p[n]);
    });
    return q;
  }
  /** 直し方 1 つの確からしさ。c: 見つける係のあやしさ、pOk: 書く係の「直さない」、q: 読み直したときのあやしさ、v: 候補の点、gap: 2 番めとの差 */
  judge(c, pOk, q, v, gap) {
    const x = [1, logit(c), -logit(pOk), -logit(q), Math.max(-8, v), Math.min(6, gap)];
    return 1 / (1 + Math.exp(-this.opt.judge.reduce((t, w, i) => t + w * x[i], 0)));
  }
  /** 印のところの直し方を決める → { right, sure }。確かなものが無ければ right は無い */
  mend(u, a, z, c) {
    const { pick, show, margin } = this.opt,
      w = u.slice(a, z),
      { right, pOk, sum, prompt, first } = this.fix(u, a, z),
      fits = (x) => x !== w && plausible(w, x);
    // 書く係に迷いがなく、読み直してもおかしくなければ、それで決まり
    if (fits(right) && sum > -1) {
      const sure = this.judge(c, pOk, this.again(u, a, z, right), sum, margin);
      if (sure > 0.9) return { right, sure };
    }
    // いちばんうまくいっても届かないなら、候補をならべない
    if (this.judge(c, pOk, 0, 0, 6) < show) return {};
    const list = this.edits.list(w, u.slice(z)),
      set = new Set(list),
      top = this.rank(prompt, first, fits(right) ? [...set.add(right)] : list)
        .filter(([x]) => fits(x))
        .map(([x, v]) => {
          const q = this.again(u, a, z, x);
          return { x, v, q, s: pick[0] * v + (list.includes(x) ? pick[1] : 0) - pick[2] * logit(q) };
        })
        .sort((x, y) => y.s - x.s);
    if (!top.length) return {};
    const [{ x, v, q, s }, next] = top,
      sure = this.judge(c, pOk, q, v, next ? s - next.s : 6);
    return sure < show ? {} : { right: x, sure };
  }
  ask(band, title, prev, s, o) {
    const e = (t) => this.w.tok.encode(t),
      r = this.gen([BOS, ASK, BAND[band], ...e(title), SEP, ...e(prev), L, ...e(s), R], 32, { ...o, bad: (i) => i === OK });
    return { q: this.w.tok.decode(r.ids), logp: r.logp };
  }

  /** content の案を集める。step(進みぐあい 0〜1, 言葉) を呼びながら進む */
  async run({ title = '', klass = '', content = '' }, { step = () => {}, stopped = () => false } = {}) {
    const g = gradeOf(klass),
      band = bandOf(g),
      S = splitSentences(content),
      out = [],
      o = this.opt,
      tick = async (v, t) => {
        step(v, t);
        await new Promise((r) => setTimeout(r));
        if (stopped()) throw new Error('やめました');
      };
    const touched = new Set(),
      doubt = new Set(),
      clean = [];
    for (let k = 0; k < S.length; k++) {
      const x = S[k];
      await tick((k / S.length) * 0.6, 'まちがいをさがしています');
      const hits = this.rules.scan(x.s),
        ap = applied(x.s, hits);
      let ruled = []; // この文の中で、きまりが直したところ
      clean[k] = ap.text;
      for (const h of hits) {
        const B = this.ph.bounds(x.s);
        let a = Math.max(...B.filter((b) => b <= h.a)),
          z = Math.min(...B.filter((b) => b >= h.z));
        while (z > h.z && '、。！？」』'.includes(x.s[z - 1])) z--;
        if (z - a > 14 || hits.some((y) => y !== h && y.a < z && y.z > a)) {
          a = h.a;
          z = h.z;
        }
        while (a < h.a && '「『（'.includes(x.s[a])) a++;
        const w = x.s.slice(a, z),
          r = x.s.slice(a, h.a) + h.right + x.s.slice(h.z, z);
        ruled.push({ start: x.start + a, end: x.start + z, wrong: w, right: r, comment: explain(w, r, band), kind: 'fix', sure: 0.99, by: 'rule' });
        out.push(ruled[ruled.length - 1]);
        touched.add(k);
      }
      if (!this.f || !this.w) continue;
      const t = ap.text,
        done = [],
        near = (A, Z) => ruled.filter((y) => x.start + A < y.end && y.start < x.start + Z);
      for (const [p, e] of windows(t, this.ph)) {
        const u = t.slice(p, e);
        let { off, p: pr } = this.find(u);
        for (const [a, z, c] of regions(this.ph, u, off, pr, o.find)) {
          if (stopped()) throw new Error('やめました');
          const w = u.slice(a, z),
            r = this.mend(u, a, z, c);
          if (c >= o.find) doubt.add(k);
          if (!r.right) {
            // とてもあやしいのに、直し方が決まらなかったところは「読み直してみよう」とだけ伝える
            const A = ap.back(p + a),
              Z = ap.back(p + z, true);
            if (c >= o.look && Z - A <= 16 && !near(A, Z).length && !done.some(([m, n]) => A < n && m < Z)) {
              done.push([A, Z]);
              out.push({
                start: x.start + A,
                end: x.start + Z,
                wrong: x.s.slice(A, Z),
                right: '',
                comment: lookAgain(x.s.slice(A, Z), band),
                kind: 'look',
                sure: 0.4 * c,
                by: 'ai',
              });
            }
            continue;
          }
          const { right, sure } = r;
          let [wa, wz, wr] = trim(u, a, z, right, this.ph),
            A = ap.back(p + wa),
            Z = ap.back(p + wz, true);
          const same = near(A, Z);
          if (same.length) {
            // きまりで直した文節に、もう 1 つまちがいがあった。赤ペンが重ならないように、1 つにまとめる
            if (sure < 0.5) continue;
            const A2 = Math.min(A, ...same.map((y) => y.start - x.start)),
              Z2 = Math.max(Z, ...same.map((y) => y.end - x.start));
            wr = t.slice(ap.to(A2), p + wa) + wr + t.slice(p + wz, ap.to(Z2));
            A = A2;
            Z = Z2;
          }
          const ow = x.s.slice(A, Z);
          if (done.some(([m, n]) => A < n && m < Z) || ow === wr) continue;
          for (const y of same) out.splice(out.indexOf(y), 1);
          ruled = ruled.filter((y) => !same.includes(y));
          done.push([A, Z]);
          out.push({ start: x.start + A, end: x.start + Z, wrong: ow, right: wr, comment: explain(ow, wr, band), kind: 'fix', sure, by: 'ai' });
          touched.add(k);
          clean[k] = clean[k].replace(w, right);
        }
      }
    }
    await tick(0.62, '段落や、かぎかっこを見ています');
    for (const f of formChecks(
      content,
      S.filter((_, k) => !touched.has(k) && !doubt.has(k)),
      band,
    ))
      if (!out.some((y) => y.start < f.end && f.start < y.end)) out.push(f);
    if (this.w && o.asks) {
      const n = Math.min(o.asks, Math.max(1, Math.round(content.length / 90))),
        C = pick(S, clean, n + 3),
        asked = [];
      let k = 0;
      const seed = [...content].reduce((h, c) => (h * 31 + c.codePointAt(0)) >>> 0, 7);
      let rs = seed;
      const rnd = () => (rs = (rs * 1664525 + 1013904223) >>> 0) / 4294967296;
      for (const i of C) {
        await tick(0.65 + 0.35 * (k++ / C.length), '問いかけを考えています');
        const s = clean[i].slice(0, 60),
          prev = i && S[i - 1].para === S[i].para ? clean[i - 1].slice(-40) : '';
        for (let tr = 0; tr < 3; tr++) {
          const r = this.ask(band, title.slice(0, 20), prev, s, tr ? { temp: 0.7, rnd } : {});
          r.q = r.q.trim();
          if (!goodAsk(r.q, content + title, g)) continue;
          if (asked.some((y) => alike(y.q, r.q))) continue;
          asked.push({ ...r, i });
          break;
        }
      }
      asked.sort((a, b) => b.logp - a.logp);
      const keep = [];
      for (const a of asked) if (keep.length < n) keep.push(a);
      for (const { q, i, logp } of keep) {
        const x = S[i],
          tail = this.ph.bounds(x.s),
          a = Math.max(0, tail[Math.max(0, tail.length - 3)]);
        out.push({ start: x.start + a, end: x.end, wrong: '', right: '', quote: x.s, comment: q, kind: 'ask', sure: Math.exp(logp), by: 'ai' });
      }
    }
    step(1, 'できました');
    return out.sort((a, b) => a.start - b.start || a.end - b.end);
  }
}
/** 長い文は、読点や文節で切って 60 字までの窓にする */
export function windows(t, ph, max = 60) {
  if (t.length <= max) return [[0, t.length]];
  const B = ph.bounds(t),
    o = [];
  let a = 0;
  while (t.length - a > max) {
    const c = B.filter((b) => b > a + 15 && b <= a + max),
      v = c.filter((b) => t[b - 1] === '、'),
      z = v.length ? v[v.length - 1] : c.length ? c[c.length - 1] : a + max;
    o.push([a, z]);
    a = z;
  }
  if (a < t.length) o.push([a, t.length]);
  return o;
}
/** 直した形として、ありえる範囲か */
export function plausible(w, r) {
  if (!r || /[<>▁\uFFFD]/.test(r) || Math.abs(r.length - w.length) > 5 || r.length > w.length * 2 + 3) return false;
  const same = lcs(w, r);
  return same >= Math.min(w.length, r.length) * (w.length <= 3 ? 0.3 : 0.5);
}
function lcs(a, b) {
  let p = new Uint8Array(b.length + 1);
  for (const x of a) {
    const q = new Uint8Array(b.length + 1);
    for (let j = 1; j <= b.length; j++) q[j] = x === b[j - 1] ? p[j - 1] + 1 : Math.max(p[j], q[j - 1]);
    p = q;
  }
  return p[b.length];
}
/** 前後の、変わっていない文節を外して、赤を入れる場所を短くする */
function trim(s, a, z, r, ph) {
  let p = 0;
  const w = s.slice(a, z);
  while (p < w.length && p < r.length && w[p] === r[p]) p++;
  let q = 0;
  while (q < w.length - p && q < r.length - p && w[w.length - 1 - q] === r[r.length - 1 - q]) q++;
  const B = ph.bounds(s).map((b) => b - a),
    x = Math.max(0, ...B.filter((b) => b >= 0 && b <= p && (b < p || w.length - q > p || b === p))),
    e = w.length - q,
    y = Math.min(w.length, ...B.filter((b) => b >= Math.max(e, x + 1) && b <= w.length));
  let A = x === p && p > 0 && e <= p ? Math.max(0, ...B.filter((b) => b >= 0 && b < p)) : x,
    Z = y;
  while (Z > Math.max(e, A + 1) && '、。！？」'.includes(w[Z - 1])) Z--;
  return [a + A, a + Z, r.slice(A, r.length - (w.length - Z))];
}
const RICH =
  /楽し|たのし|うれし|嬉し|悲し|かなし|くやし|悔し|こわ|怖|おもしろ|面白|おいし|きれい|すご|びっくり|おどろ|驚|がんば|頑張|どきどき|ドキドキ|わくわく|つかれ|疲れ|きもち|気もち|気持ち|よかった|良かった|かわい|さびし|大好|好き|うまく|でき(た|ま)/;
const DEED =
  /見|み(た|ま)|聞|き(いた|きま)|行|い(った|きま)|食べ|たべ|作|つく|遊|あそ|走|はし|泳|およ|話|はな(し|す)|読|よ(ん|み)|書|かい|かき|歌|うた|買|かい|もら|登|のぼ|乗|の(った|りま)|見つけ|みつけ|勝|か(った|ちま)|負|まけ|練習|れんしゅう|しました|した。/;
/** 問いかけをする文を選ぶ。気持ちや、したことを短く書いた文を先に。作文ぜんたいに散らす */
function pick(S, clean, n) {
  const c = S.map((x, i) => {
    const s = clean[i],
      m = s.length;
    let v = 0;
    if (m < 7 || m > 58 || /[？?]/.test(s) || /^[「『]/.test(s)) return [i, -1];
    v += RICH.test(s) ? 2 : 0;
    v += DEED.test(s) ? 1 : 0;
    v += m < 26 ? 0.6 : 0;
    v += /から|ので|ため/.test(s) ? -0.3 : 0;
    if (i === 0) v -= 0.4;
    return [i, v];
  }).filter((x) => x[1] > 0);
  const o = [];
  const area = (i) => Math.floor((i / Math.max(1, S.length)) * n);
  const rest = c.sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  for (const pass of [0, 1])
    for (const [i] of rest) {
      if (o.length >= n) break;
      if (o.includes(i) || (!pass && o.some((j) => area(j) === area(i)))) continue;
      o.push(i);
    }
  return o;
}
/** 子どもに見せてよい問いかけか */
export function goodAsk(q, text, grade) {
  if (q.length < 7 || q.length > 40 || !/？$/.test(q) || /[A-Za-z<>▁\uFFFD]/.test(q) || (q.match(/？/g) || []).length > 2) return false;
  if (/(.{2,6})\1\1/.test(q) || (/殺|死|バカ|ばか|きらい|嫌い|だめ|ダメ/.test(q) && !/殺|死|きらい|嫌い|だめ|ダメ/.test(text))) return false;
  // 作文に出てこない漢字の名詞やカタカナの言葉を、かってに持ちこんでいないか
  const w = q.match(/[ァ-ヶー]{3,}/g) || [];
  return w.every((x) => text.includes(x));
}
const tailOf = (q) => q.replace(/[？?、。「」]/g, '').slice(-9),
  alike = (a, b) => a === b || tailOf(a) === tailOf(b);
export { KANA };
