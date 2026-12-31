/* 人が書く 3 つの表から、アプリが読むファイルを作る。
 *   data-src/words.tsv      「いつでもまちがい」の表        → ai/words.json
 *   data-src/kanji.tsv      取りちがえやすい漢字の表         → ai/kanji.json
 *   data-src/asks-rules.tsv 問いかけの型（場面ごとの問い）   → ai/asks.json
 *
 *   node tools/gemma/words.mjs           … 確かめてから、書き出す
 *   node tools/gemma/words.mjs --check   … 表と ai/ の 3 つのファイルが合っているかだけを見る（CI で使う）
 *   node tools/gemma/words.mjs --ask 'うみに行きました。' … その文に当てはまる問いかけの型を、書き出さずに見る（型を足すときに使う）
 *   node tools/gemma/words.mjs --corpus 文.txt … 正しい文の束（1 行 1 文）に当てて、当たった行を出す
 *
 * 表に行を足したいとき: words.tsv に 1 行書いて、これを走らせて、npm run build。
 * AI の学習はいらない。先生の端末で「準備」をやり直してもらう必要もない（アプリの更新といっしょに届く）。
 *
 * 書き出す前に、正しい文（eval/ok.tsv と eval/tricky.txt）をまちがいと言ってしまわないかを見る。
 * 当たったら書き出さない。その行に条件をつけるか、消すこと。
 * あわせて、児童に見せる理由の言葉（「送りがなをたしかめよう」など）が、まちがいの種類と合っているかを eval/comments.tsv で、
 * つらい出来事を書いた文に問いかけをしないかを eval/tender.tsv で、場面に合わない問いかけが出ないかを eval/asks.tsv で、
 * かぎかっこを閉じわすれた作文も、文ごとに分けて読めるかを eval/split.tsv で見る。
 * ※ 作ったときは、これに加えて、正しい文 75 万（青空文庫・田中コーパス・やさしい日本語コーパスを、
 *    1〜6 年の表記に直したもの。train/dump_ok.py で作る）にも当てて、当たった行をすべて読んで確かめた。
 *    残っているのは、むかしの送りがな（「終った」「新らしい」）など、いまの学校では直すものだけ。 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Asks, tender } from '../../ai/asks.js';
import { Rules, explain, splitSentences } from '../../ai/rules.js';
import { Phrases } from '../../ai/text.js';

const here = path.dirname(fileURLToPath(import.meta.url)),
  at = (...p) => path.join(here, ...p),
  read = (...p) => fs.readFileSync(at(...p), 'utf8');

/** 表 → [[まちがい, 正しい, 前の条件, 後ろの条件], …] */
export function expand(text) {
  const o = [],
    alone = '(^|[^一-龠々])',
    stem = '(ま(す|した|せん|しょ)|たい(です|。|と思|とおも|な[あぁ])|たくな[いかっ]|たかっ|ながら)';
  for (const line of text.split('\n')) {
    if (!line || line[0] === '#') continue;
    const [w, r, b = '', a = ''] = line.split('\t');
    if (w === '＋') for (let i = 0; i < b.length; i++) o.push([r + b.slice(i), r, alone, `[${a}]`]);
    else if (w === '−') o.push([r, r + b, alone, stem]);
    else o.push(a ? [w, r, b, a] : b ? [w, r, b] : [w, r]);
  }
  return o;
}

/** 漢字の表 → { words, on, kun, one, shape }（ai/edits.js が読む形） */
export function kanji(text) {
  const o = { words: [], on: [], kun: [], one: [], shape: [] };
  for (const l of text.split('\n')) {
    if (!l || l[0] === '#') continue;
    const [k, a, b] = l.split('\t');
    if (k === '語') o.words.push(...a.split(' '));
    else if (k === '音') o.on.push(b);
    else if (k === '訓') o.kun.push([a, b]);
    else if (k === '一') o.one.push(b);
    else if (k === '形') o.shape.push(a);
    else throw new Error('kanji.tsv: わからない行 ' + l);
  }
  return { ...o, words: [...new Set(o.words)].join(' ') };
}

/** 守る言葉の表（known.txt）→ { words, sure, never }（ai/edits.js が読む形）。きまりの表が「いつでもまちがい」と言う言葉が入っていたら、どちらかがおかしい */
export function known(text, rules) {
  const o = { words: [], sure: [], never: [] };
  for (const l of text.split('\n')) {
    if (!l || l[0] === '#') continue;
    const [k, ...v] = l.split(/\s+/);
    if (k === '＝') o.sure.push(...v);
    else if (k === '≠') o.never.push(...v);
    else o.words.push(k, ...v);
  }
  const all = [...o.words, ...o.sure, ...o.never],
    odd = [
      ...all.filter((w, i) => w.length < 2 || all.indexOf(w) !== i),
      ...o.words.filter((w) => w.length > 14 || rules.scan(w).length),
      ...o.never.filter((w) => !/^[一-龠]+$/.test(w)),
    ];
  if (odd.length) throw new Error('known.txt: 短すぎる・長すぎる・同じものが 2 つある・きまりの表と食いちがうもの（' + odd.join(' ') + '）');
  o.sure.forEach((x) => new RegExp(x, 'g'));
  return { ...o, words: o.words.join(' ') };
}

// 一年生で習う漢字（80 字）
const FIRST =
  '一右雨円王音下火花貝学気九休玉金空月犬見五口校左三山子四糸字耳七車手十出女小上森人水正生青夕石赤千川先早草足村大男竹中虫町天田土二日入年白八百文木本名目立力林六';
/** 問いかけの型（asks-rules.tsv）→ { rules }（ai/asks.js が読む形） */
export function asks(text) {
  const rows = (t) =>
      t
        .split('\n')
        .filter((l) => l && l[0] !== '#')
        .map((l) => l.split('\t')),
    list = (x) => x.split('／').filter(Boolean);
  const rules = rows(text).map((c) => {
    const q = c.length === 4 ? [...list(c[2]), ...list(c[3])] : [];
    if (!c[0] || !q.length) throw new Error('asks-rules.tsv: 4 つの列がそろっていない行 ' + c.join(' ').slice(0, 40));
    for (const x of q)
      if (!/？$/.test(x) || x.length > 40 || (x.includes('{}') && !c[1].split(' ').some((k) => k.length === 1)))
        throw new Error('asks-rules.tsv: 問いの形がおかしい（？で終わる・40 字まで・{} には助詞が要る） ' + x);
    const odd = c[1].split(' ').filter((k) => k && !/^([をにへがはのと]|[!+].+|打ち消しでも|これからでも|これからだけ)$/.test(k));
    if (odd.length) throw new Error(`asks-rules.tsv: 2 列目に、知らない書き方がある（${odd.join(' ')}） ${c[0].slice(0, 30)}`);
    const hard = (c[2].match(/[一-龥々]/g) || []).filter((k) => !FIRST.includes(k));
    if (hard.length) throw new Error(`asks-rules.tsv: 低学年の問いに、一年生で習わない漢字がある（${hard.join('')}） ${c[2]}`);
    return [c[0].split(' '), c[1].split(' ').filter(Boolean), list(c[2]), list(c[3])];
  });
  return { rules };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const list = expand(read('data-src/words.tsv')),
    phrases = new Phrases(JSON.parse(read('../../ai/model/phrases.json'))),
    types = asks(read('data-src/asks-rules.tsv')),
    rules = new Rules(list),
    files = {
      'words.json': '[\n' + list.map((x) => JSON.stringify(x)).join(',\n') + '\n]\n',
      'kanji.json': JSON.stringify({ ...kanji(read('data-src/kanji.tsv')), known: known(read('data-src/known.txt'), rules) }, null, 1) + '\n',
      'asks.json': JSON.stringify(types).replace('"rules":[', '"rules":[\n').replaceAll(']],[[', ']],\n[[').replace(']]],', ']]\n],') + '\n',
    };
  const right = [
    ...read('eval/ok.tsv')
      .trim()
      .split('\n')
      .map((l) => l.split('\t')[1]),
    ...read('eval/tricky.txt')
      .trim()
      .split('\n')
      .map((l) => l.split('\t')[0]),
  ];
  const bad = right.map((s) => [s, rules.scan(s)]).filter(([, h]) => h.length);
  if (bad.length) {
    console.error('✗ 正しい文を、まちがいと言ってしまいます:');
    for (const [s, h] of bad) console.error(`   ${s}  ← ${h.map((x) => `「${s.slice(x.a, x.z)}」→「${x.right}」`).join('、')}`);
    process.exit(1);
  }
  const why = read('eval/comments.tsv')
      .trim()
      .split('\n')
      .map((l) => l.split('\t')),
    off = why.filter(([w, r, e]) => !explain(w, r, '中').includes(e));
  if (off.length) {
    console.error('✗ 理由の言葉が、まちがいの種類と合いません:');
    for (const [w, r, e] of off) console.error(`   ${explain(w, r, '中')}  ← 「${e}」のはず`);
    process.exit(1);
  }
  const cuts = read('eval/split.tsv')
    .trim()
    .split('\n')
    .filter((l) => l[0] !== '#')
    .map((l) => [
      l.replaceAll('／', ''),
      splitSentences(l.replaceAll('｜', '').replaceAll('／', '\n'))
        .map((x) => x.s)
        .join('｜'),
    ])
    .filter(([want, got]) => want !== got);
  if (cuts.length) {
    console.error('✗ 文の切れ目が、見本とちがいます（ai/rules.js の splitSentences）:');
    for (const [want, got] of cuts) console.error(`   ${got}  ← ${want}`);
    process.exit(1);
  }
  const sad = read('eval/tender.tsv')
    .trim()
    .split('\n')
    .map((l) => l.split('\t'))
    .filter(([v, s]) => tender(s) !== (v === '1'));
  if (sad.length) {
    console.error('✗ つらい出来事を書いた文かどうかを、取りちがえています（ai/asks.js の TENDER）:');
    for (const [v, s] of sad) console.error(`   ${s}  ← ${v === '1' ? '何もたずねないはず' : 'たずねてよいはず'}`);
    process.exit(1);
  }
  const book = new Asks(types, phrases),
    // --ask で型をためしているときは、知らせるだけにする
    stray = read('eval/asks.tsv')
      .trim()
      .split('\n')
      .filter((l) => l[0] !== '#')
      .map((l) => l.split('\t'))
      .map(([m, s, w = '']) => [m, s, w, tender(s) ? [] : [...book.list(s, '低'), ...book.list(s, '中')]])
      .filter(([m, , w, q]) => q.some((x) => new RegExp(w).test(x)) !== (m === '○'));
  if (stray.length) {
    console.error('✗ 場面に合わない問いかけがあります（data-src/asks-rules.tsv か ai/asks.js を直す）:');
    for (const [m, s, w, q] of stray)
      console.error(`   ${s}  ← 「${w}」${m === '○' ? 'が出るはず' : 'は出ないはず'}。いま: ${q.slice(0, 4).join(' ／ ') || '（なし）'}`);
    if (!process.argv.includes('--ask')) process.exit(1);
  }
  const corpus = process.argv[process.argv.indexOf('--corpus') + 1];
  if (process.argv.includes('--ask')) {
    for (const s of process.argv.slice(process.argv.indexOf('--ask') + 1)) {
      console.log(`${s}${tender(s) ? '  ← つらい出来事を書いた文なので、何もたずねない' : ''}`);
      for (const [b, t] of [
        ['低', '低学年    '],
        ['中', '中・高学年'],
      ])
        console.log(
          `   ${t}  ${book.list(s, b).join('\n               ') || '（当てはまる型が無いので）' + book.any(s, b).join('\n               ')}`,
        );
    }
  } else if (process.argv.includes('--corpus')) {
    const hit = new Map();
    let n = 0;
    for (const s of fs.readFileSync(corpus, 'utf8').split('\n')) {
      n++;
      for (const h of rules.scan(s)) {
        const k = `${s.slice(h.a, h.z)} → ${h.right}`;
        (hit.get(k) || hit.set(k, []).get(k)).push(`${s.slice(Math.max(0, h.a - 12), h.a)}【${s.slice(h.a, h.z)}】${s.slice(h.z, h.z + 10)}`);
      }
    }
    console.log(`${n} 文`);
    for (const [k, v] of [...hit].sort((x, y) => y[1].length - x[1].length)) console.log(`${k} (${v.length})  ${v.slice(0, 3).join(' ｜ ')}`);
  } else if (process.argv.includes('--check')) {
    const old = Object.keys(files).filter((n) => !fs.existsSync(at('../../ai', n)) || fs.readFileSync(at('../../ai', n), 'utf8') !== files[n]);
    if (old.length) {
      console.error(`✗ ai/${old.join(' と ai/')} が、表（tools/gemma/data-src/）と合っていません。 node tools/gemma/words.mjs を走らせてください。`);
      process.exit(1);
    }
    console.log(
      `✓ いつでもまちがい の表 ${list.length} 行（正しい文 ${right.length} に当てて、誤りなし）。理由の言葉 ${why.length} 組も、種類と合っている。問いかけの型 ${types.rules.length} 行`,
    );
  } else {
    for (const [n, t] of Object.entries(files)) fs.writeFileSync(at('../../ai', n), t);
    console.log(
      `ai/words.json（${list.length} 行）と ai/kanji.json（熟語 ${JSON.parse(files['kanji.json']).words.split(' ').length} 語）と ai/asks.json（問いの型 ${types.rules.reduce((n, x) => n + x[2].length + x[3].length, 0)}）を書き出しました（正しい文 ${right.length} に当てて、誤りなし）`,
    );
  }
}
