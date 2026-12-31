/* 児童が自分で見なおすときの手がかり（src/check.js）
 * 大事な約束：答えは出さない。気になる場所だけを、学年に合った言葉で知らせる。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import './setup.mjs';
import * as R from '../ai/rules.js';
import { selfCheck, CHECKLIST } from '../src/check.js';
import { sampleDrafts } from '../src/samples.js';

const words = JSON.parse(readFileSync(new URL('../ai/words.json', import.meta.url), 'utf8'));
const run = (content, klass = '4年1組') => selfCheck({ klass, content }, R, words).map((x) => ({ ...x, at: content.slice(x.start, x.end) }));

test('まちがいの場所は知らせるが、答えは言わない', () => {
  const hits = run('　きのう、がっこうえ行きました。ぼくわ、本を読みました。');
  assert.equal(hits.length, 2);
  for (const h of hits) { assert.ok(/え|わ/.test(h.at)); assert.ok(!/へ|「は」|がっこう/.test(h.comment), h.comment); assert.equal(h.kind, 'hint'); }
});

test('きちんと書けている作文には、何も言わない', () => {
  assert.deepEqual(run('　日曜日に、おばあちゃんの家へ行きました。いっしょに大根をほりました。\n　夜は、その大根でおでんを作りました。あつあつの大根は、とてもおいしかったです。'), []);
});

test('1・2 年生には、ひらがなの多い言葉で', () => {
  const say = (k) => run('　きのう、がっこうえ行きました。', k)[0].comment;
  assert.ok(!/[\u4e00-\u9fff]/.test(say('1年1組').replace(/[字出読]/g, '')), say('1年1組'));
  assert.notEqual(say('1年1組'), say('6年1組'));
});

test('同じ言葉のくり返しと、同じ終わり方が続くところに気づく', () => {
  assert.ok(run('　とてもうれしかったです。とてもびっくりした。とても楽しい。').some((h) => h.at === 'とても' && /3回/.test(h.comment)));
  assert.ok(run('　山へ行きました。川へ行きました。海へ行きました。町へ行きました。店へ行きました。家へ帰りました。').some((h) => /続いて/.test(h.comment)));
});

test('空の作文や、改行だけでも、落ちない', () => { for (const t of ['', '\n\n', '　', '。。', '「']) assert.ok(Array.isArray(run(t))); });

test('たしかめる項目は、学年ごとに 5 つほど。印の名前は重ならない', () => {
  for (const [band, list] of Object.entries(CHECKLIST)) { assert.ok(['低', '中', '高'].includes(band)); assert.ok(list.length >= 4 && list.length <= 6); assert.equal(new Set(list.map((x) => x[0])).size, list.length); }
});

test('おためし用の作品は、AI の評価用の文と重ならない', () => {
  const dir = new URL('../tools/gemma/eval/', import.meta.url);
  const evals = readdirSync(dir).map((f) => readFileSync(new URL(f, dir), 'utf8')).join('\n');
  assert.ok(evals.length > 1000);
  for (const s of sampleDrafts()) for (const line of s.content.split(/[。\n]/).map((x) => x.trim()).filter((x) => x.length > 12)) assert.ok(!evals.includes(line), line);
});

test('おためし用の作品には、AI添削をためせるまちがいが入っている（どれも、手がかりが 1 つ以上）', () => {
  for (const s of sampleDrafts()) assert.ok(run(s.content, s.class).length > 0, s.title);
});
