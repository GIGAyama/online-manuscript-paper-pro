/* 先生の端末と児童の端末で、作品が食いちがったときの合わせ方（src/sync.js）
 * ⚠️ ここがこわれると、書いた文や赤ペンが、だまって消える。いちばん大事な検査。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import './setup.mjs';
import { normalizeDraft } from '../src/store.js';
import { marksOf, parseCorrectionData } from '../src/text.js';
import { fromTeacher, fromStudent, editMarks, giveBack, lastSeenText, mergeLists } from '../src/sync.js';

const T = 'がっこうえ行きました。楽しかったです。';
const work = (o) => normalizeDraft({ id: 'w', title: '題', class: '3年1組', name: 'さくら', content: T, status: 'submitted', updatedTimestamp: 100, ...o });
const pen = (d, items) => editMarks(d, marksOf(d), (l) => [...l, ...items]);
const item = (id, start, end, comment = id) => ({ id, start, end, comment, originalText: T.slice(start, end), status: 'active' });
const items = (d) => parseCorrectionData(d.correction, d.content).items;

test('児童が直している最中に赤ペンが届いても、打ったばかりの文は消えない', () => {
  const back = giveBack(pen(work(), [item('a', 4, 5)]), 'rework', marksOf(pen(work(), [item('a', 4, 5)])));
  const mine = work({ status: 'rework', content: 'がっこうへ行きました。すごく楽しかったです。', title: '新しい題' });
  const got = fromTeacher(mine, back);
  assert.equal(got.content, mine.content); assert.equal(got.title, '新しい題'); assert.equal(got.status, 'rework');
  assert.deepEqual(marksOf(got).map((m) => got.content.slice(m.start, m.end)).length, 1);
});

test('先生が赤ペンを入れたあとに、児童の端末から古い写しが届いても、赤ペンは消えない', () => {
  const mine = pen(work({ note: 'よく書けました', stamp: 'star' }), [item('a', 4, 5)]);
  const got = fromStudent(mine, work({ content: T + '終わり。', correction: '' }));
  assert.equal(got.content, T + '終わり。'); assert.deepEqual(items(got).map((x) => x.id), ['a']); assert.equal(got.note, 'よく書けました'); assert.equal(got.stamp, 'star');
});

test('もう見た返却がもう一度届いても、「提出ずみ」から「再提出」へもどらない', () => {
  const back = giveBack(work(), 'rework', []), first = fromTeacher(work(), back);
  assert.equal(first.status, 'rework');
  const again = { ...first, status: 'submitted' };
  assert.equal(fromTeacher(again, back).status, 'submitted');
  // 新しい返却なら、変わる
  assert.equal(fromTeacher(again, { ...back, status: 'completed', returnedAt: back.returnedAt + 1 }).status, 'completed');
});

test('前の版の先生の返却（時刻が無い）も、受けとれる', () => {
  assert.equal(fromTeacher(work(), work({ status: 'rework', returnedAt: undefined })).status, 'rework');
});

test('児童がまだ返却を見ていないあいだは、書きかけの写しで状態が動かない。提出なら動く', () => {
  const mine = giveBack(work(), 'rework', []);
  assert.equal(fromStudent(mine, work({ status: 'draft' })).status, 'rework');
  assert.equal(fromStudent(mine, work({ status: 'submitted' })).status, 'submitted');
});

test('「なおした」の印は、両方の端末に伝わる。先生がコメントを書きかえたら、もう一度見てもらう', () => {
  const mine = pen(work(), [item('a', 4, 5), item('b', 11, 14)]);
  const done = { ...mine, correction: JSON.stringify({ baseText: T, items: items(mine).map((x) => ({ ...x, status: 'resolved' })) }) };
  assert.deepEqual(items(fromStudent(mine, done)).map((x) => x.status), ['resolved', 'resolved']);
  const again = editMarks(mine, marksOf(mine), (l) => l.map((x) => (x.id === 'b' ? { ...x, comment: '書きかえた' } : x)));
  assert.deepEqual(items(fromTeacher(done, again)).map((x) => x.status), ['resolved', 'active']);
});

test('返したあとで児童が書きかえたら、前に返した文とくらべられる', () => {
  const back = giveBack(work(), 'rework', []);
  const redo = fromStudent(back, work({ content: 'がっこうへ行きました。', status: 'submitted', returnedAt: back.returnedAt }));
  assert.equal(lastSeenText(redo), T);
  // そこへ赤ペンを足しても、くらべるもとは、前に返した文のまま
  assert.equal(lastSeenText(pen(redo, [item('c', 0, 2)])), T);
  // もう一度返したら、くらべるもとは、返した文になる
  const p = pen(redo, [item('c', 0, 2)]);
  assert.equal(lastSeenText(giveBack(p, 'completed', marksOf(p))), 'がっこうへ行きました。');
  assert.equal(lastSeenText(work()), '');
});

test('控えを読みこむと、新しいほうが残る', () => {
  const a = work({ id: 'a', content: '手もと', updatedTimestamp: 200 }), b = work({ id: 'b', content: '手もと', updatedTimestamp: 100 });
  const r = mergeLists([a, b], [work({ id: 'a', content: '控え', updatedTimestamp: 100 }), work({ id: 'b', content: '控え', updatedTimestamp: 100, teacherAt: 300 }), work({ id: 'c' })]);
  assert.deepEqual(r.list.map((d) => [d.id, d.content]), [['a', '手もと'], ['b', '控え'], ['c', T]]); assert.equal(r.added, 1); assert.equal(r.renewed, 1);
});
