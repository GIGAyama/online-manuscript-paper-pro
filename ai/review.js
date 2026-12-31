/* 作文 1 つを読んで、赤ペンの案をならべる。
 *   ① きまり（rules.js）      … 言い切れるまちがいと、段落・かぎかっこなどの決まり
 *   ② 見つける係（finder）    … あやしい文節に印をつける
 *   ③ 書く係（writer=Gemma） … 印のところを見て、直した形を書く。まちがいでなければ「直さない」と答える。
 *      書きまちがいを逆にたどった候補（edits.js）にも点をつけて、いちばんこの文らしいものを選ぶ
 *   ④ 見つける係がもう一度読む … 直した文があやしくなくなったかを確かめる
 *   ⑤ 書く係が、くわしく書きたくなる問いかけを考える。場面ごとの問いの型（asks.js）と、自分で書いた問いをくらべて選ぶ
 * ②③④の意見を合わせて、確かなものだけを出すので、正しい文に赤を入れてしまうことが少ない。 */
import { tender } from './asks.js';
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
 * judge  … その直し方が正しい確からしさを出す式の重み。[切片, 見つける係のあやしさ, 読み直したときの自然さ, 2 番めの候補との差, 書きまちがいを逆にたどった形か]
 * show   … 確からしさがこれより高いもの（当たりのほうが、はずれより多いと見こまれるもの）だけを出す
 * sure   … 確からしさがこれより高いものには、先生がたしかめる画面で、はじめから印を入れておく
 * look   … 直し方が決まらなくても、これより強くあやしければ「読み直してみよう」と伝える
 * asks   … 問いかけの数の上限
 * askRank … 問いの型から選ぶときの、margin・steps・top
 * askFree … 書く係が自由に書いた問いは、1 語あたりの点がこれより高いものだけを使う
 * pick と judge は、評価用とは別の文で合わせた値（tools/gemma/train/fit.py）。部品を作り直したら、合わせ直すこと */
export const DEFAULTS = {
  find: 0.3,
  margin: 5,
  steps: 40,
  top: 6,
  pick: [0.6, 5, 1.3],
  judge: [-6.434, 0.483, 0.543, 0.369, 1.297],
  show: 0.5,
  sure: 0.7,
  look: 0.9,
  asks: 3,
  askRank: { margin: 4, steps: 60, top: 1 },
  askFree: -0.5,
};
/** 確からしさ（0〜1）を、足し算できる形にする */
const logit = (p) => Math.log(Math.max(p, 1e-4) / Math.max(1 - p, 1e-4));
const KANA = /^[ぁ-んァ-ヶー、。！？「」『』（）・…〜 　]*$/;

export class Reviewer {
  constructor({ rules, phrases, edits, asks, finder, writer, opt = {} }) {
    Object.assign(this, { rules, ph: phrases, edits, asks, f: finder, w: writer });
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
  /** 印の列を流しこんで、続きを書かせる → { ids, logp, first }。logp は 1 語あたりの点、first は 1 語目の点の表 */
  gen(prompt, max, { bad } = {}) {
    if (prompt.length > this.w.net.ctx - 8) return { ids: [], logp: -99 }; // 読めない文（find と同じ）
    // 前に読ませた列と先頭が同じところは、計算し直さない（言い直しや、同じ文のべつの印のとき速くなる）
    let same = 0;
    while (same < prompt.length - 1 && this.seen[same] === prompt[same]) same++;
    let lg = this.w.net.eval(prompt.slice(same), same),
      pos = prompt.length,
      sum = 0;
    const ids = [],
      first = lg.slice();
    this.seen = prompt.slice();
    for (let n = 0; n < max; n++) {
      let m = -Infinity;
      for (let i = 0; i < lg.length; i++) if (lg[i] > m) m = lg[i];
      let z = 0;
      for (let i = 0; i < lg.length; i++) z += Math.exp(lg[i] - m);
      let t = 0,
        b = -Infinity;
      for (let i = 0; i < lg.length; i++)
        if (lg[i] > b && !(bad && bad(i, n))) {
          b = lg[i];
          t = i;
        }
      sum += Math.log(Math.max(1e-9, Math.exp(b - m) / z));
      if (t === EOS) break;
      ids.push(t);
      if (pos >= this.w.net.ctx - 1) break;
      this.seen[pos] = t;
      lg = this.w.net.eval([t], pos++);
    }
    return { ids, logp: sum / (ids.length + 1), first };
  }
  /** 候補 list のうち、prompt の続きとしてありそうなものを、書く係に選ばせる → [[候補, 点], …]（よい順、多くて top 個）。
   *  候補を 1 語ずつの枝分かれにして、いま点の高い枝から先に計算する。ほとんどの枝は、計算しないで済む */
  rank(prompt, first, list, { margin, steps, top } = this.opt) {
    const { net, tok } = this.w,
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
  /** 印のところを、書く係に自由に直させる → { right, prompt, first } */
  fix(s, a, z) {
    const e = (t) => this.w.tok.encode(t),
      prompt = [BOS, FIX, ...e(s.slice(0, a)), L, ...e(s.slice(a, z)), R, ...e(s.slice(z)), SEP],
      r = this.gen(prompt, z - a + 10, { bad: (i, n) => n > 0 && i === OK });
    const right = r.ids[0] === OK ? s.slice(a, z) : this.w.tok.decode(r.ids);
    return { right: right.trim(), prompt, first: r.first };
  }
  /** a〜z を right に置きかえた文を、見つける係が読んだときの、そこのあやしさ */
  again(u, a, z, right) {
    const { off, p } = this.find(u.slice(0, a) + right + u.slice(z));
    if (off.length > this.f.net.ctx) return 1;
    let q = 0;
    off.forEach(([i, j], n) => {
      if (j > i && i < a + right.length && j > a) q = Math.max(q, p[n]);
    });
    return q;
  }
  /** 印のところの直し方を決める → { right, sure }。確かなものが無ければ right は無い */
  mend(u, a, z, c) {
    const { pick, judge, show } = this.opt,
      w = u.slice(a, z),
      fits = (x) => x !== w && plausible(w, x),
      { right, prompt, first } = this.fix(u, a, z);
    if (!first) return {};
    const list = new Set(this.edits.list(w, u.slice(z))),
      all = fits(right) && !list.has(right) ? [...list, right] : [...list];
    // 書きまちがいを逆にたどった形と、書く係が自由に書いた形を、同じ点のつけ方でくらべる
    const [best, next] = this.rank(prompt, first, all)
      .filter(([x]) => fits(x))
      .map(([x, v]) => {
        const like = -logit(this.again(u, a, z, x)),
          known = list.has(x) ? 1 : 0;
        return { x, like, known, s: pick[0] * v + pick[1] * known + pick[2] * like };
      })
      .sort((x, y) => y.s - x.s);
    if (!best) return {};
    const gap = next ? Math.min(6, best.s - next.s) : 6,
      sum = [1, logit(c), best.like, gap, best.known].reduce((t, x, i) => t + judge[i] * x, 0),
      sure = 1 / (1 + Math.exp(-sum));
    return sure < show ? {} : { right: best.x, sure };
  }
  /** 文 s への問いかけを 1 つ決める → { q, logp, others }。others は、先生が取りかえられるほかの候補。合うものが無ければ null。ok(q) は、出してよい問いか。
   *  list（場面ごとの型から作った候補）があれば、その中から書く係がいちばん合うものを選ぶ。
   *  list が無ければ、書く係が自由に書く。作文に合わないことを書くことがあるので、確かめを通ったものだけにする */
  ask(band, title, prev, s, ok, list) {
    const e = (t) => this.w.tok.encode(t),
      prompt = [BOS, ASK, BAND[band], ...e(title), SEP, ...e(prev), L, ...e(s), R];
    if (list) {
      const all = list.filter(ok),
        { first } = this.gen(prompt, 0),
        [b] = first ? this.rank(prompt, first, all, this.opt.askRank) : [];
      return b ? { q: b[0], logp: b[1] / (e(b[0]).length + 1), others: all.filter((x) => x !== b[0]) } : null;
    }
    const { ids, logp } = this.gen(prompt, 32, { bad: (i) => i === OK }),
      q = this.w.tok.decode(ids).trim();
    if (logp < this.opt.askFree || !ok(q) || !this.asks.fits(q, s, title + prev)) return null;
    // 言葉としておかしな問い（「だれとなんを話しましたか？」など）は、見つける係が気づく
    return Math.max(...this.find(q).p) < this.opt.find ? { q, logp, others: [] } : null;
  }

  /** 文 x の中で、問いかけをつける場所（うしろの 2 文節）→ [開始, 終わり]。直すところ out とは重ねない。重なると、紙の上でどちらかが見えなくなる。
   *  空いている所が無ければ null */
  spot(x, out) {
    const W = this.ph.words(x.s);
    for (let k = W.length - 1; k > 0; k--)
      for (const n of [2, 1]) {
        const a = x.start + W[Math.max(0, k - n)],
          z = x.start + W[k];
        if (/[ぁ-んァ-ヶ一-龠]/.test(x.s.slice(a - x.start, z - x.start)) && !out.some((y) => y.start < z && a < y.end)) return [a, z];
      }
    return null;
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
      const exact = new Map(); // それぞれの、変わる字だけの場所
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
        exact.set(ruled[ruled.length - 1], h);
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
          if (same.length && sure < o.sure) {
            // きまりの直しは確か、AI の直しは自信がない。1 つにまとめると、確かなほうの印まで外れるので、分けられるときは、変わる字だけに分ける
            const [m, n] = differ(w, right),
              A1 = ap.back(p + a + m),
              Z1 = ap.back(p + z - n, true);
            if (w.length - n > m && same.every((y) => Z1 <= exact.get(y).a || A1 >= exact.get(y).z)) {
              for (const y of same) {
                const h = exact.get(y);
                Object.assign(y, { start: x.start + h.a, end: x.start + h.z, wrong: x.s.slice(h.a, h.z), right: h.right });
                y.comment = explain(y.wrong, y.right, band);
              }
              const [one, two] = [x.s.slice(A1, Z1), right.slice(m, right.length - n)],
                comment = `「${one}」→「${two}」` + explain(w, right, band).slice(w.length + right.length + 5);
              done.push([A1, Z1]);
              out.push({ start: x.start + A1, end: x.start + Z1, wrong: one, right: two, comment, kind: 'fix', sure, by: 'ai' });
              touched.add(k);
              clean[k] = clean[k].replace(w, right);
              continue;
            }
          }
          if (same.length) {
            // きまりで直した文節に、もう 1 つまちがいがあった。赤ペンが重ならないように、1 つにまとめる
            const A2 = Math.min(A, ...same.map((y) => y.start - x.start)),
              Z2 = Math.max(Z, ...same.map((y) => y.end - x.start));
            wr = t.slice(ap.to(A2), p + wa) + wr + t.slice(p + wz, ap.to(Z2));
            A = A2;
            Z = Z2;
          }
          // 文字をたすだけの直しで、赤を入れる場所が空になったら、となりの 1 字をふくめる
          if (Z <= A && Z < x.s.length) wr += x.s[Z++];
          else if (Z <= A && A) wr = x.s[--A] + wr;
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
        lists = clean.map((s) => this.asks.list(s.slice(0, 60), band)),
        spots = S.map((x) => this.spot(x, out)),
        C = pick(S, clean, n + 3, title, (i) => lists[i].length > 0).filter((i) => spots[i]),
        asked = [];
      // 場面に合う型のある文から先に。1 つも無いときだけ、書く係に自由に書いてもらう
      for (const typed of [true, false])
        for (const i of C) {
          if (asked.length >= (typed ? n : 1) || (typed && !lists[i].length)) continue;
          await tick(0.65 + 0.35 * (asked.length / n), '問いかけを考えています');
          const prev = i && S[i - 1].para === S[i].para ? clean[i - 1].slice(-40) : '',
            ok = (q) => goodAsk(q, content + title) && !asked.some((y) => alike(y.q, q)),
            r = this.ask(band, title.slice(0, 20), prev, clean[i].slice(0, 60), ok, typed && lists[i]);
          if (r) asked.push({ ...r, i });
        }
      for (const { q, i, logp, others } of asked) {
        out.push({
          start: spots[i][0],
          end: spots[i][1],
          wrong: '',
          right: '',
          quote: S[i].s,
          comment: q,
          others,
          kind: 'ask',
          sure: Math.exp(logp),
          by: 'ai',
        });
      }
    }
    step(1, 'できました');
    // on … 先生がたしかめる画面で、はじめから印を入れておくか。自信のないものと、直し方が決まらなかったものには入れない
    for (const x of out) x.on = x.kind === 'ask' || (x.kind !== 'look' && x.sure >= o.sure);
    return out.sort((a, b) => a.start - b.start || a.end - b.end);
  }
}
/** 2 つの言葉の、はじめと終わりの同じ字の数 → [はじめ, 終わり] */
function differ(w, r) {
  let p = 0,
    q = 0;
  while (p < w.length && p < r.length && w[p] === r[p]) p++;
  while (q < w.length - p && q < r.length - p && w[w.length - 1 - q] === r[r.length - 1 - q]) q++;
  return [p, q];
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
/** 赤を入れる場所を、変わった文節だけに短くする → [開始, 終わり, 直した形]（位置は s の中）。
 *  文節は、直したあとの文で見る（まちがった文は、切れ目もくずれているので） */
export function trim(s, a, z, r, ph) {
  const t = s.slice(0, a) + r + s.slice(z);
  let p = 0,
    q = 0;
  while (p < s.length && p < t.length && s[p] === t[p]) p++;
  while (q < s.length - p && q < t.length - p && s[s.length - 1 - q] === t[t.length - 1 - q]) q++;
  const e = t.length - q,
    W = ph.words(t);
  let A = Math.max(0, ...W.filter((b) => b < p || (b === p && e > p))),
    Z = Math.min(t.length, ...W.filter((b) => b >= Math.max(e, A + 1)));
  while (Z > Math.max(e, A + 1) && '、。！？」』）'.includes(t[Z - 1])) Z--;
  while (A < p && '「『（'.includes(t[A])) A++;
  return [A, s.length - (t.length - Z), t.slice(A, Z)];
}
const RICH =
  /楽し|たのし|うれし|嬉し|悲し|かなし|くやし|悔し|こわ|怖|おもしろ|面白|おいし|きれい|すご|びっくり|おどろ|驚|がんば|頑張|どきどき|ドキドキ|わくわく|つかれ|疲れ|きもち|気もち|気持ち|よかった|良かった|かわい|さびし|大好|好き|うまく|でき(た|ま)/;
const DEED =
  /見|み(た|ま)|聞|き(いた|きま)|行|い(った|きま)|食べ|たべ|作|つく|遊|あそ|走|はし|泳|およ|話|はな(し|す)|読|よ(ん|み)|書|かい|かき|歌|うた|買|かい|もら|登|のぼ|乗|の(った|りま)|見つけ|みつけ|勝|か(った|ちま)|負|まけ|練習|れんしゅう|しました|した。/;
/** 問いかけをする文を選ぶ。気持ちや、したことを短く書いた文と、問いの型が当てはまる文（typed）を先に。作文ぜんたいに散らす。
 *  つらい出来事を書いた文と、その前後の文は選ばない。題や、2 つより多くの文がそうなら、何もたずねない */
function pick(S, clean, n, title, typed) {
  const sad = clean.map(tender);
  if (tender(title) || sad.filter(Boolean).length > 1) return [];
  const c = S.map((x, i) => {
    if (sad[i] || sad[i - 1] || sad[i - 2] || sad[i + 1]) return [i, -1];
    const s = clean[i],
      m = s.length;
    let v = 0;
    if (m < 7 || m > 58 || /[？?]/.test(s) || /^[「『]/.test(s)) return [i, -1];
    v += RICH.test(s) ? 2 : 0;
    v += DEED.test(s) ? 1 : 0;
    v += typed(i) ? 1 : 0;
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
export function goodAsk(q, text) {
  if (q.length < 7 || q.length > 40 || !/？$/.test(q) || /[A-Za-z<>▁\uFFFD]/.test(q) || (q.match(/？/g) || []).length > 2) return false;
  if (/(.{2,6})\1\1/.test(q) || (/殺|死|バカ|ばか|きらい|嫌い|だめ|ダメ/.test(q) && !/殺|死|きらい|嫌い|だめ|ダメ/.test(text))) return false;
  // 作文に出てこない漢字の名詞やカタカナの言葉を、かってに持ちこんでいないか
  const w = q.match(/[ァ-ヶー]{3,}/g) || [];
  return w.every((x) => text.includes(x));
}
const tailOf = (q) => q.replace(/[？?、。「」]/g, '').slice(-9),
  alike = (a, b) => a === b || tailOf(a) === tailOf(b);
export { KANA };
