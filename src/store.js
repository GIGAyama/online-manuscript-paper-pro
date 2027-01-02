/* store.js — 端末にしまうもの（作品・設定・先生の合言葉）の名前と形。画面は持たない。
 *
 * 先頭の export は、検査（tests/）から読むためのもの。組み立てるとき（tools/build.mjs）に外す。 */
export const TEACHER_DB_KEY = 'genko_pro_teacher_db_v3';
export const STUDENT_DB_KEY = 'genko_pro_student_db_v3';
export const CLIENT_ID_KEY = 'genko_pro_client_id_v3';
export const SETTINGS_KEY = 'genko_pro_settings_v4';
export const AUTOSAVE_KEY = 'genko_pro_autosave_v4';
export const READ_RECEIPTS_KEY = 'genko_pro_read_receipts_v4';

export const HISTORY_KEY = 'genko_pro_history_v1';     // 前の文（まちがって消したときに、もどすための控え）
export const PHRASES_KEY = 'genko_pro_phrases_v1';     // 先生が足した、いつもの言葉
export const CLASS_KEY = 'genko_pro_class_v1';         // 先生がクラスに配る、お題・めあて・用紙

// ここから下は sessionStorage。このタブを閉じると消える（開き直しただけなら残る）
export const ROOM_KEY = 'genko_pro_room';              // 先生が開いている部屋の、あいことば
export const JOIN_KEY = 'genko_pro_join';              // 児童がつないでいる部屋の、あいことば
export const MODE_KEY = 'genko_pro_mode';              // 先生用の画面を開いていたか

/* 行のはじめに「、」「。」が来るときの置き方。
     school     … 前の行のいちばん下のマスに、いっしょに書く（国語の教科書の決まり）
     oidashi    … 前の行の終わりの字といっしょに、次の行へ送る（前の版の、はじめの設定）
     burasagari … マスの外に小さく出す */
export const KINSOKU = ['school', 'oidashi', 'burasagari'];
export const TEXT_SIZES = ['m', 'l', 'xl'];
export const DEFAULT_SETTINGS = { charsPerLine: 20, kinsokuMode: 'school', goal: 0, textSize: 'm', voiceRate: 1 };
export const DRAFT_STATUSES = ['draft', 'submitted', 'rework', 'completed', 'returned'];
export const RETURNED_STATUSES = ['rework', 'completed', 'returned'];
export const STAMPS = ['hanamaru', 'sakura', 'star', 'seen'];

/* ------------------------------------------------------------------
   先生用の合言葉の持ち方

   ⚠️ もとは localStorage にそのままの文字で入れていた。合言葉を読めるという
      ことは先生モードに入れるということなので、いまは SHA-256 のハッシュだけを
      置く。元の文字には戻せないので、読まれても入られない。

   Gemini の APIキーは、もう使わない。AI添削はこの端末の中だけで動く
   （下の「AI添削」のところ）。前の版が残したキーと平文の合言葉は、
   起動時に片づける（migrateLegacySecrets）。
   ------------------------------------------------------------------ */
export const LEGACY_API_KEY = 'gemini_api_key';       // 前の版の置き場所（localStorage と sessionStorage）
export const LEGACY_PASS_KEY = 'teacher_password';    // 前の版の平文
export const TEACHER_PASS_HASH_KEY = 'teacher_password_hash';

// crypto.subtle はセキュアコンテキスト（https / localhost）でしか使えない。
// 使えない環境では合言葉を安全にしまえないので、黙って平文に戻さず、はっきり断る。
export const sha256Hex = async (text) => {
    const c = window.crypto;
    if (!c || !c.subtle) {
        throw new Error('この環境ではパスワードを安全に保存できません。https で開いてください。');
    }
    const buf = await c.subtle.digest('SHA-256', new TextEncoder().encode(String(text)));
    return Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');
};

export const hasTeacherPassword = () => !!localStorage.getItem(TEACHER_PASS_HASH_KEY);


/** 前の版が localStorage に残した平文を、起動時に片づける。 */
export const migrateLegacySecrets = async () => {
    // APIキー：もう使わないので、残っていたら消す。
    try { localStorage.removeItem(LEGACY_API_KEY); sessionStorage.removeItem(LEGACY_API_KEY); } catch (e) { /* 保存領域が使えない環境 */ }

    // 合言葉：ハッシュに移してから平文を消す。先生は今までの合言葉のまま入れる。
    try {
        const legacyPass = localStorage.getItem(LEGACY_PASS_KEY);
        if (legacyPass) {
            if (!hasTeacherPassword()) {
                localStorage.setItem(TEACHER_PASS_HASH_KEY, await sha256Hex(legacyPass));
            }
            localStorage.removeItem(LEGACY_PASS_KEY);
        }
    } catch (e) {
        // ハッシュに出来なかったときでも、平文を残しておく理由はない
        try { localStorage.removeItem(LEGACY_PASS_KEY); } catch (e2) {}
    }
};

// crypto.randomUUID はセキュアコンテキスト限定。校内のhttp配信やfile://でも
// 起動時に落ちないようフォールバックを用意する。
export const uuid = () => {
    const c = window.crypto || window.msCrypto;
    if (c && typeof c.randomUUID === 'function') return c.randomUUID();
    const bytes = new Uint8Array(16);
    if (c && typeof c.getRandomValues === 'function') c.getRandomValues(bytes);
    else for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
};

export const safeParse = (raw, fallback) => {
    if (raw === null || raw === undefined) return fallback;
    try {
        const parsed = JSON.parse(raw);
        return parsed === null || parsed === undefined ? fallback : parsed;
    } catch (e) { return fallback; }
};

/** 文字だけを通す。n … 長さの上限 */
export const str = (v, n) => (typeof v === 'string' ? (n ? v.slice(0, n) : v) : '');
export const TEXT_MAX = 60000, LINES_MAX = 2000;        // 作文の、字の数と行の数の上限。原稿用紙は 1 字打つたびに組み直すので、これより長いと、画面が止まって見える
/** 長すぎる文を、入るところまでにする。改行だけが何万も来ても、止まらないように */
export const capText = (v) => { const s = str(v, TEXT_MAX); let n = 0; return s.split('\n', LINES_MAX + 2).length <= LINES_MAX + 1 ? s : s.replace(/\n/g, () => (++n > LINES_MAX ? '' : '\n')); };

// localStorage・読み込みファイル・P2P受信データは壊れている可能性があるため、
// 常に同じ形へ整えてから使う（undefinedのままだと入力欄が非制御化して値が消える）。
// ほかの端末やファイルから来たものは、さらに admitDraft（下）を通す。
//
// 作品（draft）の中身：
//   だれが書くか  … 児童：title・class・name・content・memo（組み立て）・checks（見なおしの印）・deletedAt（ごみ箱）
//                  （paper は、児童が書いた用紙。先生の画面でも、同じ行・同じマスに見えるように）
//                  先生：correction（赤ペン）・note（ひとこと）・stamp・returnedAt・returnedText・teacherAt・gotAt
//   status        … draft 下書き → submitted 提出ずみ → rework 再提出 / completed 完了（returned は、前の版の名残り）
//   correction    … { baseText, items: [{ id, start, end, comment, originalText, status: active | resolved, kind? }] } の JSON。
//                  位置は baseText の中の位置。いまの本文に合わせるのは text.js の marksOf
//   returnedText  … 前に返したときの本文。baseText と同じなら持たない（同じ文を 2 つしまわない）
//   teacherAt     … 先生が最後にさわった時刻。児童の端末が、新しい赤ペンを持っているかを、これで比べる
//   updatedTimestamp … 児童が文を書いた時刻（前の版では、先生が赤ペンを入れた時刻のこともある）
//   elsewhere     … 先生が見た文は、べつの端末で書いたもので、この端末の文とちがう。そのときに先生がつけた status（児童の端末だけが持つ）
//   clientId      … 書いた端末の番号      sourceId … 先生の一覧で番号をつけ直した作品の、もとの番号（sync.js の claim）
//   fileFrom      … この作品を、ファイルで受けとった。そのファイルを書いた端末の番号（返却をどの端末に届けるかを決めるとき、だれの作品の写しかを見分ける。sync.js の devicesOf）
const TIMES = ['deletedAt', 'returnedAt', 'teacherAt', 'gotAt', 'updatedTimestamp'], isTime = (v) => typeof v === 'number' && v >= 0 && v <= 8.64e15;      // 日づけにできる数
export const normalizeDraft = (raw) => {
    const d = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
    const memo = (d.memo && typeof d.memo === 'object') ? { a: str(d.memo.a), b: str(d.memo.b), c: str(d.memo.c) } : undefined;
    const out = {
        ...d,
        id: (typeof d.id === 'string' && d.id) ? d.id : uuid(),
        title: str(d.title),
        class: str(d.class),
        name: str(d.name),
        content: str(d.content),
        status: DRAFT_STATUSES.includes(d.status) ? d.status : 'draft',
        correction: typeof d.correction === 'string' ? d.correction : d.correction && typeof d.correction === 'object' ? JSON.stringify(d.correction) : '',
        note: str(d.note),
        stamp: STAMPS.includes(d.stamp) ? d.stamp : '',
        checks: Array.isArray(d.checks) ? d.checks.filter(x => typeof x === 'string') : [],
    };
    if (memo && (memo.a || memo.b || memo.c)) out.memo = memo; else delete out.memo;
    if (d.paper && typeof d.paper === 'object') out.paper = paperOf(d.paper); else delete out.paper;
    for (const k of TIMES) if (!isTime(out[k])) delete out[k];
    for (const k of ['returnedText', 'clientId', 'fileFrom', 'sourceId', 'elsewhere']) if (typeof out[k] !== 'string') delete out[k];
    return out;
};

/** ほかの端末や、ファイルから来た作品。この端末にあるもの（normalizeDraft）とちがって、決めた項目だけを通し、長さもおさえる。
 *  知らない項目に大きなものをつけたり、改行を何万も入れたりして、この端末をいっぱいにしたり、止めたりできないように */
const COMES = ['id', 'title', 'class', 'name', 'content', 'status', 'correction', 'note', 'stamp', 'checks', 'memo', 'paper', 'returnedText', 'clientId', 'fileFrom', 'sourceId', 'updatedAt', 'sample', ...TIMES];
/** 先生が書く、ひとこと・コメントの長さ。書くところの上限と、受けとるときの上限を、同じにする（ちがうと、あとで黙って切れる） */
export const WORDS_MAX = 2000;
export const admitDraft = (raw) => {
    const d = normalizeDraft(raw && typeof raw === 'object' ? Object.fromEntries(COMES.filter(k => k in raw).map(k => [k, raw[k]])) : null), cut = (k, n) => { if (d[k] !== undefined) d[k] = str(d[k], n); };
    for (const [k, n] of [['id', 200], ['title', 200], ['class', 60], ['name', 60], ['note', WORDS_MAX], ['clientId', 200], ['fileFrom', 200], ['sourceId', 200], ['updatedAt', 40]]) cut(k, n);
    for (const k of ['content', 'returnedText']) if (d[k] !== undefined) d[k] = capText(d[k]);
    if (d.correction.length > TEXT_MAX * 5) d.correction = '';         // 赤ペンは、もとの文と、コメント。これより長いものは、赤ペンではない
    if (d.memo) d.memo = { a: d.memo.a.slice(0, 2000), b: d.memo.b.slice(0, 2000), c: d.memo.c.slice(0, 2000) };
    d.checks = d.checks.slice(0, 40).map(x => x.slice(0, 40));
    if (d.sample !== true) delete d.sample;
    return d;
};

export const createEmptyDraft = () => normalizeDraft({ id: uuid() });

/** 何か書いてある作品か（空の新しい紙は、一覧に残さない） */
export const hasWriting = (d) => !!(d && (d.content.trim() || d.title.trim() || d.memo));

export const normalizeSettings = (raw) => {
    const s = (raw && typeof raw === 'object') ? raw : {};
    const goal = Math.round(Number(s.goal));
    return {
        charsPerLine: s.charsPerLine === 15 ? 15 : 20,
        kinsokuMode: KINSOKU.includes(s.kinsokuMode) ? s.kinsokuMode : DEFAULT_SETTINGS.kinsokuMode,
        goal: goal > 0 && goal <= 20000 ? goal : 0,
        textSize: TEXT_SIZES.includes(s.textSize) ? s.textSize : 'm',
        voiceRate: [0.7, 1].includes(s.voiceRate) ? s.voiceRate : 1,
    };
};

/** 用紙の形だけを取り出す */
export const paperOf = (s) => { const n = normalizeSettings(s); return { charsPerLine: n.charsPerLine, kinsokuMode: n.kinsokuMode }; };

/** 前の文の控え（消してしまったときに、もどすためのもの）に 1 つ足す。新しいものが前。
 *  1 つの作品で 10 まで、ぜんぶで 60 まで・12 万字まで。古いものから捨てる */
export const addHistory = (list, item) => {
    const all = (Array.isArray(list) ? list : []).filter(x => x && typeof x.text === 'string' && !(x.id === item.id && x.text === item.text));
    const out = [], per = {};
    let sum = 0;
    for (const x of item.text.trim() ? [item, ...all] : all) {
        per[x.id] = (per[x.id] || 0) + 1; sum += x.text.length;
        if (per[x.id] <= 10 && out.length < 60 && sum <= 120000) out.push(x);
    }
    return out;
};

/** 先生がクラスに配るもの。paper が無いときは、用紙は児童が選んだままにする */
export const normalizeClassInfo = (raw) => {
    const s = (raw && typeof raw === 'object') ? raw : {};
    const goal = normalizeSettings(s).goal;
    return { theme: typeof s.theme === 'string' ? s.theme.slice(0, 200) : '', goal, paper: s.paper && typeof s.paper === 'object' ? paperOf(s.paper) : null };
};

/* ---- 端末への出し入れ。保存領域がいっぱいのときや、プライベートウィンドウでは、しまえないことがある ---- */
export const save = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch (e) { return false; } };
export const load = (key, fallback) => { try { return safeParse(localStorage.getItem(key), fallback); } catch (e) { return fallback; } };
/** このタブだけで覚えておくもの（value が null なら忘れる） */
export const tabSet = (key, value) => { try { if (value === null) sessionStorage.removeItem(key); else sessionStorage.setItem(key, value); } catch (e) { /* 使えない環境では、開き直すと忘れるだけ */ } };
export const tabGet = (key) => { try { return sessionStorage.getItem(key); } catch (e) { return null; } };

/** いまの時刻。ただし、前につけた時刻 last より、かならず後にする（端末の時計が進んでいて、あとで直ったり、時計の進んだ端末からうつしてきたりしても、あとのものが新しくなるように） */
export const timeAfter = (last) => Math.min(8.64e15, Math.max(Date.now(), (last || 0) + 1));
export const stampTime = (d) => ({ updatedAt: new Date().toLocaleString('ja-JP'), updatedTimestamp: timeAfter(d.updatedTimestamp) });
