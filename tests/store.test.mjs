/* 端末にしまうものの形（src/store.js）と、あいことば（src/room.js） */
import test from 'node:test';
import assert from 'node:assert/strict';
import './setup.mjs';
import { normalizeDraft, admitDraft, capText, TEXT_MAX, WORDS_MAX, LINES_MAX, normalizeSettings, normalizeClassInfo, addHistory, hasWriting, createEmptyDraft, migrateLegacySecrets, sha256Hex, LEGACY_API_KEY, LEGACY_PASS_KEY, TEACHER_PASS_HASH_KEY, safeParse, save, load } from '../src/store.js';
import { generateRoomCode, normalizeRoomCode, formatRoomCode, peerIdForRoomCode, ROOM_CODE_ALPHABET } from '../src/room.js';

test('こわれた作品でも、同じ形にそろえる（入力欄がこわれない）', () => {
  for (const raw of [null, 3, 'x', [], {}, { id: 5, title: null, content: undefined, status: 'なぞ', stamp: 'x', checks: 'a', memo: 3, paper: 'x', returnedAt: 'きのう' }]) {
    const d = normalizeDraft(raw);
    for (const k of ['id', 'title', 'class', 'name', 'content', 'note', 'stamp']) assert.equal(typeof d[k], 'string', k);
    assert.equal(d.status, 'draft'); assert.deepEqual(d.checks, []); assert.ok(d.id && !('memo' in d) && !('paper' in d) && !('returnedAt' in d));
  }
});

test('前の版の作品は、中身を変えずに読める', () => {
  const old = { id: 'x', title: '題', class: '3-1', name: 'な', content: '文', status: 'returned', correction: '{"baseText":"文","items":[]}', updatedAt: '2026/1/1', updatedTimestamp: 5, createdAt: '2026/1/1', peerId: 'p' };
  const d = normalizeDraft(old);
  for (const k of Object.keys(old)) assert.deepEqual(d[k], old[k], k);
});

test('設定は、決めた値だけを通す', () => {
  assert.deepEqual(normalizeSettings({ charsPerLine: 99, kinsokuMode: 'x', goal: -5, textSize: 'z', voiceRate: 9 }), { charsPerLine: 20, kinsokuMode: 'school', goal: 0, textSize: 'm', voiceRate: 1 });
  assert.equal(normalizeSettings({ kinsokuMode: 'oidashi' }).kinsokuMode, 'oidashi');
  assert.equal(normalizeSettings({ goal: '400' }).goal, 400);
  assert.deepEqual(normalizeClassInfo({ theme: 'あ'.repeat(500), goal: 300, paper: { charsPerLine: 15 } }), { theme: 'あ'.repeat(200), goal: 300, paper: { charsPerLine: 15, kinsokuMode: 'school' } });
  assert.deepEqual(normalizeClassInfo(null), { theme: '', goal: 0, paper: null });
});

test('前の文の控えは、10 まで・同じ文は 1 つ・空は入れない', () => {
  let h = [];
  for (let i = 0; i < 15; i++) h = addHistory(h, { id: 'a', at: i, text: '文' + i });
  assert.equal(h.length, 10); assert.equal(h[0].text, '文14');
  assert.equal(addHistory(h, { id: 'a', at: 99, text: '文10' }).filter((x) => x.text === '文10').length, 1);
  assert.equal(addHistory(h, { id: 'a', at: 99, text: '  ' }).length, 10);
  for (let i = 0; i < 20; i++) h = addHistory(h, { id: 'b' + i, at: i, text: 'あ'.repeat(10000) });
  assert.ok(h.reduce((n, x) => n + x.text.length, 0) <= 120000);
  assert.deepEqual(addHistory('こわれた', { id: 'a', at: 1, text: 'x' }).length, 1);
});

test('何も書いていない紙は、作品として残さない', () => {
  assert.equal(hasWriting(createEmptyDraft()), false);
  assert.equal(hasWriting(normalizeDraft({ memo: { a: 'メモ' } })), true);
});

test('前の版が残した APIキーと、平文のパスワードを、片づける', async () => {
  localStorage.setItem(LEGACY_API_KEY, 'k'); sessionStorage.setItem(LEGACY_API_KEY, 'k'); localStorage.setItem(LEGACY_PASS_KEY, 'ひみつ');
  await migrateLegacySecrets();
  assert.equal(localStorage.getItem(LEGACY_API_KEY), null); assert.equal(sessionStorage.getItem(LEGACY_API_KEY), null); assert.equal(localStorage.getItem(LEGACY_PASS_KEY), null);
  assert.equal(localStorage.getItem(TEACHER_PASS_HASH_KEY), await sha256Hex('ひみつ'));
});

test('しまったものを、読み出せる。こわれていたら、代わりのものを返す', () => {
  save('k', { a: 1 }); assert.deepEqual(load('k', null), { a: 1 });
  localStorage.setItem('k', '{'); assert.deepEqual(load('k', []), []); assert.equal(safeParse('null', 7), 7);
});

test('あいことば：見まちがえる字を使わない。小文字でも、「-」が無くても通る', () => {
  assert.ok(!/[01OIL]/.test(ROOM_CODE_ALPHABET));
  const seen = new Set(Array.from({ length: 300 }, () => generateRoomCode()));
  assert.equal(seen.size, 300);
  for (const c of seen) { assert.equal(c.length, 10); assert.equal(normalizeRoomCode(formatRoomCode(c).toLowerCase()), c); }
  assert.equal(normalizeRoomCode(' abc23 - km7pq '), 'ABC23KM7PQ'); assert.equal(formatRoomCode('abc23km7pq'), 'ABC23-KM7PQ'); assert.equal(peerIdForRoomCode('abc23-km7pq'), 'genko-pro-ABC23KM7PQ');
});

test('長すぎる文は、入るところまで。改行だけが何万も来ても、行の数をおさえる', () => {
  assert.equal(capText('あ\nい\n'), 'あ\nい\n'); assert.equal(capText(5), ''); assert.equal(capText('あ'.repeat(99999)).length, TEXT_MAX);
  const s = capText('あ\n'.repeat(5000)); assert.equal(s.split('\n').length, LINES_MAX + 1); assert.equal(s.replace(/\n/g, ''), 'あ'.repeat(5000));       // 字は消さない
});

test('ほかの端末やファイルから来た作品：決めた項目だけを、決めた長さまで', () => {
  const big = 'あ'.repeat(900000), d = admitDraft({ id: 'x', title: big, class: big, name: big, content: big, note: big, correction: big, returnedText: big, memo: { a: big, b: big, c: big }, checks: Array(999).fill(big), clientId: big, fileFrom: big, sourceId: big, updatedAt: { toString: 1 }, junk: big, peerId: 'p', sample: 'yes', updatedTimestamp: 5, teacherAt: 1e300, returnedAt: -1, gotAt: NaN });
  assert.ok(JSON.stringify(d).length < 400000, String(JSON.stringify(d).length)); for (const k of ['junk', 'peerId', 'sample']) assert.ok(!(k in d), k);
  assert.equal(d.updatedTimestamp, 5); for (const k of ['teacherAt', 'returnedAt', 'gotAt']) assert.ok(!(k in d), k);       // 日づけにできない時刻は、無いものとする
  assert.equal(typeof d.updatedAt, 'string'); for (const k of ['clientId', 'fileFrom', 'sourceId']) assert.equal(d[k].length, 200, k);
  for (const raw of [null, 3, 'x', [], undefined]) assert.equal(admitDraft(raw).status, 'draft'); for (const k of ['clientId', 'fileFrom', 'sourceId']) assert.ok(!(k in admitDraft({ [k]: { toString: 1 } })), k);
  const own = { id: 'x', title: '題', class: '3-1', name: 'な', content: '文', status: 'rework', note: 'ひとこと', stamp: 'star', correction: '{"baseText":"文","items":[]}', memo: { a: 'は', b: 'な', c: 'お' }, checks: ['read'], paper: { charsPerLine: 15, kinsokuMode: 'oidashi' }, returnedText: '前', updatedAt: '2026/1/1', updatedTimestamp: 5, teacherAt: 6, returnedAt: 7, gotAt: 8, deletedAt: 9, clientId: 'c', fileFrom: 'f', sourceId: 's', sample: true };
  assert.deepEqual(admitDraft(own), own);       // ふつうの作品は、何も変わらない
  assert.equal(admitDraft({ note: 'あ'.repeat(2000) }).note.length, 2000); assert.equal(WORDS_MAX, 2000);       // 先生のひとことは、書けるところまで、そのまま届く
  assert.ok(!('elsewhere' in admitDraft({ ...own, elsewhere: 'rework' }))); assert.equal(normalizeDraft({ elsewhere: 'rework' }).elsewhere, 'rework'); assert.ok(!('elsewhere' in normalizeDraft({ elsewhere: true })));       // その端末だけの印は、ほかの端末へうつらない
});

test('この端末にある作品では、知らない項目も、長い文も、そのまま。形のくずれた赤ペンは、文字にそろえる', () => {
  // 知らない項目 … 新しい版が足したものを、古い版のタブが消してしまわないように
  const long = 'あ'.repeat(TEXT_MAX + 5), d = normalizeDraft({ id: 'x', later: 1, content: long, title: long }); assert.equal(d.later, 1); assert.equal(d.content, long); assert.equal(d.title, long);
  assert.equal(normalizeDraft({ correction: { baseText: '文', items: [] } }).correction, '{"baseText":"文","items":[]}'); for (const c of [null, undefined, 5, true]) assert.equal(normalizeDraft({ correction: c }).correction, '');
});
