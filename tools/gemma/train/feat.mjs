/* 判定（ai/review.js の pick と judge）を決めるための数字を、印のついた場所ごとに書き出す。
 *   node train/feat.mjs <ai のフォルダー> <data/cal.json か、文の一覧> <出力.json> [何番目/いくつに分ける]
 * 文の一覧は、eval/tune.tsv（種類・まちがいの文・正しい文の列）か、「学年 → 正しい文」の列。
 * このあと python train/fit.py で重みを決める。評価用の err.tsv・ok.tsv・tricky.txt の数字は、重みを決めるのには使わないこと。 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [, , dir, src, dst, share = '0/1'] = process.argv,
  ai = path.resolve(dir),
  [part, parts] = share.split('/').map(Number),
  imp = (f) => import(pathToFileURL(path.join(ai, f)).href);
const { open, parse, load } = await imp('engine.js'),
  { Unigram, Bpe, Phrases, regions } = await imp('text.js'),
  { Rules, applied } = await imp('rules.js'),
  { Edits } = await imp('edits.js'),
  { Reviewer, plausible } = await imp('review.js');
const raw = (n) => fs.readFileSync(path.join(ai, 'model', n)),
  J = (n) => JSON.parse(raw(n)),
  T = (n) => JSON.parse(fs.readFileSync(path.join(ai, n))),
  man = T('manifest.json');
const net = async (names, o) => {
  const b = new Uint8Array(Buffer.concat(names.map(raw))),
    H = parse(b);
  return load(await open(raw('engine-relaxed.wasm')), H, (p, k) => b.subarray(H.start + p, H.start + p + k), o);
};
const R = new Reviewer({
  rules: new Rules(T('words.json')),
  phrases: new Phrases(J('phrases.json')),
  edits: new Edits(T('kanji.json')),
  finder: { tok: new Unigram(J('words-finder.json')), net: await net(man.finder, { ctx: 128 }) },
  writer: { tok: new Bpe(J('words-writer.json')), net: await net(man.writer, { ctx: 224, batch: 32 }) },
});
/** 文 1 つの、印のつく場所。gold はその場所の正しい形（文のほかの所もちがうときは分からないので null） */
function* spots(wrong, right, src) {
  const u = applied(wrong, R.rules.scan(wrong)).text;
  if (u.length > 60) return;
  const { off, p } = R.find(u);
  for (const [a, z, c] of regions(R.ph, u, off, p, R.opt.find)) {
    const pre = u.slice(0, a),
      suf = u.slice(z),
      fit = right.length > pre.length + suf.length && right.startsWith(pre) && right.endsWith(suf),
      gold = fit ? right.slice(pre.length, right.length - suf.length) : null;
    yield { src, u, a, z, c, gold, err: u !== right && gold !== u.slice(a, z) };
  }
}
let S = [];
if (src.endsWith('.json')) S = JSON.parse(fs.readFileSync(src));
else
  for (const l of fs.readFileSync(src, 'utf8').trim().split('\n')) {
    const c = l.split('\t');
    if (c.length >= 4) S.push(...spots(c[2], c[3], 'err'));
    else if (c[1] !== 'きまり用') S.push(...spots(c[c.length - 1], c[c.length - 1], 'ok'));
  }
const out = [],
  t0 = performance.now();
for (const [i, d] of S.entries()) {
  if (i % parts !== part) continue;
  const { u, a, z } = d,
    W = u.slice(a, z);
  let c = 0;
  const { off, p } = R.find(u);
  off.forEach(([x, y], k) => {
    if (y > x && x < z && y > a) c = Math.max(c, p[k]);
  });
  const { right, prompt, first } = R.fix(u, a, z),
    list = new Set(R.edits.list(W, u.slice(z))),
    keep = R.edits.keep(u).filter(([x, y]) => x < z && a < y),
    fits = (x) => x !== W && plausible(W, x) && !R.breaks(keep, a, W, x),
    all = fits(right) && !list.has(right) ? [...list, right] : [...list];
  const top = R.rank(prompt, first, all)
    .filter(([x]) => fits(x))
    .map(([x, v]) => [x, +v.toFixed(3), +R.again(u, a, z, x).toFixed(5), list.has(x) ? 1 : 0]);
  out.push({ src: d.src, u, W, gold: d.gold, err: d.err, c: +c.toFixed(4), top });
}
fs.writeFileSync(dst, JSON.stringify(out));
console.log(dst, out.length, '場所', ((performance.now() - t0) / Math.max(1, out.length)).toFixed(0), 'ms/場所');
