/* text.js — 原稿用紙の組み方と、赤ペンの位置合わせ。画面は持たない（tests/ から確かめられる）。
 *
 * 位置は、どれも本文の文字列の位置（UTF-16）で持つ。赤ペンの start・end も同じ。
 * 先頭の export は、検査から読むためのもの。組み立てるとき（tools/build.mjs）に外す。 */

/* ---- 赤ペンの位置 ---- */
export const parseCorrectionData = (raw, fallbackText) => {
    let parsed = raw;
    while (typeof parsed === 'string') { try { parsed = JSON.parse(parsed); } catch(e) { break; } }
    if (!parsed) return { baseText: fallbackText || '', items: [] };
    if (Array.isArray(parsed)) return { baseText: fallbackText || '', items: parsed };
    if (parsed.items && Array.isArray(parsed.items)) return { baseText: parsed.baseText || fallbackText || '', items: parsed.items };
    return { baseText: fallbackText || '', items: [] };
};

export const mapIndex = (index, diffs) => {
    if (typeof index !== 'number') return 0;
    let oldIndex = 0; let newIndex = 0;
    for (let i = 0; i < diffs.length; i++) {
        const [type, text] = diffs[i]; const len = text.length;
        if (type === 0) { if (oldIndex + len > index) return newIndex + (index - oldIndex); oldIndex += len; newIndex += len; } 
        else if (type === -1) { if (oldIndex + len > index) return newIndex; oldIndex += len; } 
        else if (type === 1) { newIndex += len; }
    }
    return newIndex;
};

export const getAdjustedCorrections = (baseText, currentContent, items) => {
    const safeItems = Array.isArray(items) ? items : [];
    if (!baseText || safeItems.length === 0 || baseText === (currentContent || '')) return safeItems;
    if (typeof window === 'undefined' || typeof window.diff_match_patch !== 'function') return safeItems;
    try {
        const dmp = new window.diff_match_patch();
        const diffs = dmp.diff_main(baseText, currentContent || '');
        dmp.diff_cleanupSemantic(diffs);
        return safeItems.map(item => {
            if (typeof item.start !== 'number' || typeof item.end !== 'number') return item;
            const newStart = mapIndex(item.start, diffs);
            const newEnd = mapIndex(item.end, diffs);
            if (Number.isNaN(newStart) || Number.isNaN(newEnd)) return item; 
            return { ...item, start: newStart, end: Math.max(newStart, newEnd) };
        });
    } catch (error) { return safeItems; }
};

/** 作品の赤ペンを、いまの本文の位置に合わせて、書いてある順に番号をつけて返す */
export const marksOf = (draft) => {
    const pc = parseCorrectionData(draft?.correction, draft?.content);
    return getAdjustedCorrections(pc.baseText, draft?.content || '', pc.items)
        .map((x, i) => ({ x, i }))
        .sort((a, b) => (a.x.start || 0) - (b.x.start || 0) || a.i - b.i)
        .map(({ x }, i) => ({ ...x, kind: kindOf(x), no: i + 1 }));
};

/** AI がつけた赤ペンの印（【AI】）を取った、見せるためのコメント */
export const cleanComment = (c) => String(c || '').replace('【AI】', '');

/** 赤ペンの種類。good＝よいところ、ask＝問いかけ、fix＝直すところ。種類の無い前の版の赤ペンは fix */
export const kindOf = (x) => (x && (x.kind === 'good' || x.kind === 'ask') ? x.kind : 'fix');

/* 升目 idx に出す赤ペン。重なるところは、いちばんせまいものを出す（文ぜんたいへのコメントの中の、1 字の直しもかくれない）。すんだものは、児童には出さない */
export const correctionAt = (list, idx, isTeacher) => list.reduce((m, c) => idx >= c.start && idx < c.end && (isTeacher || c.status !== 'resolved') && (!m || c.end - c.start < m.end - m.start) ? c : m, null);

/* ---- 原稿用紙の組み方 ---- */
const SEGMENTER = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter('ja', { granularity: 'grapheme' }) : null;
/** 1 マスに入る 1 文字ずつに分ける。絵文字や、2 つの番号でできた漢字（𠮟 など）の途中では切らない */
export const splitChars = (s) => {
    // ほとんどの作文は、ここを通る（1 文字＝1 つ）
    if (!/[\ud800-\udfff\u200d\ufe00-\ufe0f\u0300-\u036f\u3099\u309a]/.test(s)) return s.split('');
    return SEGMENTER ? Array.from(SEGMENTER.segment(s), (x) => x.segment) : Array.from(s);
};

// 行のはじめに置かない字
const NO_START = new Set(['、','。','」','』','）','っ','ゃ','ゅ','ょ','ッ','ャ','ュ','ョ','ー',',','.',']','}','>','ぁ','ぃ','ぅ','ぇ','ぉ','ァ','ィ','ゥ','ェ','ォ','ヮ','ヵ','ヶ','・','？','！','‼','⁇','々']);
// 教科書の決まりで、行のはじめに置かない字。小さい「っ・ゃ」や「ー」は、行のはじめに来てもよい
const NO_START_SCHOOL = new Set(['、','。','，','．',',','.','」','』','）',')','】','〕','］','}','〉','》','？','！','?','!','‼','⁇','⁉']);
// 行のおわりに置かない字
const NO_END = new Set(['「', '『', '（', '(', '[', '{', '<', '【', '〔', '［']);
// 1 マスにいっしょに入れる組
const PAIRS = new Set(['。」', '。』', '。）', '、」', '、』', '、）', '！』', '！」', '？』', '？」']);

export const linesPerPageOf = (charsPerLine) => (charsPerLine === 20 ? 20 : 16);

/** 作文を、原稿用紙の升目に置いていく。
 *  → { lines: [[{ c, idx, tail? }, …]], head: 本文が始まる行, paras: [{ at: 段落の頭の位置, line }], used: 字のある最後の行まで }
 *  idx は本文の中の位置（題名・名前と、空いたマスは null）。tail は、同じマスに小さく入れる「。」など */
export const parseGenkoPaper = (title, className, name, content, settings) => {
    const chars = settings.charsPerLine;
    const mode = settings.kinsokuMode;
    const lines = [];
    const createEmptyLine = () => Array(chars).fill({ c: '', idx: null });

    const titleParas = (title || '').split('\n');
    titleParas.forEach(p => {
        if (!p && lines.length === 0) return;
        let line = createEmptyLine();
        let cursor = 2;
        splitChars(p).forEach(char => {
            if (cursor >= chars) { lines.push(line); line = createEmptyLine(); cursor = 0; }
            line[cursor++] = { c: char, idx: null };
        });
        lines.push(line);
    });
    if (lines.length === 0 && !title) lines.push(createEmptyLine());
    
    const footerText = splitChars(`${className || ''} ${name || ''}`.trim());
    if (footerText.length) {
        let line = createEmptyLine();
        let start = Math.max(0, chars - footerText.length - 1);
        footerText.forEach((char, i) => {
            if (start + i < chars) line[start + i] = { c: char, idx: null };
        });
        lines.push(line);
    }

    const head = lines.length;
    const paras = [];
    let used = head;
    let charGlobalIndex = 0;

    (content || '').split('\n').forEach(p => {
        paras.push({ at: charGlobalIndex, line: lines.length });
        if (p === '') { lines.push(createEmptyLine()); charGlobalIndex++; return; }
        const pChars = splitChars(p);
        let line = [];
        let i = 0;
        let at = charGlobalIndex;
        // i 番目の字（「。」と「」」のように、1 マスに入る組は 2 つで 1 つ）
        const next = () => {
            const pair = i < pChars.length - 1 ? pChars[i] + pChars[i + 1] : '';
            return PAIRS.has(pair) ? { char: pair, step: 2 } : { char: pChars[i], step: 1 };
        };
        const take = ({ char, step }, to) => { to.push({ c: char, idx: at }); at += char.length; i += step; };

        while (i < pChars.length) {
            const cur = next();
            if (line.length === chars - 1 && NO_END.has(cur.char.charAt(0))) { line.push({ c: '', idx: null }); lines.push(line); line = []; }
            take(cur, line);

            if (line.length >= chars) {
                if (mode === 'oidashi') {
                    if (i < pChars.length && NO_START.has(next().char.charAt(0))) {
                        const kicked = line.pop();
                        line.push({ c: '', idx: null });      // 次の行へ送ったあとのマスは、空ける
                        lines.push(line);
                        line = [kicked];
                        continue;
                    }
                } else if (mode === 'school') {
                    // 教科書の決まり：行のはじめに「、」「。」「」」が来るときは、前の行の、いちばん下のマスに、いっしょに書く
                    const extra = [];
                    while (i < pChars.length && extra.length < 2 && NO_START_SCHOOL.has(next().char.charAt(0))) take(next(), extra);
                    if (extra.length) line[chars - 1] = { ...line[chars - 1], tail: extra.map(x => x.c).join('') };
                } else {
                    while (i < pChars.length && NO_START.has(next().char.charAt(0))) take(next(), line);
                }
                lines.push(line); line = [];
            }
        }
        if (line.length > 0) {
            while (line.length < chars) line.push({ c: '', idx: null });
            lines.push(line);
        }
        if (/\S/.test(p)) used = lines.length;
        charGlobalIndex += p.length + 1;
    });

    if (lines.length === 0) lines.push(createEmptyLine());
    return { lines, head, paras, used };
};

/** 本文の at の字は、どのマスか → { line, row }。at に字が無い（改行や、おわり）ときは、つぎに書くマス */
export const cellOf = ({ lines, head, paras }, at, chars) => {
    let k = 0;
    while (k + 1 < paras.length && paras[k + 1].at <= at) k++;
    if (!paras[k]) return { line: head, row: 0 };
    let last = null;
    for (let l = paras[k].line; l < (paras[k + 1] ? paras[k + 1].line : lines.length); l++)
        for (let r = 0; r < lines[l].length; r++) {
            const idx = lines[l][r].idx;
            if (idx === null) continue;
            if (idx >= at) return { line: l, row: Math.min(r, chars - 1) };
            last = { line: l, row: r };
        }
    if (!last) return { line: paras[k].line, row: 0 };
    return last.row + 1 < chars ? { line: last.line, row: last.row + 1 } : { line: last.line + 1, row: 0 };
};

/** マス（line 行目・row 番目）をおしたとき、本文のどこを書くか。字の無いマスなら、その行の文の終わり */
export const placeOf = ({ lines, paras }, line, row, length) => {
    const cells = lines[line];
    if (!cells) return length;
    if (cells[row] && cells[row].idx !== null) return cells[row].idx;
    for (let r = Math.min(row, cells.length) - 1; r >= 0; r--) if (cells[r].idx !== null) return cells[r].idx + cells[r].c.length + (cells[r].tail || '').length;
    const p = paras.find(x => x.line === line);     // 何も書いていない行（改行だけの行）
    return p ? p.at : length;
};

/** 半角の英字・数字は、たて書きのマスの中で横にねてしまう。見せるときだけ、全角の形にする */
export const upright = (c) => (/[!-~]/.test(c) ? c.replace(/[!-~]/g, (x) => String.fromCharCode(x.charCodeAt(0) + 0xfee0)) : c);

/** 本文の字数（改行と、空いたマスは数えない） */
export const countChars = (content) => splitChars((content || '').replace(/[\s　]/g, '')).length;

/** 原稿用紙の何まいと何行ぶんか → { sheets, rows } */
export const sheetsOf = (used, perPage) => ({ sheets: Math.floor(used / perPage), rows: used % perPage });

/** 読み上げや、見なおしのための、文の切れ目 → [{ start, end }]。空白だけのところは入れない */
export const sentencesOf = (content) => {
    const out = [];
    const re = /[^。！？!?\n]*(?:[。！？!?]+[」』）]*|\n|$)/g;
    let m;
    while ((m = re.exec(content || '')) && (m[0] || m.index < content.length)) {
        if (!m[0]) { re.lastIndex++; continue; }
        const lead = m[0].match(/^[\s　]*/)[0].length, body = m[0].replace(/[\s　]+$/, '');
        if (body.length > lead) out.push({ start: m.index + lead, end: m.index + body.length });
    }
    return out;
};
