/* 判定（ai/review.js の pick と judge）を決めるための数字を、印のついた場所ごとに書き出す。
 *   node train/feat.mjs <ai のフォルダー> <data/cal.json か eval/tune.tsv> <出力.json> [何番目/いくつに分ける]
 * そのあと python train/fit.py で重みを決める。評価用の err.tsv・ok.tsv・tricky.txt は、ここには使わないこと。 */
import fs from 'node:fs'; import path from 'node:path'; import { pathToFileURL } from 'node:url';
const ai = path.resolve(process.argv[2]), src = process.argv[3], part = (process.argv[5] || '0/1').split('/').map(Number), imp = (f) => import(pathToFileURL(path.join(ai, f)).href);
const { open, parse, load } = await imp('engine.js'), { Unigram, Bpe, Phrases, regions } = await imp('text.js'), { Rules, applied } = await imp('rules.js'), { Edits } = await imp('edits.js'), { Reviewer, plausible } = await imp('review.js');
const m = JSON.parse(fs.readFileSync(path.join(ai, 'manifest.json'))), raw = (n) => fs.readFileSync(path.join(ai, 'model', n)), J = (n) => JSON.parse(raw(n)), wasm = raw('engine-relaxed.wasm');
const net = async (parts, o) => { const b = new Uint8Array(Buffer.concat(parts.map(raw))), E = await open(wasm), H = parse(b); return load(E, H, (p, k) => b.subarray(H.start + p, H.start + p + k), o); };
const f = await net(m.finder, { ctx: 128 }), w = await net(m.writer, { ctx: 224, batch: 32 });
const R = new Reviewer({ rules: new Rules(JSON.parse(fs.readFileSync(path.join(ai, 'words.json')))), phrases: new Phrases(J('phrases.json')), edits: new Edits(JSON.parse(fs.readFileSync(path.join(ai, 'kanji.json')))), finder: { tok: new Unigram(J('words-finder.json')), net: f }, writer: { tok: new Bpe(J('words-writer.json')), net: w } });
let S;
if (src.endsWith('.json')) S = JSON.parse(fs.readFileSync(src)).map((d) => ({ ...d, type: d.src }));
else { S = []; for (const l of fs.readFileSync(src, 'utf8').trim().split('\n')) { const c = l.split('\t'); let [type, s, ans] = c.length >= 4 ? c.slice(1) : c.length === 1 ? ['難', c[0], c[0]] : c[1] === 'きまり用' ? [null] : ['正', c[1], c[1]]; if (!type) continue; const u = applied(s, R.rules.scan(s)).text; if (u.length > 60) continue; const { off, p } = R.find(u); for (const [a, z, c0] of regions(R.ph, u, off, p, 0.3)) { const pre = u.slice(0, a), suf = u.slice(z), fit = ans.length > pre.length + suf.length && ans.startsWith(pre) && ans.endsWith(suf); S.push({ type, src: type === '正' ? 'ok' : type === '難' ? 'tricky' : 'err', u, a, z, c: c0, gold: fit ? ans.slice(pre.length, ans.length - suf.length) : null, err: u !== ans && !(fit && ans.slice(pre.length, ans.length - suf.length) === u.slice(a, z)) }); } } }
const out = []; let t0 = performance.now(), n = 0;
for (const [i, d] of S.entries()) {
  if (i % part[1] !== part[0]) continue; const { u, a, z } = d, W = u.slice(a, z), pre = u.slice(0, a), suf = u.slice(z); let c = d.c; if (src.endsWith('.json')) { const { off, p } = R.find(u); c = 0; off.forEach(([x, y], k) => { if (y > x && x < z && y > a) c = Math.max(c, p[k]); }); }
  const r = R.fix(u, a, z), list = R.edits.list(W, suf), fits = (x) => x && x !== W && plausible(W, x), set = new Set(list); if (fits(r.right)) set.add(r.right);
  const top = R.rank(r.prompt, r.first, [...set]).filter(([x]) => fits(x)).map(([x, v]) => [x, +v.toFixed(3), +R.again(u, a, z, x).toFixed(5), list.includes(x) ? 1 : 0, d.gold === x ? 1 : 0]); n++;
  out.push({ type: d.type, src: d.src, kind: d.kind, u, W, a, gold: d.gold, err: d.err, c: +c.toFixed(4), pOk: +r.pOk.toFixed(4), right: r.right, sum: +r.sum.toFixed(3), listed: d.gold ? set.has(d.gold) : null, top });
}
fs.writeFileSync(process.argv[4], JSON.stringify(out)); console.log(process.argv[4], n, '場所', ((performance.now() - t0) / n).toFixed(0), 'ms/場所');
