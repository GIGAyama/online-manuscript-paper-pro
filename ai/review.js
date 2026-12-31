/* 作文 1 つを読んで、赤ペンの案をならべる。
 *   ① きまり（rules.js）      … 言い切れるまちがいと、段落・かぎかっこなどの決まり
 *   ② 見つける係（finder）    … あやしい文節に印をつける
 *   ③ 書く係（writer=Gemma） … 印のところを見て、直した形を書く。まちがいでなければ「直さない」と答える。
 *      書きまちがいを逆にたどった候補（edits.js）にも点をつけて、いちばんこの文らしいものを選ぶ
 *   ④ 見つける係がもう一度読む … 直した文があやしくなくなったかを確かめる
 *   ⑤ 書く係が、くわしく書きたくなる問いかけを選ぶ。候補は、場面ごとの問いの型（asks.js）から作る
 * ②③④の意見を合わせて、確かなものだけを出すので、正しい文に赤を入れてしまうことが少ない。 */
import { tender } from './asks.js';
import { plain, regions, unplain } from './text.js';
import { applied, bandOf, explain, formChecks, gradeOf, JOSHI, lookAgain, splitSentences } from './rules.js';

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
 * swap   … 漢字を別の漢字に入れかえる直しの、show と sure。どちらも正しい言葉なので、ほかの直しより確かなものだけにする
 * look   … 直し方が決まらなくても、これより強くあやしければ「読み直してみよう」と伝える
 * asks   … 問いかけの数の上限
 * askRank … 問いの型から選ぶときの、margin・steps・top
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
  swap: [0.7, 0.85],
  look: 0.9,
  asks: 3,
  askRank: { margin: 4, steps: 60, top: 1 },
};
/** 守る言葉のあやしさの上限。正しく直せた文を読み直したときの、まん中の値 */
const CALM = 0.002;
/** 確からしさ（0〜1）を、足し算できる形にする */
const logit = (p) => Math.log(Math.max(p, 1e-4) / Math.max(1 - p, 1e-4));
const KANA = /^[ぁ-んァ-ヶー、。！？「」『』（）・…〜 　]*$/;

export class Reviewer {
  constructor({ rules, phrases, edits, asks, finder, writer, opt = {} }) {
    Object.assign(this, { rules, ph: phrases, edits, asks, f: finder, w: writer });
    this.opt = { ...DEFAULTS, ...opt };
    this.seen = [];
  }
  /** 文の各語が「まちがい」である確からしさ。fresh は、直してできた字の場所 [はじめ, 終わり, 「わ → は」のような助詞の直しか] */
  find(s, fresh = []) {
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
    // 守る言葉のうち、何も直さないところは、ふつうの正しい言葉と同じくらいにしか、あやしまない。
    // ただし、直してできた字は、そのまま見る。たまたま守る形になった直し方だけが、よく見えてしまうので。
    // 「飼て → 飼って」の「飼って」のように、もとからある漢字にかなを足しただけの語は、守る（あやしまれているのは、漢字のほうなので）
    const isNew = (k) => fresh.some(([m, n]) => m <= k && k < n);
    for (const [a, z, strict] of this.edits.keep(s)) {
      // 「徒競走わ → 徒競走は」のように、守る言葉のすぐあとの助詞を、音が同じ正しい字にしたときは、その助詞までふくめて守る。
      // 漢字の取りちがえがありうる言葉（strict でない）は、このときだけ守る。いつも守ると、助詞を消す直し方までよく見えてしまう
      const joshi = fresh.some(([m, , sound]) => sound && m === z);
      if (!strict && !joshi) continue;
      off.forEach(([i, j], n) => {
        if (i >= j || i < a || z + joshi < j) return;
        const kanji = [],
          kana = [];
        for (let k = i; k < Math.min(j, z); k++) (/[一-龠々]/.test(s[k]) ? kanji : kana).push(isNew(k));
        if (kanji.length ? !kanji.includes(true) : !kana.includes(true)) p[n] = Math.min(p[n], CALM);
      });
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
    const w = u.slice(a, z),
      fresh = changes(w, right).map(([i, j, k, l]) => [a + k, a + l, JOSHI[right.slice(k, l)] === w.slice(i, j)]),
      { off, p } = this.find(u.slice(0, a) + right + u.slice(z), fresh);
    if (off.length > this.f.net.ctx) return 1;
    let q = 0;
    off.forEach(([i, j], n) => {
      if (j > i && i < a + right.length && j > a) q = Math.max(q, p[n]);
    });
    return q;
  }
  /** 印のところの直し方を決める → { right, sure }。確かなものが無ければ right は無い。known は、そこが守る言葉か（そうなら「読み直してみよう」とも言わない）。
   *  at は、読みかえた言葉の場所（text.js の plain）。ここも、守る言葉とおなじに守る */
  mend(u, a, z, c, at = []) {
    const { pick, judge, show, sure: tick, swap } = this.opt,
      w = u.slice(a, z),
      keep = [...this.edits.keep(u), ...at.map(([, , i, j]) => [i, j, true])].filter(([i, j]) => i < z && a < j),
      // 「休み時間」を「休みの時間」にするような、知っている言葉をこわす直し方は、はじめから考えない
      fits = (x) => x !== w && plausible(w, x) && !this.breaks(keep, a, w, x),
      { right, prompt, first } = this.fix(u, a, z),
      known = keep.length > 0 || (right !== w && plausible(w, right) && !fits(right));
    if (!first) return { known };
    const list = new Set(this.edits.list(w, u.slice(z)).filter(fits)),
      all = fits(right) && !list.has(right) ? [...list, right] : [...list];
    // 書きまちがいを逆にたどった形と、書く係が自由に書いた形を、同じ点のつけ方でくらべる
    const [best, next] = this.rank(prompt, first, all)
      .filter(([x]) => fits(x))
      .map(([x, v]) => {
        const like = -logit(this.again(u, a, z, x)),
          back = list.has(x) ? 1 : 0;
        return { x, like, back, s: pick[0] * v + pick[1] * back + pick[2] * like };
      })
      .sort((x, y) => y.s - x.s);
    if (!best) return { known };
    const gap = next ? Math.min(6, best.s - next.s) : 6,
      sum = [1, logit(c), best.like, gap, best.back].reduce((t, x, i) => t + judge[i] * x, 0),
      sure = 1 / (1 + Math.exp(-sum)),
      [low, high] = swaps(w, best.x) ? swap : [show, tick];
    if (sure < low) return { known };
    // 「文章｜問題」のような、表に無いひと続きの言葉かもしれないときも、先生に決めてもらう（はじめから印は入れない）
    return { right: best.x, sure: sure < high || joins(u, a, w, best.x) ? Math.min(sure, tick - 0.01) : sure };
  }
  /** 文の a から始まる w を x に直すと、守る言葉（keep は、文の中のその場所）の字や、数字が変わるか。
   *  音や形の似た漢字の取りちがえ（味方・見方）は、知っている言葉どうしでも起きるので、strict のところでだけ止める */
  breaks(keep, a, w, x) {
    return changes(w, x).some(([i, j, k, l]) => {
      const kanji = isSwap(w.slice(i, j), x.slice(k, l)),
        [p, q] = [a + i, a + j];
      if (/[0-9０-９]/.test(w.slice(i, j) + x.slice(k, l))) return true;
      if (kanji && this.edits.same(w.slice(i, j), x.slice(k, l))) return true;
      return keep.some(([m, n, strict]) => (strict || !kanji) && (p < q ? p < n && m < q : m < p && p < n));
    });
  }
  /** 文 s への問いかけを、候補 list の中から 1 つ決める → { q, logp, others }。others は、先生が取りかえられるほかの候補。使えるものが無ければ null。
   *  ok(q) は、出してよい問いか */
  ask(band, title, prev, s, ok, list) {
    const all = list.filter(ok);
    if (!all.length) return null;
    const e = (t) => this.w.tok.encode(plain(t).text),
      prompt = [BOS, ASK, BAND[band], ...e(title), SEP, ...e(prev), L, ...e(s), R],
      { first } = this.gen(prompt, 0),
      // 似た候補が多くて、計算の上限までに決まらなかったら、はじめの候補にする（どれも、この文に合う型から作ったもの）
      [q, v] = (first && this.rank(prompt, first, all, this.opt.askRank)[0]) || [all[0], -40];
    return { q, logp: v / (e(q).length + 1), others: all.filter((x) => x !== q) };
  }

  /** 文 x の中で、問いかけをつける場所（うしろの 2 文節）→ [開始, 終わり]。直すところ out とは重ねない。重なると、紙の上でどちらかが見えなくなる。
   *  空いている所が無ければ null */
  spot(x, out) {
    const W = this.ph.words(x.s),
      { at } = plain(x.s);
    for (let k = W.length - 1; k > 0; k--)
      for (const n of [2, 1]) {
        const a = x.start + head(at, W[Math.max(0, k - n)]),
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
      unsure = new Set(),
      clean = [];
    for (let k = 0; k < S.length; k++) {
      const x = S[k];
      await tick((k / S.length) * 0.6, 'まちがいをさがしています');
      const hits = this.rules.scan(x.s),
        ap = applied(x.s, hits);
      let ruled = []; // この文の中で、きまりが直したところ
      const exact = new Map(), // それぞれの、変わる字だけの場所
        solid = plain(x.s).at; // 名前や英字の言葉。印を、この途中からは始めない
      clean[k] = ap.text;
      for (const h of hits) {
        const B = this.ph.bounds(x.s);
        let a = Math.max(...B.filter((b) => b <= h.a)),
          z = Math.min(...B.filter((b) => b >= h.z));
        while (z > h.z && '、。！？」』'.includes(x.s[z - 1])) z--;
        a = head(solid, a);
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
        const u = t.slice(p, e),
          { text: v, at } = plain(u), // 英字の言葉は、知っている言葉に読みかえて読ませる
          { off, p: pr } = this.find(v);
        for (let [a, z, c] of regions(this.ph, v, off, pr, o.find)) {
          if (stopped()) throw new Error('やめました');
          for (const [, , i, j] of at) {
            if (i < a && a < j) a = i;
            if (i < z && z < j) z = j;
          }
          const r = this.mend(v, a, z, c, at);
          if (v !== u) [a, z, r.right] = original(u, v, at, a, z, r.right);
          const w = u.slice(a, z);
          if (c >= o.find) doubt.add(k);
          if (!r.right) {
            // とてもあやしいのに、直し方が決まらなかったところは「読み直してみよう」とだけ伝える
            const A = ap.back(p + a),
              Z = ap.back(p + z, true);
            if (c >= o.look && !r.known && Z - A <= 16 && !near(A, Z).length && !done.some(([m, n]) => A < n && m < Z)) {
              done.push([A, Z]);
              unsure.add(k);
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
          let [wa, wz, wr] = trim(u, a, z, right, this.ph);
          const h = head(at, wa);
          [wa, wr] = [h, u.slice(h, wa) + wr];
          let A = ap.back(p + wa),
            Z = ap.back(p + wz, true);
          const same = near(A, Z);
          if (same.length && sure < o.sure) {
            // きまりの直しは確か、AI の直しは自信がない。1 つにまとめると、確かなほうの印まで外れるので、分けられるときは、変わる字だけに分ける
            const [m, n] = differ(w, right),
              i = p + a + m,
              j = p + z - n,
              add = right.slice(m, right.length - n),
              // 字をたすだけの直しは、うしろ（か、まえ）の 1 字に印をつける
              spot = (
                j > i
                  ? [[i, j, add]]
                  : [
                      [i, after(t, i), add + t.slice(i, after(t, i))],
                      [before(t, i), i, t.slice(before(t, i), i) + add],
                    ]
              )
                .filter(([e, f]) => e >= 0 && f <= t.length && !/^[、。！？「」]/.test(t[e]))
                .map(([e, f, r]) => [ap.back(e), ap.back(f, true), r])
                .find(
                  ([e, f]) =>
                    !done.some(([m, n]) => e < n && m < f) &&
                    ruled.every((y) => {
                      const { a, z } = same.includes(y) ? exact.get(y) : { a: y.start - x.start, z: y.end - x.start };
                      return f <= a || e >= z;
                    }),
                );
            if (spot) {
              for (const y of same) {
                const h = exact.get(y);
                Object.assign(y, { start: x.start + h.a, end: x.start + h.z, wrong: x.s.slice(h.a, h.z), right: h.right });
                y.comment = explain(y.wrong, y.right, band);
              }
              const [A1, Z1, two] = spot,
                one = x.s.slice(A1, Z1),
                comment = `「${one}」→「${two}」` + explain(w, right, band).slice(w.length + right.length + 5);
              done.push([A1, Z1]);
              out.push({ start: x.start + A1, end: x.start + Z1, wrong: one, right: two, comment, kind: 'fix', sure, by: 'ai' });
              touched.add(k);
              unsure.add(k);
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
          if (Z <= A && Z < x.s.length) {
            const n = after(x.s, Z);
            wr += x.s.slice(Z, n);
            Z = n;
          } else if (Z <= A && A) {
            const n = before(x.s, A);
            wr = x.s.slice(n, A) + wr;
            A = n;
          }
          const ow = x.s.slice(A, Z);
          if (done.some(([m, n]) => A < n && m < Z) || ow === wr) continue;
          for (const y of same) out.splice(out.indexOf(y), 1);
          ruled = ruled.filter((y) => !same.includes(y));
          done.push([A, Z]);
          out.push({ start: x.start + A, end: x.start + Z, wrong: ow, right: wr, comment: explain(ow, wr, band), kind: 'fix', sure, by: 'ai' });
          touched.add(k);
          if (sure < o.sure) unsure.add(k);
          else clean[k] = clean[k].replace(w, right);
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
        // 直し方に自信のない所（unsure）がある文では、作文の言葉を問いに入れない。まちがった言葉でたずねてしまうかもしれないので
        lists = clean.map((s, k) => this.asks.list(s.slice(0, 60), band, unsure.has(k))),
        spots = S.map((x) => this.spot(x, out)),
        C = pick(S, clean, n + 3, title, (i) => lists[i].length > 0).filter((i) => spots[i]),
        asked = [];
      // 場面に合う型のある文から先に。1 つも無いときだけ、どの作文にも合う問いを 1 つ
      for (const typed of [true, false])
        for (const i of C) {
          if (asked.length >= (typed ? n : 1) || (typed && !lists[i].length)) continue;
          await tick(0.65 + 0.35 * (asked.length / n), '問いかけを考えています');
          const prev = i && S[i - 1].para === S[i].para ? clean[i - 1].slice(-40) : '',
            ok = (q) => goodAsk(q, content + title) && !asked.some((y) => alike(y.q, q)),
            r = this.ask(band, title.slice(0, 20), prev, clean[i].slice(0, 60), ok, typed ? lists[i] : this.asks.any(clean[i], band));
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
/** 位置 i の、次の字の位置と、前の字の位置。絵文字や「𠮷」は 2 つ分で 1 字なので、そのまん中を指さない */
const after = (s, i) => i + (s.codePointAt(i) > 0xffff ? 2 : 1),
  before = (s, i) => i - (s.codePointAt(i - 2) > 0xffff ? 2 : 1);
/** 位置 a が、読みかえた言葉（at）の途中なら、その言葉のはじめ */
const head = (at, a) => at.find(([i, j]) => i < a && a < j)?.[0] ?? a;
/** 読みかえた文 v の a〜z を x に直す、という結果を、もとの文 u のことばにもどす → [開始, 終わり, 直した形] */
function original(u, v, at, a, z, x) {
  const [A, Z] = [unplain(at, a), unplain(at, z, true)];
  if (!x) return [A, Z, x];
  let o = '',
    p = A;
  for (const [i, j, k, l] of changes(v.slice(a, z), x)) {
    o += u.slice(p, unplain(at, a + i)) + x.slice(k, l);
    p = unplain(at, a + j, true);
  }
  return [A, Z, o + u.slice(p, Z)];
}
/** w と x のちがうところ → [[w の中のはじめ, 終わり, x の中のはじめ, 終わり], …] */
function changes(w, x) {
  const [n, m] = [w.length, x.length],
    T = Array.from({ length: n + 1 }, () => new Uint8Array(m + 1)), // T[i][j] … w の i から先と、x の j から先の、同じ字の数
    o = [];
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--) T[i][j] = w[i] === x[j] ? T[i + 1][j + 1] + 1 : Math.max(T[i + 1][j], T[i][j + 1]);
  const same = (i, j) => i < n && j < m && w[i] === x[j];
  for (let i = 0, j = 0; i < n || j < m; i++, j++) {
    if (same(i, j)) continue;
    const [a, b] = [i, j];
    while ((i < n || j < m) && !same(i, j)) j >= m || (i < n && T[i + 1][j] >= T[i][j + 1]) ? i++ : j++;
    o.push([a, i, b, j]);
  }
  return o;
}
/** 漢字を、同じ数の別の漢字に入れかえるところか */
const isSwap = (p, q) => p.length === q.length && /^[一-龠々]+$/.test(p) && /^[一-龠々]+$/.test(q);
/** 漢字の入れかえをふくむ直しか */
const swaps = (w, x) => changes(w, x).some(([i, j, k, l]) => isSwap(w.slice(i, j), x.slice(k, l)));
/** 漢字やカタカナの言葉どうしの間に「の」「な」「い」を入れるだけの直しか（文章問題→文章の問題、重要人物→重要な人物、深呼吸→深い呼吸）。
 *  「ぼく家」「友だち家」のように、人を表す言葉のあとは、ふくめない */
function joins(u, a, w, x) {
  const [m, n] = differ(w, x),
    left = u.slice(0, a + m);
  if (x.length !== w.length + 1 || m + n !== w.length || !'のない'.includes(x[m])) return false;
  return (
    (x[m] === 'の' ? /([一-龠々][ぁ-ん]{0,2}|[ァ-ヶー])$/ : /[一-龠々ァ-ヶー]$/).test(left) &&
    /^[一-龠々ァ-ヶ]/.test(u.slice(a + m)) &&
    !/(ぼく|僕|わたし|私|たち|さん|ちゃん|くん|君|先生|友だち|友達|父|母|兄|姉|弟|妹|みんな)$/.test(left)
  );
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
  if (/^(わは|おを|えへ)$/.test(w + r)) return true; // くっつきの字だけに印がついたとき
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
