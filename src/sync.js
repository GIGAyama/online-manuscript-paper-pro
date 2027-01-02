/* sync.js — 同じ作品が、先生の端末と児童の端末で食いちがったときの合わせ方。画面は持たない。
 *
 * きまりは 1 つ：書いた人のものは、書いた人の端末が正しい。
 *   本文・題名・名前・メモ・「なおした」の印 … 児童   赤ペン・ひとこと・スタンプ・返却 … 先生
 *
 * ⚠️ 前の版は、届いた作品でまるごと置きかえていた。すると
 *      ・児童が直している最中に、先生が赤ペンを 1 つ足すと、打ったばかりの文が消える
 *      ・先生が赤ペンを入れたあとで、児童の端末から古い写しが届くと、赤ペンが消える
 *    の両方が起きた。 */
import { RETURNED_STATUSES, admitDraft, hasWriting, str, timeAfter } from './store.js';
import { parseCorrectionData } from './text.js';

/** 赤ペンに、相手の端末の「なおした」の印を写す。コメントが書きかわっていたら、写さない（もう一度見てもらう） */
const withDone = (items, other) => {
    const map = new Map(other.map(x => [x.id, x]));
    return items.map(x => { const y = map.get(x.id); return y && y.comment === x.comment && y.status !== x.status ? { ...x, status: y.status } : x; });
};
/** 児童のもののうち、無くてもよいもの。無いのは「消した」なので、相手の端末に残っていても、もどさない */
const ownOf = ({ memo, fileFrom }) => ({ memo, fileFrom });
const later = (a, b) => Math.max(a || 0, b || 0) || undefined;
/** 児童が、文を書いた時刻 */
const written = (d) => d.updatedTimestamp || 0;
/** 先生が最後にさわった時刻（赤ペン・返却） */
export const teacherTime = (d) => Math.max((d && d.teacherAt) || 0, (d && d.returnedAt) || 0);

/** 前の版で返した作品に、返した時刻を足す（前の版は、返した時刻を持っていない） */
export const withReturnTime = (d) => (RETURNED_STATUSES.includes(d.status) && !d.returnedAt ? { ...d, returnedAt: d.updatedTimestamp || 1 } : d);
/** 先生の端末で：前の版で赤ペンを入れた作品にも、さわった時刻を足す（無いと、つぎに児童がつないだときに、赤ペンが届かない） */
export const withTeacherTime = (raw) => {
    const d = withReturnTime(raw);
    return !teacherTime(d) && d.correction && parseCorrectionData(d.correction, '').items.length ? { ...d, teacherAt: d.updatedTimestamp || 1 } : d;
};

/** 児童の端末で：先生から届いた作品 theirs を、手もとの作品 mine に合わせる */
export const fromTeacher = (mine, theirs) => {
    if (!mine) return { ...theirs, deletedAt: undefined };
    const a = parseCorrectionData(mine.correction, mine.content), b = parseCorrectionData(theirs.correction, theirs.content);
    // もう見た返却が、もう一度届いただけなら、状態は動かさない（出し直したあとに「再提出」へもどらないように）
    const fresh = RETURNED_STATUSES.includes(theirs.status) && (!theirs.returnedAt || theirs.returnedAt > (mine.returnedAt || 0));
    // ⚠️ updatedTimestamp は、児童が文を書いた時刻のまま動かさない。返された時刻にすると、家で書き直して持ってきたファイルのほうが、古く見えてしまう
    return {
        ...theirs, ...mine, ...ownOf(mine),
        correction: b.items.length || theirs.correction ? JSON.stringify({ baseText: b.baseText, items: withDone(b.items, a.items) }) : '',
        note: theirs.note, stamp: theirs.stamp, teacherAt: theirs.teacherAt, returnedText: theirs.returnedText, elsewhere: theirs.elsewhere,
        returnedAt: later(mine.returnedAt, theirs.returnedAt),
        status: fresh ? theirs.status : mine.status,
    };
};

/** 先生の端末で：児童から来た作品（つないで届いたもの・児童のファイル）を、受けとれる形にする。
 *  つけ直した番号（sourceId）は、先生の端末だけが決める。児童の端末から来たものを信じると、ほかの子の作品を置きかえられてしまう。
 *  赤ペンの時刻が、いまより先なら、いまにする（その子の写しの赤ペンが、いつまでも先生のものより新しくならないように） */
export const admitWork = (raw, now = Date.now()) => {
    const { sourceId, ...d } = admitDraft(raw);
    for (const k of ['teacherAt', 'returnedAt']) if (d[k] > now) d[k] = now;
    return d;
};
/** 先生の端末で：児童から届いた作品 theirs を、手もとの作品 mine に合わせる */
export const fromStudent = (mine, theirs) => {
    if (!mine) return theirs;
    // 前に使った端末に残っていた写しや、ファイルを開いただけの写しが、つないだだけで、ほかの端末で書いた新しい文や、提出したものを、置きかえないように。
    // 「提出する」をおしたものは、いつでも受けとる（端末の時計は、ずれていることがある）
    if (mine.clientId && theirs.clientId && mine.clientId !== theirs.clientId && theirs.status !== 'submitted') {
        if (written(theirs) < written(mine) || mine.status === 'submitted' || mine.status === 'completed') return mine;
        // 文が同じなら、どちらかは、ファイルを開いただけ。書いた端末の番号は、かえない（つぎの返却が、そちらへ行ってしまう）。手もとのものが、ファイルを開いたほうから先に届いていたときだけ、もとの端末のものにする
        if (written(theirs) === written(mine) && mine.fileFrom !== theirs.clientId) return mine;
    }
    // 赤ペン・ひとこと・スタンプは、先生の端末のものを使う（先生が消したものが、児童の端末の古い写しでもどらないように）。先生が端末を替えたときだけは、児童の写しのほうが新しい
    const word = (theirs.teacherAt || 0) > (mine.teacherAt || 0) ? theirs : mine;
    let correction = theirs.correction;
    if (word === mine && mine.correction) {
        const a = parseCorrectionData(mine.correction, mine.content), b = parseCorrectionData(theirs.correction, theirs.content);
        correction = JSON.stringify({ baseText: a.baseText, items: withDone(a.items, b.items) });
    }
    // 児童がまだ見ていない返却があるうちは、提出のほかでは、状態を動かさない（児童の端末が submitted を送るのは、「提出する」をおしたときだけ）
    const unseen = (mine.returnedAt || 0) > (theirs.returnedAt || 0) && theirs.status !== 'submitted';
    return {
        ...mine, ...theirs, ...ownOf(theirs), correction,
        note: word.note, stamp: word.stamp,
        teacherAt: later(mine.teacherAt, theirs.teacherAt), returnedAt: later(mine.returnedAt, theirs.returnedAt),
        returnedText: mine.returnedText !== undefined ? mine.returnedText : theirs.returnedText, gotAt: mine.gotAt,
        status: unseen ? mine.status : theirs.status,
    };
};

/** 同じ作品の写しが 2 つあるとき（2 つのタブ・ファイル・書きかけの控え）、1 つにする。
 *  文は、あとで書いたほう。赤ペン・ひとこと・返却は、先生があとでさわったほう。y に新しいものが無ければ、x をそのまま返す */
export const joinCopies = (x, y) => {
    const [a, b] = written(y) > written(x) ? [y, x] : [x, y];
    return teacherTime(b) > teacherTime(a) ? { ...fromTeacher(a, b), gotAt: b.gotAt } : a;
};
/** 児童が書いたもの */
export const OWN_KEYS = ['title', 'class', 'name', 'content', 'memo'];
/** 中身が同じか（書いた時刻だけがちがうものは、同じ） */
export const sameWork = (a, b, keys = [...OWN_KEYS, 'checks', 'status', 'correction', 'note', 'stamp', 'returnedAt']) => keys.every(k => JSON.stringify(a[k]) === JSON.stringify(b[k]));

/** 先生の端末で：児童が書き出したファイル d を読みこむ。手もとのほうが新しければ、文はそのまま（前のファイルを開いて、新しい提出を消さないように） */
export const fromFile = (mine, d) => {
    if (mine && !(written(d) > written(mine) || (written(d) === written(mine) && mine.status === 'draft'))) return joinCopies(mine, d);
    // 書きかけのまま書き出していても、先生に渡したのなら、提出として受けとる（返した作品は、そのあとで書き直していれば）
    return fromStudent(mine, d.status === 'draft' || (d.status === 'rework' && written(d) > (d.returnedAt || 0)) ? { ...d, status: 'submitted' } : d);
};

/* ---- 同じ番号の、ちがう子の作品 ----
   先生が書き出しのファイルをクラスに配ると、みんなの作品が同じ番号になる。番号だけで合わせると、あとの子の作品で、前の子の作品が消える。
   先生の端末では、端末の番号を足して分ける（sourceId … 児童の端末での、もとの番号） */
const bare = (s) => String(s || '').replace(/\s/g, '');
const samePerson = (a, b) => (!!a.clientId && a.clientId === b.clientId) || (bare(a.name) && bare(b.name) ? bare(a.name) === bare(b.name) : !a.clientId || !b.clientId);
/** 児童から来た作品 d に、先生の一覧の中での番号をつける */
export const claim = (list, d) => {
    const id = d.sourceId || d.id, own = `${id}@${d.clientId || bare(d.name)}`, same = list.find(x => x.id === id);
    return list.some(x => x.id === own) || (same && !samePerson(same, d)) ? { ...d, id: own, sourceId: id } : d;
};
/** 児童へ渡すとき：番号を、児童の端末でのものにもどす */
export const forStudent = ({ sourceId, ...d }) => (sourceId ? { ...d, id: sourceId } : d);

/* ---- どの端末に届けるか ----
   書いた端末（clientId）だけに送ると、児童が提出したあとで端末をかえたとき、いま使っている端末には、赤ペンも返却も届かない。
   ただ、番号が同じでも、クラスに配ったファイルや、友だちのファイルを開いただけの、ほかの子の端末のことがある。
   その子あての言葉を、ほかの子に見せないように、つぎのぜんぶに当てはまるときだけ、その端末にも届ける。
     ・書いた端末が、しばらくつながっていない（peer.js の away）
     ・その端末の作品は、書いた端末のファイルを開いたもの（か、その逆）で、名前も同じ
     ・その端末にあるほかの作品が、みんなべつの名前、ということはない（ours）
     ・そういう端末が、1 台だけ
   届けるのは赤ペンと返却だけで、児童の端末にある文は、けっして書きかえない */
/** 名前を、同じかどうかだけが分かる数にする。児童の端末にある名前（1 台を何人かで使っていることもある）を、そのまま送らなくてすむように */
const nameNo = (d) => { let n = 0; for (const c of `${d.sourceId || d.id}\n${bare(d.name)}`) n = (Math.imul(n, 31) + c.codePointAt(0)) | 0; return n; };
/** 児童の端末 me にある作品 d が、この端末を使っている子のものかを見分ける。
 *  この端末で書いたほかの作品があるのに、同じ名前のものが無ければ、友だちの作品を開いただけとみる（名前をまだ書いていない作品も、ほかの作品に数える） */
const ours = (list, me) => {
    const here = new Set(), count = new Map();
    for (const d of list) if ((!d.clientId || d.clientId === me) && (bare(d.name) || hasWriting(d))) { here.add(d.id); count.set(bare(d.name), (count.get(bare(d.name)) || 0) + 1); }
    return (d) => { const own = here.has(d.id) ? 1 : 0; return !d.deletedAt && !!bare(d.name) && (here.size === own || (count.get(bare(d.name)) || 0) > own); };
};
/** 児童の端末 me が、先生の端末に「持っている」と知らせる作品。番号 → [名前の数, もとの端末, 先生のものを、いつのぶんまで持っているか] */
export const holding = (list, me) => Object.fromEntries(list.filter(ours(list, me)).map(d => [d.id, [nameNo(d), d.fileFrom || (d.clientId === me ? '' : d.clientId || ''), teacherTime(d)]]));
/** それを、受けとれる形にする */
export const worksOf = (raw) => new Map(Object.entries(raw && typeof raw === 'object' ? raw : {}).slice(0, 3000).filter(([, w]) => Array.isArray(w)).map(([id, w]) => [str(id, 200), { no: w[0], from: str(w[1], 200), at: Number(w[2]) || 0 }]));
/** 児童の端末 me にある作品 d は、友だちの作品のファイルを開いただけで、まだ何も書いていないものか。先生の端末へは送らない（送ると、この端末が書いた端末になって、返却が本人に届かない） */
export const justLooking = (list, d, me) => !!bare(d.name) && !!d.clientId && d.clientId !== me && !ours(list, me)(d);
/** 児童の端末 me から、先生に渡す形にする。友だちの作品を開いただけなら、もとの端末は知らせない（書きかえて出したものへの言葉が、その友だちに届かないように） */
export const forTeacher = (list, d, me) => (!d.fileFrom || ours(list, me)(d) ? d : { ...d, fileFrom: undefined });
/** 先生の端末で：作品 d の赤ペンと返却を届ける、児童の端末の番号。はじめの 1 つは、書いた端末。
 *  guests … いまつながっている端末 { key 番号, works その端末にある作品（worksOf）}　away(key) … その端末が、しばらくつながっていないか */
export const devicesOf = (d, list, guests, away) => {
    if (!d.clientId) return [];
    if (!bare(d.name) || !away(d.clientId)) return [d.clientId];
    const id = d.sourceId || d.id, no = nameNo(d), more = guests.filter(g => {
        const w = g.works && g.works.get(id);
        // その端末のぶんが、一覧にべつにあるなら（claim）、ちがう子
        return !!w && w.no === no && (w.from === d.clientId || d.fileFrom === g.key) && !list.some(x => x !== d && x.clientId === g.key && (x.sourceId || x.id) === id);
    });
    return more.length === 1 ? [d.clientId, more[0].key] : [d.clientId];
};
/** 先生の端末で：返したのに、まだ届いていない端末 → [[端末の番号, 作品], …]（返したときは、書いた端末が切れたばかりだった。返したあとで、べつの端末が、つづきを書きはじめた） */
export const owing = (list, guests, away) => list.filter(d => RETURNED_STATUSES.includes(d.status)).flatMap(d => devicesOf(d, list, guests, away).filter(key => {
    const g = guests.find(x => x.key === key), w = g && g.works && g.works.get(d.sourceId || d.id);
    return !!w && d.returnedAt > w.at;
}).map(key => [key, d]));
/** 児童の端末 me で：先生から届いた作品 theirs は、手もとの作品 mine のことか（番号が同じだけの、ほかの子の作品や、開いただけの友だちの作品なら、受けとらない） */
export const isMyWork = (list, mine, theirs, me) => !theirs.clientId || theirs.clientId === me || (!!mine && bare(mine.name) === bare(theirs.name) && ours(list, me)(mine));
/** 児童の端末 me で：先生から届いた作品 theirs を受けとる。先生が見たのが、べつの端末で書いた、ちがう文だったら、elsewhere に、そのときの状態を入れて返す。
 *  ⚠️ そのときの「完了」は、先生が見た文のこと。この端末の文は、まだ見てもらっていないので、書けるままにする（出していない続きが、出せなくなってしまう） */
export const acceptReturn = (mine, theirs, me) => {
    const d = fromTeacher(mine, theirs);
    d.elsewhere = mine && theirs.clientId && theirs.clientId !== me && theirs.content !== mine.content ? theirs.status : undefined;
    if (d.elsewhere && d.status === 'completed' && mine.status !== 'completed') d.status = 'rework';
    return d;
};
/** 児童の端末 me で：開いたファイルの作品 d を、手もとの作品 mine に合わせる。文は、あとで書いたほう。手もとの文のほうが新しくて、先生が返したファイルなら、返却だけを受けとる */
export const openCopy = (mine, d, me) => (written(d) <= written(mine) && teacherTime(d) > teacherTime(mine) ? { ...acceptReturn(mine, d, me), gotAt: d.gotAt } : joinCopies(mine, d));

/** 前に返したときの本文（くらべて見るときの、もとの文）。まだ返していなければ空 */
export const lastSeenText = (d) => (typeof d.returnedText === 'string' ? d.returnedText : parseCorrectionData(d.correction, '').baseText);

/** 赤ペンを、しまう形にする（番号は、見せるときに数え直すので持たない） */
const pack = (baseText, items) => JSON.stringify({ baseText, items: items.map(({ no, ...x }) => x) });

/** 先生が、赤ペンを足す・直す・消す。change は、いまの本文に合わせた赤ペンの一覧を受けとって、新しい一覧を返す */
export const editMarks = (draft, adjusted, change) => {
    const before = parseCorrectionData(draft.correction, '').baseText;
    const out = { ...draft, correction: pack(draft.content, change(adjusted)), teacherAt: timeAfter(draft.teacherAt) };
    // 赤ペンの土台は、いまの本文に替わる。児童が何を書きかえたかを見られるように、前に返した本文は別に残す
    if (before && before !== draft.content && out.returnedText === undefined) out.returnedText = before;
    return out;
};

/** 先生が、作品を返す（再提出・完了） */
export const giveBack = (draft, status, adjusted) => {
    const out = { ...draft, status, returnedAt: timeAfter(draft.returnedAt), teacherAt: timeAfter(draft.teacherAt), gotAt: undefined };
    // 赤ペンが無いまま返すときも、つぎに出し直されたときにくらべられるように、いまの本文を残す
    out.correction = pack(draft.content, draft.correction ? adjusted : []);
    out.returnedText = undefined;
    return out;
};

/** 控え（バックアップ）を、いまの一覧に足す。同じ作品は、文も赤ペンも、それぞれ新しいほうを残す → { list, added, renewed }
 *  tag … 児童の作品をまとめたファイルなら claim（ちがう子の作品が、同じ番号のことがある） */
export const mergeLists = (mine, theirs, tag) => {
    const map = new Map(mine.map(d => [d.id, d]));
    let added = 0, renewed = 0;
    for (const x of theirs) {
        const d = tag ? tag(Array.from(map.values()), x) : x, m = map.get(d.id), one = m ? joinCopies(m, d) : d;
        if (one === m) continue;
        map.set(d.id, one);
        if (m) renewed++; else added++;
    }
    return { list: Array.from(map.values()), added, renewed };
};
