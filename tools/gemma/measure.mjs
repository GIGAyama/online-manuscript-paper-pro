/* 配る部品（ai/model/）を Node で動かして、正確さと速さを測る。
 *
 *   node tools/gemma/measure.mjs                 … 数字を出す（1 分ほど）
 *   node tools/gemma/measure.mjs -v              … できなかった文も出す
 *   node tools/gemma/measure.mjs --essays        … 作文 10 本を読ませた結果だけを出す（問いかけの言葉も読める）
 *   node tools/gemma/measure.mjs --quick         … 一部だけ読ませて、前より悪くなっていないかを見る（検査用）
 *   ほかに --opt '{"find":0.3}'（しきい値を変えて試す）、--engine engine-simd.wasm（計算の部品をえらぶ）、
 *          --half 0 / --half 1（文を半分ずつに分ける。0 でしきい値を決めて、1 で確かめる）
 *
 * 読ませる文は eval/ にある。どれも作り物で、学習には一度も使っていない。
 * ここにある文を学習に混ぜると、この数字は意味をなくす。混ぜないこと。 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)),
  has = (n) => process.argv.includes(n),
  arg = (n) => (has(n) ? process.argv[process.argv.indexOf(n) + 1] : null);
const ai = path.resolve(arg('--ai') || path.join(here, '../../ai')),
  ev = path.resolve(arg('--eval') || path.join(here, 'eval')),
  QUICK = has('--quick'),
  V = has('-v'),
  ONLY = has('--essays');
const imp = (f) => import(pathToFileURL(path.join(ai, f)).href);
const { open, parse, load, RELAXED_PROBE } = await imp('engine.js'),
  { Unigram, Bpe, Phrases } = await imp('text.js'),
  { Rules } = await imp('rules.js'),
  { Edits } = await imp('edits.js'),
  { Asks } = await imp('asks.js'),
  { Reviewer } = await imp('review.js');

/* 部品を組み立てる（ai/worker.js の boot と同じ順番） */
const m = JSON.parse(fs.readFileSync(path.join(ai, 'manifest.json'))),
  raw = (n) => fs.readFileSync(path.join(ai, 'model', n)),
  J = (n) => JSON.parse(raw(n));
const engine = arg('--engine') || (WebAssembly.validate(RELAXED_PROBE) ? 'engine-relaxed.wasm' : 'engine-simd.wasm'),
  wasm = raw(engine);
const net = async (parts, o) => {
  const b = new Uint8Array(Buffer.concat(parts.map(raw))),
    E = await open(wasm),
    H = parse(b),
    n = await load(E, H, (p, k) => b.subarray(H.start + p, H.start + p + k), o);
  n.bytes = () => E.memory.buffer.byteLength;
  return n;
};
const t0 = performance.now(),
  f = await net(m.finder, { ctx: 128 }),
  w = await net(m.writer, { ctx: 224, batch: 32 });
const T = (n) => JSON.parse(fs.readFileSync(path.join(ai, n))),
  phrases = new Phrases(J('phrases.json'));
const R = new Reviewer({
  rules: new Rules(T('words.json')),
  phrases,
  edits: new Edits(T('kanji.json')),
  asks: new Asks(T('asks.json'), phrases),
  finder: { tok: new Unigram(J('words-finder.json')), net: f },
  writer: { tok: new Bpe(J('words-writer.json')), net: w },
  opt: { ...m.opt, ...JSON.parse(arg('--opt') || '{}'), asks: 0 },
});
console.log(
  `${engine}  起動 ${(performance.now() - t0).toFixed(0)} ms  メモリ ${((f.bytes() + w.bytes()) / 1048576).toFixed(0)} MB  しきい値 ${JSON.stringify(R.opt)}`,
);

const table = (n) =>
  fs
    .readFileSync(path.join(ev, n), 'utf8')
    .trim()
    .split('\n')
    .map((l) => l.split('\t'));
const fixes = (o) => o.filter((x) => x.kind === 'fix'),
  apply = (s, o) =>
    o
      .slice()
      .reverse()
      .reduce((t, x) => t.slice(0, x.start) + x.right + t.slice(x.end), s);
let E = table('err.tsv'),
  K = table('ok.tsv'),
  Y = table('tricky.txt')
    .filter((r) => !r[1])
    .map(([s]) => ['3', s]); // 「きまり用」は、表を確かめるためだけの、わざと変な文
if (QUICK) {
  E = E.filter((_, i) => i % 4 === 0);
  K = K.filter((_, i) => i % 6 === 0);
  Y = Y.filter((_, i) => i % 8 === 0);
}
if (ONLY) E = K = Y = [];
if (has('--half')) {
  const h = (_, i) => i % 2 === Number(arg('--half'));
  E = E.filter(h);
  K = K.filter(h);
  Y = Y.filter(h);
}

/* ① まちがいのある文と、正しい文 */
let noticed = 0,
  right = 0,
  chars = 0,
  fooled = 0;
const by = {},
  bad = [],
  wrong = [],
  cal = [],
  t1 = performance.now();
for (const [g, type, src, ans] of E) {
  const all = await R.run({ klass: g + '年', content: src }),
    o = fixes(all),
    got = apply(src, o),
    u = (by[type] ||= [0, 0]);
  chars += src.length;
  u[1]++;
  if (all.some((x) => x.kind !== 'form')) noticed++;
  if (got === ans) {
    right++;
    u[0]++;
  } else bad.push([type, src, '→', got === src ? '（直さない）' : got, all.filter((x) => x.kind === 'look').length ? '［読み直そう と出した］' : '']);
  for (const x of o) cal.push([x.sure, x.by, ans.includes(src.slice(Math.max(0, x.start - 3), x.start) + x.right + src.slice(x.end, x.end + 3))]);
}
for (const [k, [g, src]] of [...K, ...Y].entries()) {
  const o = (await R.run({ klass: g + '年', content: src })).filter((x) => x.kind !== 'form');
  chars += src.length;
  if (o.length) {
    wrong.push([o.map((x) => `${x.kind}${x.sure.toFixed(2)}`).join(), src, '→', apply(src, fixes(o))]);
    if (k >= K.length) fooled++;
  }
  for (const x of fixes(o)) cal.push([x.sure, x.by, false]);
}
const sec = (performance.now() - t1) / 1000;
if (!ONLY) report();
function report() {
  console.log(`まちがいのある文 ${E.length}: 気づいた ${noticed}（${pct(noticed, E.length)}）  正しく直せた ${right}（${pct(right, E.length)}）`);
  console.log(`正しい文 ${K.length}: まちがって指摘した ${wrong.length - fooled}（${pct(wrong.length - fooled, K.length)}）`);
  console.log(
    `まぎらわしいけれど正しい文 ${Y.length}: まちがって指摘した ${fooled}（${pct(fooled, Y.length)}）   速さ ${((sec / chars) * 400).toFixed(2)} 秒 / 400 字`,
  );
  if (!QUICK)
    console.log(
      '種類ごと（正しく直せた/全部）: ' +
        Object.entries(by)
          .map(([k, v]) => `${k} ${v[0]}/${v[1]}`)
          .join('  '),
    );
  if (!QUICK)
    console.log(
      '自信と当たり: ' +
        [
          [0, 0.3],
          [0.3, 0.5],
          [0.5, 0.7],
          [0.7, 0.85],
          [0.85, 1.01],
        ]
          .map(([a, b]) => {
            const c = cal.filter((x) => x[1] === 'ai' && x[0] >= a && x[0] < b);
            return `${a}〜 ${c.filter((x) => x[2]).length}/${c.length}`;
          })
          .join('  '),
    );
  if (V) {
    for (const x of bad) console.log('  ×', ...x);
    for (const x of wrong) console.log('  誤', ...x);
  }
}

/* 守る言葉（data-src/known.txt）の見はり。正しい言葉に口を出さず、そのとなりのまちがいは今までどおり直すか。
 * 表を作るときに読ませた文なので、上の数字には入れない */
const slip = [];
if (!ONLY) {
  const L = table('known.tsv').filter(([s]) => s[0] !== '#');
  for (const [src, want = src] of L) {
    const o = (await R.run({ klass: '3年1組', content: src })).filter((x) => x.kind !== 'form'),
      got = apply(src, fixes(o));
    if (got !== want || (want === src && o.length)) slip.push(`${src} → ${got === src ? o.map((x) => x.comment).join() || '（直さない）' : got}`);
  }
  console.log(`守る言葉をふくむ文 ${L.length}: 思ったとおりでないもの ${slip.length}${slip.map((x) => '\n  ✗ ' + x).join('')}`);
}
/* ② 作文 1 本まるごと */
let asked = [];
if (ONLY || QUICK) {
  R.opt.asks = m.opt.asks ?? 3;
  let all = 0,
    hit = 0,
    extra = 0;
  const L = JSON.parse(fs.readFileSync(path.join(ev, 'essays.json')));
  for (const e of QUICK ? L.slice(0, 2) : L) {
    const t = performance.now(),
      o = await R.run({ title: e.title, klass: e.g + '年1組', content: e.text }),
      over = (x, a) => {
        const p = e.text.indexOf(a);
        return x.start < p + a.length && p < x.end;
      };
    asked.push(...o.filter((x) => x.kind === 'ask'));
    if (!QUICK) {
      console.log(`\n■ ${e.g}年「${e.title}」 ${e.text.length} 字  ${((performance.now() - t) / 1000).toFixed(2)} 秒`);
      for (const x of o)
        console.log(`   [${x.kind} ${x.sure.toFixed(2)}] ${x.kind === 'fix' ? '' : `「${e.text.slice(x.start, x.end)}」 `}${x.comment}`);
    }
    for (const [a, b] of e.gold) {
      all++;
      if (o.some((x) => (x.kind === 'fix' || x.kind === 'look') && over(x, a))) hit++;
      else if (!QUICK) console.log(`   ✗ 見のがし  ${a} → ${b}`);
    }
    extra += o.filter((x) => (x.kind === 'fix' || x.kind === 'look') && !e.gold.some(([a]) => over(x, a))).length;
  }
  console.log(`\n作文: まちがい ${all} か所のうち ${hit} か所に気づいた。よけいな指摘 ${extra} か所。問いかけ ${asked.length} 個`);
}
/* ③ 変わった書きこみでも、止まらずに終わるか（アプリでは、ここで止まると、その子の作文だけ読めなくなる） */
const ODD = [
    '',
    ' ',
    '\n\n\n',
    '。',
    '。。。。。',
    'あ',
    '「',
    '🎉'.repeat(80),
    '우리는 어제 공원에서 놀았습니다'.repeat(6),
    'เมื่อวานฉันไปสวนสาธารณะ'.repeat(6),
    '龘靐齉爩'.repeat(30),
    'ぼくわ'.repeat(QUICK ? 40 : 200),
    'ー'.repeat(300),
    'きのう遊園地に行ってとても楽しかったです'.repeat(12),
    'Hello, my name is Ken. I like soccer.'.repeat(5),
    '\t<b>本</b>&amp;\u0000\ud83d',
    '一\r\n二\r\n三',
  ],
  broken = [];
for (const s of ODD) {
  try {
    const o = await R.run({ title: s.slice(0, 40), klass: '', content: s });
    if (o.some((x) => !(x.start >= 0 && x.start < x.end && x.end <= s.length && x.comment)))
      throw new Error('場所か言葉がおかしい ' + JSON.stringify(o.slice(0, 2)));
  } catch (e) {
    broken.push(JSON.stringify(s.slice(0, 12)) + ' ' + e.message);
  }
}
console.log(`変わった書きこみ ${ODD.length}: ${broken.length ? '止まった ' + broken.join(' / ') : 'どれも止まらずに終わった'}`);
if (QUICK) {
  const ng = [
    broken.length && '変わった書きこみで止まる',
    right < E.length * 0.5 && '直せた数が少なすぎる',
    wrong.length > (K.length + Y.length) * 0.07 && '正しい文への指摘が多すぎる',
    slip.length && '守る言葉が守られていない（か、そのとなりのまちがいを直せない）',
    !asked.length && '問いかけが出ない',
  ].filter(Boolean);
  if (ng.length) {
    console.error('✗ AI の部品が、前と同じように動いていません: ' + ng.join('、'));
    process.exit(1);
  }
  console.log('✓ AI の部品は、前と同じように動いています');
}
function pct(a, b) {
  return ((a / b) * 100).toFixed(0) + '%';
}
