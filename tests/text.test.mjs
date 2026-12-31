/* 原稿用紙の組み方と、赤ペンの位置合わせ（src/text.js） */
import test from 'node:test';
import assert from 'node:assert/strict';
import { dice } from './setup.mjs';
import { parseGenkoPaper, cellOf, placeOf, marksOf, sentencesOf, splitChars, countChars, upright, sheetsOf, correctionAt } from '../src/text.js';

const set = (charsPerLine, kinsokuMode) => ({ charsPerLine, kinsokuMode });
const show = (line) => line.map((x) => (x.c || '□') + (x.tail || '')).join('');
const SETS = [15, 20].flatMap((n) => ['school', 'oidashi', 'burasagari'].map((m) => set(n, m)));

test('題名は 3 マス目から、名前は下に 1 マスあけて、本文はその次の行から', () => {
  const { lines, head } = parseGenkoPaper('大根ほり', '3年1組', 'さくら', '　日曜日に、行きました。', set(20, 'school'));
  assert.equal(show(lines[0]), '□□大根ほり' + '□'.repeat(14));
  assert.equal(show(lines[1]), '□'.repeat(11) + '3年1組 さくら□');
  assert.equal(head, 2);
  assert.equal(show(lines[2]).slice(0, 12), '　日曜日に、行きました。');
});

test('教科書の決まり：行のはじめに来る「。」「、」「」」は、前の行の最後のマスに入れる', () => {
  const s = set(20, 'school'), a = 'あ'.repeat(20);
  assert.equal(show(parseGenkoPaper('', '', '', a + '。い', s).lines[1]), 'あ'.repeat(20) + '。');
  assert.equal(show(parseGenkoPaper('', '', '', a + '。」い', s).lines[1]), 'あ'.repeat(20) + '。」');
  // 小さい「っ」や「ー」は、行のはじめに来てもよい
  assert.equal(parseGenkoPaper('', '', '', a + 'った', s).lines[2][0].c, 'っ');
  // 「「」は、行のおわりに置かない
  assert.equal(parseGenkoPaper('', '', '', 'あ'.repeat(19) + '「い」', s).lines[2][0].c, '「');
});

test('どんな文でも、字がぬけない・ふえない・順番が変わらない（600 とおり）', () => {
  const r = dice(7), PARTS = ['あ', 'い', '日', '行', 'っ', 'ゃ', 'ー', '、', '。', '「', '」', '。」', '！', '？', '…', '𠮟', '👨‍👩‍👧', 'が', '1', 'A', '　', '\n', '（', '）', '・'];
  for (let k = 0; k < 600; k++) {
    const text = Array.from({ length: 1 + Math.floor(r() * 90) }, () => PARTS[Math.floor(r() * PARTS.length)]).join(''), s = SETS[k % SETS.length];
    const { lines, head, paras } = parseGenkoPaper('題', '1組', '名', text, s), layout = { lines, head, paras };
    const cells = lines.slice(head).flat().filter((x) => x.idx !== null);
    assert.equal(cells.map((x) => x.c + (x.tail || '')).join(''), text.replace(/\n/g, ''), JSON.stringify([text, s]));
    for (const x of cells) assert.equal(text.slice(x.idx, x.idx + x.c.length), x.c, JSON.stringify([text, s]));
    for (const l of lines) assert.ok(l.length === s.charsPerLine || (s.kinsokuMode === 'burasagari' && l.length > s.charsPerLine), JSON.stringify([text, s]));
    // 字のあるマスをおせば、その字のところが選ばれる。逆に、本文の位置からもマスが分かる
    lines.forEach((l, i) => l.forEach((x, row) => {
      if (i < head || x.idx === null || row >= s.charsPerLine) return;
      assert.equal(placeOf(layout, i, row, text.length), x.idx);
      assert.deepEqual(cellOf(layout, x.idx, s.charsPerLine), { line: i, row });
    }));
    for (let at = 0; at <= text.length; at++) { const c = cellOf(layout, at, s.charsPerLine); assert.ok(c.row >= 0 && c.row < s.charsPerLine && c.line >= head, JSON.stringify([text, s, at])); }
  }
});

test('絵文字や、2 つの番号でできた漢字も、1 マスに 1 つ', () => {
  assert.deepEqual(splitChars('𠮟る👨‍👩‍👧'), ['𠮟', 'る', '👨‍👩‍👧']);
  assert.equal(countChars('　𠮟る。\n 👨‍👩‍👧'), 4);
  assert.equal(upright('3年A組'), '３年Ａ組');
});

test('字数は、空いたマスと改行を数えない。まい数と行数', () => {
  assert.equal(countChars('　今日は、\n　はれ。'), 7);
  assert.deepEqual(sheetsOf(43, 20), { sheets: 2, rows: 3 });
});

test('文の切れ目：会話の「。」」までを 1 つにし、空白だけの行は入れない', () => {
  const t = '　「行こう。」と言った。\n\n　はい！それから';
  assert.deepEqual(sentencesOf(t).map((x) => t.slice(x.start, x.end)), ['「行こう。」', 'と言った。', 'はい！', 'それから']);
  assert.deepEqual(sentencesOf(''), []);
});

const mark = (id, text, word, more = {}) => ({ id, start: text.indexOf(word), end: text.indexOf(word) + word.length, comment: id, originalText: word, status: 'active', ...more });
test('児童が書き足しても消しても、赤ペンは同じ言葉についていく', () => {
  const base = '日曜日に、がっこうえ行きました。とても楽しかったです。';
  const correction = JSON.stringify({ baseText: base, items: [mark('b', base, '楽しかった'), mark('a', base, 'え')] });
  const at = (content) => marksOf({ content, correction }).map((m) => [m.id, m.no, content.slice(m.start, m.end)]);
  assert.deepEqual(at(base), [['a', 1, 'え'], ['b', 2, '楽しかった']]);
  assert.deepEqual(at('きのうの' + base), [['a', 1, 'え'], ['b', 2, '楽しかった']]);
  assert.deepEqual(at('がっこうえ行きました。とても楽しかったです。'), [['a', 1, 'え'], ['b', 2, '楽しかった']]);
  // その言葉ごと消したら、はばの無い印になる（ほかの字には、つかない）
  assert.deepEqual(at('日曜日に、がっこうえ行きました。')[1], ['b', 2, '']);
});

test('こわれた赤ペンのデータでも、落ちない', () => {
  for (const correction of ['', null, undefined, '{', '[]', '{"items":3}', 'null', '"\\"[]\\""', '{"items":[{"id":"x"}]}']) assert.ok(Array.isArray(marksOf({ content: 'あ', correction })), String(correction));
});

test('赤ペンが重なるところは、いちばんせまいものを選ぶ。すんだものは、児童には出さない', () => {
  const list = [{ id: 'wide', start: 0, end: 10 }, { id: 'one', start: 3, end: 4, status: 'resolved' }];
  assert.equal(correctionAt(list, 3, true).id, 'one');
  assert.equal(correctionAt(list, 3, false).id, 'wide');
});
