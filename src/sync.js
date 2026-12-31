/* sync.js — 同じ作品が、先生の端末と児童の端末で食いちがったときの合わせ方。画面は持たない。
 *
 * きまりは 1 つ：書いた人のものは、書いた人の端末が正しい。
 *   本文・題名・名前・メモ・「なおした」の印 … 児童   赤ペン・ひとこと・スタンプ・返却 … 先生
 *
 * ⚠️ 前の版は、届いた作品でまるごと置きかえていた。すると
 *      ・児童が直している最中に、先生が赤ペンを 1 つ足すと、打ったばかりの文が消える
 *      ・先生が赤ペンを入れたあとで、児童の端末から古い写しが届くと、赤ペンが消える
 *    の両方が起きた。 */
import { RETURNED_STATUSES } from './store.js';
import { parseCorrectionData } from './text.js';

/** 赤ペンに、相手の端末の「なおした」の印を写す。コメントが書きかわっていたら、写さない（もう一度見てもらう） */
const withDone = (items, other) => {
    const map = new Map(other.map(x => [x.id, x]));
    return items.map(x => { const y = map.get(x.id); return y && y.comment === x.comment && y.status !== x.status ? { ...x, status: y.status } : x; });
};
const later = (a, b) => Math.max(a || 0, b || 0) || undefined;

/** 児童の端末で：先生から届いた作品 theirs を、手もとの作品 mine に合わせる */
export const fromTeacher = (mine, theirs) => {
    if (!mine) return { ...theirs, deletedAt: undefined };
    const a = parseCorrectionData(mine.correction, mine.content), b = parseCorrectionData(theirs.correction, theirs.content);
    // もう見た返却が、もう一度届いただけなら、状態は動かさない（出し直したあとに「再提出」へもどらないように）
    const fresh = RETURNED_STATUSES.includes(theirs.status) && (!theirs.returnedAt || theirs.returnedAt > (mine.returnedAt || 0));
    return {
        ...theirs, ...mine,
        correction: b.items.length || theirs.correction ? JSON.stringify({ baseText: b.baseText, items: withDone(b.items, a.items) }) : '',
        note: theirs.note, stamp: theirs.stamp, teacherAt: theirs.teacherAt, returnedText: theirs.returnedText,
        returnedAt: later(mine.returnedAt, theirs.returnedAt),
        status: fresh ? theirs.status : mine.status,
        updatedAt: theirs.updatedAt || mine.updatedAt,
        updatedTimestamp: later(mine.updatedTimestamp, theirs.updatedTimestamp),
    };
};

/** 先生の端末で：児童から届いた作品 theirs を、手もとの作品 mine に合わせる */
export const fromStudent = (mine, theirs) => {
    if (!mine) return theirs;
    let correction = theirs.correction;
    if (mine.correction) {
        const a = parseCorrectionData(mine.correction, mine.content), b = parseCorrectionData(theirs.correction, theirs.content);
        correction = JSON.stringify({ baseText: a.baseText, items: withDone(a.items, b.items) });
    }
    // 児童がまだ見ていない返却があるうちは、提出のほかでは、状態を動かさない
    const unseen = (mine.returnedAt || 0) > (theirs.returnedAt || 0) && theirs.status !== 'submitted';
    return {
        ...mine, ...theirs, correction,
        note: mine.note || theirs.note, stamp: mine.stamp || theirs.stamp,
        teacherAt: later(mine.teacherAt, theirs.teacherAt), returnedAt: later(mine.returnedAt, theirs.returnedAt),
        returnedText: mine.returnedText !== undefined ? mine.returnedText : theirs.returnedText, gotAt: mine.gotAt,
        status: unseen ? mine.status : theirs.status,
    };
};

/** 前に返したときの本文（くらべて見るときの、もとの文）。まだ返していなければ空 */
export const lastSeenText = (d) => (typeof d.returnedText === 'string' ? d.returnedText : parseCorrectionData(d.correction, '').baseText);

/** 赤ペンを、しまう形にする（番号は、見せるときに数え直すので持たない） */
const pack = (baseText, items) => JSON.stringify({ baseText, items: items.map(({ no, ...x }) => x) });

/** 先生が、赤ペンを足す・直す・消す。change は、いまの本文に合わせた赤ペンの一覧を受けとって、新しい一覧を返す */
export const editMarks = (draft, adjusted, change) => {
    const before = parseCorrectionData(draft.correction, '').baseText;
    const out = { ...draft, correction: pack(draft.content, change(adjusted)), teacherAt: Date.now() };
    // 赤ペンの土台は、いまの本文に替わる。児童が何を書きかえたかを見られるように、前に返した本文は別に残す
    if (before && before !== draft.content && out.returnedText === undefined) out.returnedText = before;
    return out;
};

/** 先生が、作品を返す（再提出・完了） */
export const giveBack = (draft, status, adjusted) => {
    const out = { ...draft, status, returnedAt: Date.now(), teacherAt: Date.now(), gotAt: undefined };
    // 赤ペンが無いまま返すときも、つぎに出し直されたときにくらべられるように、いまの本文を残す
    out.correction = pack(draft.content, draft.correction ? adjusted : []);
    out.returnedText = undefined;
    return out;
};

/** 控え（バックアップ）や、児童のファイルを、いまの一覧に足す。同じ作品は、新しいほうを残す → { list, added, renewed } */
export const mergeLists = (mine, theirs) => {
    const map = new Map(mine.map(d => [d.id, d]));
    let added = 0, renewed = 0;
    for (const d of theirs) {
        const m = map.get(d.id);
        if (!m) { map.set(d.id, d); added++; }
        else if (Math.max(d.updatedTimestamp || 0, d.teacherAt || 0) > Math.max(m.updatedTimestamp || 0, m.teacherAt || 0)) { map.set(d.id, d); renewed++; }
    }
    return { list: Array.from(map.values()), added, renewed };
};
