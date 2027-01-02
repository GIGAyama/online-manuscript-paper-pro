/* 先生の端末と児童の端末で、作品が食いちがったときの合わせ方（src/sync.js）
 * ⚠️ ここがこわれると、書いた文や赤ペンが、だまって消える。いちばん大事な検査。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import './setup.mjs';
import { normalizeDraft, stampTime } from '../src/store.js';
import { marksOf, parseCorrectionData } from '../src/text.js';
import { admitWork, OWN_KEYS, fromTeacher, fromStudent, devicesOf, owing, holding, worksOf, forTeacher, justLooking, isMyWork, acceptReturn, openCopy, fromFile, editMarks, giveBack, lastSeenText, mergeLists, joinCopies, sameWork, claim, forStudent, withReturnTime, withTeacherTime, teacherTime } from '../src/sync.js';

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

test('先生が消した「ひとこと」とスタンプは、児童の端末から古い写しが届いても、もどらない', () => {
  const mine = work({ note: '', stamp: '', teacherAt: 300 });
  const got = fromStudent(mine, work({ content: T + '終わり。', note: '前のひとこと', stamp: 'star', teacherAt: 200 }));
  assert.equal(got.content, T + '終わり。'); assert.equal(got.note, ''); assert.equal(got.stamp, '');
});

test('児童から来た作品：つけ直した番号は信じない（ほかの子の作品を、置きかえられない）。先の時刻の赤ペンは、いまの時刻にする', () => {
  const d = admitWork({ id: 'mine', sourceId: 'friend', clientId: 'evil', name: 'いたずら', content: 'のっとり', status: 'submitted', peerId: 'p', junk: 'あ'.repeat(999), teacherAt: 9e12, returnedAt: 9e12, updatedTimestamp: 9e12 }, 5000);
  for (const k of ['sourceId', 'peerId', 'junk']) assert.ok(!(k in d), k);
  assert.equal(claim([work({ id: 'friend', clientId: 'ok', name: 'さくら' })], d).id, 'mine');
  assert.deepEqual([d.teacherAt, d.returnedAt, d.updatedTimestamp], [5000, 5000, 9e12]);       // 書いた時刻は、そのまま（時計のずれた端末でも、その子の作品どうしの順は正しい）
  // 先生が、そのあとで入れた赤ペンは、消されない
  const mine = { ...pen(work({}), [item('t', 0, 1)]), teacherAt: 6000 }; assert.equal(items(fromStudent(mine, d)).length, 1);
});

test('前に使った端末に残っていた写しは、つないだだけでは、ほかの端末で書いた新しい文や、提出したものを、置きかえない', () => {
  const at = (o) => work({ status: 'draft', ...o }), old = at({ clientId: 'pc1', content: '前の写し', updatedTimestamp: 100 });
  // 家の端末で書きすすめたあとで、学校の端末をつないだ
  for (const status of ['draft', 'rework', 'submitted', 'completed']) { const mine = at({ clientId: 'pc2', content: '家で書いた文', updatedTimestamp: 500, status }); assert.equal(fromStudent(mine, old), mine, status); }
  // ファイルを開いただけで、まだ何も書いていない端末。書いた端末は、前のまま（つぎの返却が、そちらへ行ってしまわないように）
  for (const status of ['draft', 'rework']) { const mine = at({ clientId: 'pc2', updatedTimestamp: 500, status }); assert.equal(fromStudent(mine, { ...mine, clientId: 'pc1', fileFrom: 'pc2' }), mine); assert.notEqual(fromStudent(mine, { ...mine }), mine); }
  // 開いただけの端末のほうが、先に届いていたときは、あとからつないだ、もとの端末のものにする（ほかの端末のものには、しない。古い写しにも、しない）
  { const first = at({ clientId: 'pc1', fileFrom: 'pc2', updatedTimestamp: 500 }), own = at({ clientId: 'pc2', updatedTimestamp: 500 }); assert.equal(fromStudent(first, own).clientId, 'pc2'); assert.equal(fromStudent(first, own).fileFrom, undefined); assert.equal(fromStudent(first, { ...own, clientId: 'pc3' }), first); assert.equal(fromStudent(first, { ...own, updatedTimestamp: 499 }), first); }
  // 前の端末で、つづきを書きはじめた：書いている途中のものなら、あとで書いたほう。提出ずみのものは、もう一度「提出する」をおすまで、動かない
  const more = { ...old, content: '前の端末でつづきを書いた', updatedTimestamp: 900 };
  assert.equal(fromStudent(at({ clientId: 'pc2', updatedTimestamp: 500 }), more).content, more.content);
  for (const status of ['submitted', 'completed']) { const mine = at({ clientId: 'pc2', content: '家で書いた文', updatedTimestamp: 500, status }); assert.equal(fromStudent(mine, more), mine); assert.equal(fromStudent(mine, { ...more, status: 'submitted' }).content, more.content); }
  // 時計のおくれた端末からでも、「提出する」をおしたものは届く。同じ端末なら、いつものとおり（「取り消す」も届く）
  assert.equal(fromStudent(at({ clientId: 'pc2', updatedTimestamp: 500, status: 'submitted' }), { ...old, status: 'submitted' }).content, '前の写し');
  const back = fromStudent(at({ clientId: 'pc1', updatedTimestamp: 500, status: 'submitted' }), old); assert.equal(back.content, '前の写し'); assert.equal(back.status, 'draft');
  // 端末の番号の無い作品（前の版のもの・ファイルから入れたもの）では、これまでどおり
  assert.equal(fromStudent(at({ updatedTimestamp: 500, status: 'submitted' }), old).content, '前の写し');
});

test('提出したあとで端末をかえた児童にも、赤ペンと返却が届く。ほかの子の端末へは、送らない', () => {
  // g … つながっている端末。has … その端末にある作品。児童の端末が知らせるもの（holding）を、先生の端末で受けとった形（worksOf）
  const g = (key, ...has) => ({ key, works: worksOf(JSON.parse(JSON.stringify(holding(has, key)))) }), d = work({ clientId: 'pc1' }), copy = (o) => work({ clientId: 'pc2', fileFrom: 'pc1', ...o });
  const to = (x, ...guests) => devicesOf(x, [x], guests, key => !guests.some(y => y.key === key));
  assert.deepEqual(to(d), ['pc1']);                                       // つながっていなくても、書いた端末はいつも（つながったときに届く）
  assert.deepEqual(to(d, g('pc2', copy())), ['pc1', 'pc2']); assert.deepEqual(to(d, g('pc2', copy({ name: 'さ くら', content: '書きはじめた' }))), ['pc1', 'pc2']);
  assert.deepEqual(to(d, g('pc2', d)), ['pc1', 'pc2']);                   // 前の版で開いたファイルで、まだ書いていない（書いた端末の番号が、そのまま残っている）
  assert.deepEqual(to(copy(), g('pc1', d)), ['pc2', 'pc1']);              // 家で書いて、ファイルで先生に渡した。学校の端末は、前の文のまま
  assert.deepEqual(to(copy({ id: 'w@pc2', sourceId: 'w' }), g('pc1', d)), ['pc2', 'pc1']);      // 番号をつけ直した作品は、児童の端末での番号で見分ける
  // 書いた端末がつながっているあいだは、そこだけ（ファイルをもらった友だちの端末へは、行かない）。そういう端末が 2 台以上あるときも
  assert.deepEqual(to(d, g('pc2', copy()), g('pc1', d)), ['pc1']); assert.deepEqual(to(d, g('pc2', copy()), g('pc3', copy({ clientId: 'pc3' }))), ['pc1']);
  // 切れたばかりで、つなぎ直しているところかもしれないあいだも、書いた端末だけ（ほかの端末がいるかどうかは、聞かない）
  const asked = []; assert.deepEqual(devicesOf(d, [d], [g('pc2', copy())], (key) => { asked.push(key); return false; }), ['pc1']); assert.deepEqual(asked, ['pc1']);
  // クラスに配ったファイルで、2 人とも名前を直していない。番号も名前も同じでも、たがいの端末のファイルを開いたものではない
  const hand = (key) => work({ name: 'れい', clientId: key, fileFrom: 'sensei' }); assert.deepEqual(to(hand('pc1'), g('pc2', hand('pc2'))), ['pc1']);
  // 名前がちがう・名前が無い・べつの作品しか無い・ごみ箱に入れた・もとの端末が分からない・何も知らせてこない（前の版の児童）端末へは、送らない
  for (const x of [{ name: 'はると' }, { name: ' ' }, { id: 'x' }, { deletedAt: 5 }, { fileFrom: undefined }, { fileFrom: 'pc9' }]) assert.deepEqual(to(d, g('pc2', copy(x))), ['pc1'], JSON.stringify(x));
  assert.deepEqual(to(d, { key: 'pc2' }), ['pc1']); assert.deepEqual(to({ ...d, name: '' }, g('pc2', copy())), ['pc1']);
  for (const clientId of [undefined, '']) assert.deepEqual(to({ ...d, clientId, fileFrom: 'pc2' }, g('pc2', copy({ fileFrom: '' }))), []);      // だれが書いたか分からない
  assert.deepEqual(devicesOf(d, [d, copy({ id: 'w@pc2', sourceId: 'w' })], [g('pc2', copy())], () => true), ['pc1']);      // その端末のぶんが、一覧にべつにある（claim）
  const none = [...'w\n'].reduce((n, c) => (Math.imul(n, 31) + c.codePointAt(0)) | 0, 0); assert.deepEqual(to({ ...d, name: '' }, { key: 'pc2', works: worksOf({ w: [none, 'pc1'] }) }), ['pc1']);      // 名前の無いもの同士は、同じ名前とみない
  // こわれたものを知らせてきても、落ちない。受けとるのは 3000 作品まで
  for (const x of ['abc', 5, [1], null, { w: null }, { w: 'さくら' }, { w: [] }, { w: [{}, {}] }, { w: [NaN, 'pc1'] }]) assert.deepEqual(to(d, { key: 'pc2', works: worksOf(x) }), ['pc1'], JSON.stringify(x));
  assert.equal(worksOf(Object.fromEntries(Array.from({ length: 4000 }, (_, i) => ['w' + i, [1, 'pc1']]))).size, 3000);
});

test('児童の端末が知らせるのは、その子の作品だけ。名前そのものは、送らない', () => {
  const mine = (id, name, o) => work({ id, name, clientId: 'pc2', ...o }), friend = work({ clientId: 'pc1' }), ids = (...list) => Object.keys(holding(list, 'pc2')).sort();
  assert.deepEqual(ids(friend), ['w']); assert.deepEqual(ids(friend, mine('a', 'さくら')), ['a', 'w']);
  // この端末で書いた作品が、みんなべつの名前なら、友だちの作品を開いただけ。書きこんでしまっていても
  assert.deepEqual(ids(friend, mine('a', 'はると')), ['a']); assert.deepEqual(ids({ ...friend, clientId: 'pc2', fileFrom: 'pc1' }, mine('a', 'はると'), mine('b', 'はると')), ['a', 'b']);
  assert.deepEqual(ids(friend, mine('a', 'さくら'), mine('b', 'はると')), ['w']);      // 何人かで使っている端末。その子がここで書いた、ほかの作品があるものだけ
  assert.deepEqual(ids(friend, mine('a', 'はると', { clientId: undefined })), ['a']); assert.deepEqual(ids(friend, mine('a', 'はると', { deletedAt: 5 })), []);      // 前の版で書いたもの・ごみ箱のものも、手がかりにする
  // 名前をまだ書いていない作品も、ほかの子が書いたものかもしれない。何も書いていない紙は、数えない（名前だけ書いた紙は、数える）
  const blank = { title: '', content: '' }; assert.deepEqual(ids(friend, mine('a', '')), []); assert.deepEqual(ids({ ...friend, clientId: 'pc2', fileFrom: 'pc1' }, mine('a', ' ')), []); assert.deepEqual(ids(friend, mine('a', '', blank)), ['w']); assert.deepEqual(ids(friend, mine('a', 'はると', blank)), ['a']);
  const sent = JSON.stringify(holding([friend, mine('a', 'さくら', { fileFrom: 'pc3', teacherAt: 7 }), mine('b', 'さくら')], 'pc2')), [w, a, b] = Object.values(JSON.parse(sent)); assert.ok(!sent.includes('さくら')); assert.deepEqual([w[1], a[1], b[1]], ['pc1', 'pc3', '']); assert.deepEqual([w[2], a[2]], [0, 7]); assert.notEqual(w[0], a[0]);      // 同じ名前でも、作品ごとにちがう数
});

test('返却が届いても、児童の端末にある文は、けっして変わらない。ほかの子の作品は、受けとらない', () => {
  const here = work({ clientId: 'pc1', content: '学校で書いた文', memo: { a: 'メモ', b: '', c: '' }, status: 'draft', updatedTimestamp: 100 }), home = work({ clientId: 'home', title: '家の題', content: '家で書いた文', updatedTimestamp: 900 });
  const back = giveBack(pen(home, [item('a', 0, 1)]), 'rework', [item('a', 0, 1)]), got = fromTeacher(here, back);
  for (const k of [...OWN_KEYS, 'clientId', 'updatedTimestamp']) assert.deepEqual(got[k], here[k], k); assert.deepEqual([got.status, items(got).length, lastSeenText(got)], ['rework', 1, home.content]);
  const ok = (x, y, ...more) => isMyWork([...(x ? [x] : []), ...more], x, y, 'pc1'), other = (name) => work({ id: 'a', name, clientId: 'pc1' });
  assert.ok(ok(here, back)); assert.ok(ok({ ...here, name: 'さ くら' }, back)); assert.ok(ok(here, back, other('はると'), other('さくら')));
  for (const more of [[], [other('はると')]]) { assert.ok(ok(undefined, { ...back, clientId: 'pc1' }, ...more)); assert.ok(ok({ ...here, name: '山田 さくら' }, { ...back, clientId: 'pc1' }, ...more)); assert.ok(ok(here, { ...back, clientId: undefined, name: '' }, ...more)); }      // この端末で書いたものなら、名前を直したあとでも、消したあとでも
  assert.ok(!ok({ ...here, name: 'はると' }, back)); assert.ok(!ok(undefined, back));
  for (const name of ['はると', '']) assert.ok(!ok(here, back, other(name)));      // つないだあとで、その子の作品ができた（開いていたのは、友だちの作品だった）
  // もとの端末（fileFrom）は、その端末のもの。返却や、べつの端末からの提出にあるものと、まざらない
  assert.equal(fromTeacher(here, { ...back, fileFrom: 'pc1' }).fileFrom, undefined); assert.equal(fromStudent(work({ clientId: 'pc3', fileFrom: 'pc9' }), work({ clientId: 'pc1' })).fileFrom, undefined); assert.equal(fromStudent(here, { ...home, fileFrom: 'pc1' }).fileFrom, 'pc1');
});

test('友だちの作品を開いて、書きかえて出しても、先生の言葉は、その友だちには届かない', () => {
  const mine = (id, name) => work({ id, name, clientId: 'pc2' }), opened = work({ clientId: 'pc2', fileFrom: 'pc1', content: '書きかえた文' });
  for (const list of [[opened], [opened, mine('a', 'さくら')]]) assert.equal(forTeacher(list, opened, 'pc2'), opened);      // 端末をかえた、その子のもの
  for (const name of ['はると', '']) { const { fileFrom, ...rest } = forTeacher([opened, mine('a', name)], opened, 'pc2'); assert.equal(fileFrom, undefined); assert.deepEqual(rest, (({ fileFrom, ...x }) => x)(opened)); }
  const plain = mine('a', 'はると'); assert.equal(forTeacher([opened, plain], plain, 'pc2'), plain);
  // 友だちの作品を開いただけなら、書いている途中のものとしては送らない。書きかえたもの・自分のもの・端末をかえた子のもの・名前の無いものは、送る
  const just = work({ clientId: 'pc1', fileFrom: 'pc1' }), look = (d, ...more) => justLooking([d, ...more], d, 'pc2');
  for (const name of ['はると', '']) assert.equal(look(just, mine('a', name)), true);
  for (const [d, ...more] of [[opened, plain], [plain, just], [just], [just, mine('a', 'さくら')], [{ ...just, name: '' }, plain], [{ ...just, clientId: '' }, plain]]) assert.equal(look(d, ...more), false, `${d.name}|${d.clientId}|${more.length}`);
  // 先生に届いたあと：はると の端末がいなくなっても、さくら の端末へは行かない
  const sakura = work({ clientId: 'pc1' }), guest = { key: 'pc1', works: worksOf(holding([sakura], 'pc1')) }, got = (list) => admitWork(JSON.parse(JSON.stringify(forTeacher(list, opened, 'pc2'))));
  assert.deepEqual(devicesOf(got([opened, mine('a', 'はると')]), [], [guest], () => true), ['pc2']); assert.deepEqual(devicesOf(got([opened]), [], [guest], () => true), ['pc2', 'pc1']);
});

test('返したのに、まだ届いていない端末には、あとから、1 回だけ届ける', () => {
  const d = giveBack(work({ clientId: 'pc1' }), 'rework', []), copy = work({ clientId: 'pc2', fileFrom: 'pc1' }), guest = (key, ...list) => ({ key, works: worksOf(holding(list, key)) }), pc2 = guest('pc2', copy);
  const ids = (list, guests, away = () => true) => owing(list, guests, away).map(([key, x]) => [key, x.id]);
  assert.deepEqual(ids([d], [pc2]), [['pc2', 'w']]); assert.deepEqual(ids([d], [pc2], () => false), []); assert.deepEqual(ids([d], []), []);
  assert.deepEqual(ids([{ ...d, id: 'w@pc1', sourceId: 'w' }], [pc2]), [['pc2', 'w@pc1']]);      // 番号をつけ直した作品
  for (const x of [work({ clientId: 'pc1' }), editMarks(work({ clientId: 'pc1' }), [], l => l), { ...d, status: 'submitted' }]) assert.deepEqual(ids([x], [pc2]), [], x.status);      // まだ返していない（ひとことは、書いている途中かもしれない）・また提出された
  // 返したあとで、いま使っている端末がつづきを書きはじめて、書いた端末になった。書いた端末がもう持っている・何も知らせてこない（前の版の児童）なら、送らない
  const moved = { ...d, clientId: 'pc2', fileFrom: 'pc1' }; assert.deepEqual(ids([moved], [pc2], () => false), [['pc2', 'w']]); assert.deepEqual(ids([moved], [{ key: 'pc2' }]), []); assert.deepEqual(ids([moved], [guest('pc2', moved)]), []);
  assert.deepEqual(ids([d], [guest('pc2', acceptReturn(copy, d, 'pc2'))]), []);                  // もう持っている
  pc2.works.get('w').at = teacherTime(d); assert.deepEqual(ids([d], [pc2]), []); assert.deepEqual(ids([editMarks(d, [], l => l)], [pc2]), []); assert.deepEqual(ids([giveBack(d, 'completed', [])], [pc2]), [['pc2', 'w']]);      // 送ったあと。また赤ペンを入れているところ。また返した
});

test('先生が見たのが、べつの端末の文なら、「完了」でも、この端末の、まだ出していない文は、書けるまま', () => {
  const home = work({ clientId: 'home', content: '家で書いた文', updatedTimestamp: 900 }), here = (o) => work({ clientId: 'pc1', content: '学校で書いた文', status: 'draft', ...o });
  const got = (mine, back) => { const d = acceptReturn(mine, back, 'pc1'); if (mine) for (const k of OWN_KEYS) assert.deepEqual(d[k], mine[k], k); return [d.status, d.elsewhere]; };
  for (const status of ['draft', 'rework', 'submitted']) assert.deepEqual(got(here({ status }), giveBack(home, 'completed', [])), ['rework', 'completed'], status);
  assert.deepEqual(got(here(), giveBack(home, 'rework', [])), ['rework', 'rework']); assert.deepEqual(got(here(), giveBack({ ...home, content: '' }, 'completed', [])), ['rework', 'completed']);
  assert.deepEqual(got(here(), editMarks(home, [], l => l)), ['draft', 'submitted']);            // まだ返していない。赤ペンだけ
  assert.deepEqual(got(here({ status: 'completed', returnedAt: 5 }), giveBack(home, 'completed', [])), ['completed', 'completed']);      // この端末の文も、もう見てもらっている
  // 先生が見たのが、この端末の文のとき（同じ文・この端末で書いたもの・書いた端末が分からないもの）は、「完了」
  assert.deepEqual(got(here({ content: home.content }), giveBack(home, 'completed', [])), ['completed', undefined]);
  for (const clientId of ['pc1', undefined]) assert.deepEqual(got(here({ status: 'submitted' }), giveBack({ ...home, clientId }, 'completed', [])), ['completed', undefined], String(clientId));
  assert.deepEqual(got(undefined, giveBack({ ...home, clientId: 'pc1' }, 'completed', [])), ['completed', undefined]);
  // もう受けとった返却が、もう一度届いても、状態は動かない
  const back = giveBack(home, 'completed', []); assert.deepEqual(got({ ...acceptReturn(here(), back, 'pc1'), status: 'submitted' }, back), ['submitted', 'completed']);
  // 2 つのタブで開いていても、知らせは消えない
  const tab = { ...here(), elsewhere: undefined }, one = joinCopies(tab, acceptReturn(here(), back, 'pc1')); assert.deepEqual([one.status, one.elsewhere, one.content], ['rework', 'completed', tab.content]);
});

test('先生が返したファイルを開いたときも、この端末の文のほうが新しければ、文はそのままで、「完了」で閉じない', () => {
  const home = work({ clientId: 'home', content: '家で書いた文', updatedTimestamp: 300 }), here = work({ clientId: 'pc1', content: '学校で書いた文', status: 'draft', updatedTimestamp: 900 }), back = { ...giveBack(home, 'completed', []), gotAt: 7 };
  const a = openCopy({ ...here, gotAt: 3 }, back, 'pc1'); assert.deepEqual([a.status, a.elsewhere, a.content, a.gotAt], ['rework', 'completed', here.content, 7]); assert.equal(openCopy(here, home, 'pc1'), here);
  const b = openCopy({ ...here, updatedTimestamp: 100 }, back, 'pc1'); assert.deepEqual([b.status, b.elsewhere, b.content], ['completed', undefined, home.content]);      // ファイルのほうが新しい。先生が見た文そのもの
  const c = openCopy({ ...here, content: home.content }, back, 'pc1'); assert.deepEqual([c.status, c.elsewhere, c.content], ['completed', undefined, home.content]);
});

test('端末の時計が進んでいても、あとから書いたもの・あとから返したものが、かならず新しくなる', () => {
  const ahead = Date.now() + 3600000, d = work({ clientId: 'home', updatedTimestamp: ahead, returnedAt: ahead, teacherAt: ahead });
  assert.ok(stampTime(d).updatedTimestamp > ahead); assert.ok(Math.abs(stampTime({}).updatedTimestamp - Date.now()) < 1000);
  const back = giveBack(d, 'rework', []); assert.ok(back.returnedAt > ahead && back.teacherAt > ahead); assert.ok(editMarks(d, [], l => l).teacherAt > ahead);
  assert.equal(fromTeacher({ ...d, status: 'submitted' }, back).status, 'rework');      // 先生の端末の時計が直ったあとの返却も、新しい返却として届く
  assert.equal(normalizeDraft({ ...d, ...stampTime({ updatedTimestamp: 8.64e15 }) }).updatedTimestamp, 8.64e15);      // 日づけにできる数を、こえない
});

test('児童の端末で、作品をぜんぶファイルにしたものを読みこんでも、ちがう子の作品は、たがいに消し合わない', () => {
  const file = (name, clientId, more) => [work({ name, clientId, content: `${name}の文`, ...more }), work({ id: clientId, name, clientId, content: `${name}の、べつの作品` })];
  let list = mergeLists([], file('さくら', 'pc1'), claim).list; list = mergeLists(list, file('はると', 'pc2', { updatedTimestamp: 900 }), claim).list;
  assert.deepEqual(list.map(d => d.content).sort(), ['さくらの文', 'さくらの、べつの作品', 'はるとの文', 'はるとの、べつの作品'].sort());
  const again = mergeLists(list, file('はると', 'pc2', { updatedTimestamp: 900 }), claim); assert.equal(again.added + again.renewed, 0);
});

test('児童が消した組み立てメモは、先生の端末でも消え、返却が届いても、もどらない', () => {
  const wire = (d) => normalizeDraft(JSON.parse(JSON.stringify(d))), memo = { a: '前のメモ', b: '', c: '' };
  const got = wire(fromStudent(work({ memo }), wire(work({})))); assert.ok(!('memo' in got));
  const back = wire(fromTeacher(work({}), giveBack(work({ memo }), 'rework', []))); assert.equal(back.status, 'rework'); assert.ok(!('memo' in back));
  // 書いてあるメモは、どちらの向きでも、児童のものが残る
  const mine = { a: 'いまのメモ', b: '', c: '' }; assert.deepEqual(wire(fromStudent(work({ memo }), wire(work({ memo: mine })))).memo, mine); assert.deepEqual(wire(fromTeacher(work({ memo: mine }), giveBack(work({ memo }), 'rework', []))).memo, mine);
});

test('中身が同じか：児童が書いたものだけを、くらべられる', () => {
  const a = work({ memo: { a: '1', b: '', c: '' } }); assert.ok(sameWork(a, { ...a, note: 'ひとこと', status: 'completed', updatedTimestamp: 1 }, OWN_KEYS)); assert.ok(!sameWork(a, { ...a, note: 'ひとこと' }));
  for (const k of OWN_KEYS) assert.ok(!sameWork(a, { ...a, [k]: 'かえた' }, OWN_KEYS), k);
});

test('先生が別の端末で入れた赤ペンとひとことは、児童の写しから受けとれる', () => {
  const mine = { ...pen(work({ note: '古い' }), [item('a', 4, 5)]), teacherAt: 100 };
  const got = fromStudent(mine, { ...pen(work({ note: '新しい' }), [item('b', 0, 2)]), teacherAt: 200 });
  assert.deepEqual(items(got).map((x) => x.id), ['b']); assert.equal(got.note, '新しい');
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

test('控えを読みこむと、文も赤ペンも、それぞれ新しいほうが残る', () => {
  const a = work({ id: 'a', content: '手もと', updatedTimestamp: 200, note: '手もと', teacherAt: 210 }), b = work({ id: 'b', content: '手もと', updatedTimestamp: 200, teacherAt: 210 }), c = work({ id: 'c', content: '手もと', updatedTimestamp: 100, note: '手もと', teacherAt: 300 });
  const r = mergeLists([a, b, c], [work({ id: 'a', content: '控え', updatedTimestamp: 100, note: '控え', teacherAt: 150 }), work({ id: 'b', content: '控え', updatedTimestamp: 100, note: '控え', teacherAt: 400 }), work({ id: 'c', content: '控え', updatedTimestamp: 200, note: '控え', teacherAt: 150 }), work({ id: 'd' })]);
  assert.deepEqual(r.list.map((d) => [d.id, d.content, d.note]), [['a', '手もと', '手もと'], ['b', '手もと', '控え'], ['c', '控え', '手もと'], ['d', T, '']]);
  assert.equal(r.added, 1); assert.equal(r.renewed, 2); assert.equal(r.list[0], a);
});

test('家で書き直したファイルを持ってきたら、その文になる。学校で返された赤ペンは残る', () => {
  // 学校で提出（100）→ 家へ持ち帰って書き直す（150）→ その間に、学校の端末に返却（200）が届いていた
  const back = giveBack(pen(work({ updatedTimestamp: 100 }), [item('a', 4, 5)]), 'rework', marksOf(pen(work(), [item('a', 4, 5)])));
  const school = fromTeacher(work({ updatedTimestamp: 100 }), { ...back, returnedAt: 200, teacherAt: 200 });
  assert.equal(school.updatedTimestamp, 100);                      // 書いた時刻は、返されても動かない
  const home = work({ content: 'がっこうへ行きました。とても楽しかったです。', status: 'draft', updatedTimestamp: 150 }), got = joinCopies(school, home);
  assert.equal(got.content, home.content); assert.equal(got.status, 'rework'); assert.equal(got.returnedAt, 200); assert.equal(items(got).length, 1);
  // 先生からもらった赤ペンのファイル（文は前のまま）を開いても、書き直した文は消えない
  const more = joinCopies(got, { ...back, note: 'もう少し', returnedAt: 300, teacherAt: 300 });
  assert.equal(more.content, home.content); assert.equal(more.note, 'もう少し');
  assert.equal(joinCopies(more, home), more);                      // 新しいものが無ければ、そのまま
});

test('先生が前のファイルを開いても、あとから届いた提出は消えない', () => {
  const now = work({ content: '新しい文', updatedTimestamp: 200 });
  assert.equal(fromFile(now, work({ content: '前の文', updatedTimestamp: 100, status: 'draft' })), now);
  // 同じファイルを 2 回開いても、完了にした作品が「提出」にもどらない
  const done = giveBack(now, 'completed', []);
  assert.equal(fromFile(done, work({ content: '新しい文', updatedTimestamp: 200 })), done);
  // 新しいファイルは、提出として受けとる。書いている途中のものが先に届いていても、同じ
  assert.deepEqual([undefined, work({ status: 'draft', updatedTimestamp: 100 }), work({ status: 'draft', updatedTimestamp: 200 })].map((m) => { const r = fromFile(m, work({ content: '新しい文', updatedTimestamp: 200, status: 'draft' })); return [r.status, r.content]; }), Array(3).fill(['submitted', '新しい文']));
  // 返した作品のファイルは、書き直してあれば提出。先生が自分で書き出したものなら、返したまま
  assert.equal(fromFile(done, { ...done, content: '直した文', status: 'rework', returnedAt: 300, updatedTimestamp: 400 }).status, 'submitted');
  assert.equal(fromFile(undefined, { ...done, status: 'rework', returnedAt: 300, updatedTimestamp: 200 }).status, 'rework');
});

test('先生が同じファイルをクラスに配っても、ちがう子の作品が、たがいに消し合わない', () => {
  let list = [];
  const send = (x) => { const d = claim(list, work({ status: 'draft', ...x })), mine = list.find((y) => y.id === d.id), next = fromStudent(mine, d); list = mine ? list.map((y) => (y === mine ? next : y)) : [...list, next]; return next; };
  send({ clientId: 'c1', name: 'さくら', content: 'さくらの文' }); const b = send({ clientId: 'c2', name: 'はると', content: 'はるとの文' });
  send({ clientId: 'c1', name: 'さくら', content: 'さくらの文。つづき' }); send({ clientId: 'c2', name: 'はると', content: 'はるとの文。つづき' });
  assert.deepEqual(list.map((d) => [d.name, d.content]), [['さくら', 'さくらの文。つづき'], ['はると', 'はるとの文。つづき']]);
  assert.notEqual(b.id, 'w'); assert.equal(forStudent(b).id, 'w'); assert.equal('sourceId' in forStudent(b), false); assert.deepEqual(forStudent(list[0]), list[0]);
  // 同じ子が、べつの端末から出したときは、同じ作品（書き直していれば、そちらの文になる。開いただけなら、もとのまま）
  send({ clientId: 'c9', name: 'さ くら', content: 'さくらの文。つづき' }); assert.equal(list.length, 2); assert.equal(list[0].clientId, 'c1');
  send({ clientId: 'c9', name: 'さ くら', content: '家の端末から', updatedTimestamp: 900 }); assert.equal(list.length, 2); assert.equal(list[0].content, '家の端末から'); assert.equal(list[0].clientId, 'c9');
  // 名前をまだ書いていない 2 人も、まざらない
  list = []; send({ clientId: 'c1', name: '', content: 'あ' }); send({ clientId: 'c2', name: '', content: 'い' }); assert.equal(list.length, 2);
  // ファイルで出したもの（端末の番号が無いこともある）は、名前で見分ける
  list = [work({ name: 'さくら' })]; assert.equal(claim(list, work({ name: 'さくら' })).id, 'w'); assert.notEqual(claim(list, work({ name: 'はると' })).id, 'w');
});

test('前の版で返した作品にも、返した時刻がつく（無いと、つぎにつないだときに届かない）', () => {
  assert.equal(withReturnTime(work({ status: 'rework', updatedTimestamp: 100 })).returnedAt, 100); assert.equal(withReturnTime(work()).returnedAt, undefined);
  assert.equal(teacherTime(withTeacherTime(work({ correction: JSON.stringify({ baseText: T, items: [item('a', 4, 5)] }) }))), 100);
  assert.equal(teacherTime(withTeacherTime(work())), 0); assert.equal(teacherTime(withTeacherTime(work({ status: 'completed', returnedAt: 70 }))), 70);
});

test('書いた時刻だけがちがうものは、同じ作品とみなす（開き直しただけで、書き直したことにならないように）', () => {
  assert.equal(sameWork(work(), work({ updatedTimestamp: 999, updatedAt: 'きのう', clientId: 'x' })), true);
  for (const x of [{ content: 'ちがう' }, { title: 'ちがう' }, { memo: { a: 'は' } }, { status: 'draft' }, { checks: ['a'] }, { stamp: 'star' }]) assert.equal(sameWork(work(), work(x)), false);
});
