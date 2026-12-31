/* 文を、モデルが読める「語の番号」に切る。
 *   Unigram … まちがいを見つける係（ModernBERT-Ja）の切り方
 *   Bpe     … 書く係（Gemma 3）の切り方
 *   phrases … 文節の区切り（BudouX。Google, Apache License 2.0）
 *   plain   … 英字の言葉・単位・半角の数字・友だちの名前の読みかえ
 * 位置はすべて JavaScript の文字列の位置（UTF-16）で返す。 */
const enc = new TextEncoder(),
  dec = new TextDecoder();

export class Unigram {
  constructor({ pieces, scores, byte0, bos, eos }) {
    this.id = new Map(pieces.map((p, i) => [p, i]));
    this.sc = scores;
    this.byte0 = byte0;
    this.bos = bos;
    this.eos = eos;
    this.max = Math.max(...pieces.map((p) => p.length));
    this.unk = Math.min(...scores) - 10;
  }
  /** 文 → { ids, off }。off[i] は i 番目の語の [開始, 終わり] */
  encode(s) {
    const n = s.length,
      best = new Float64Array(n + 1).fill(-Infinity),
      from = new Int32Array(n + 1),
      tok = new Int32Array(n + 1);
    best[0] = 0;
    for (let i = 0; i < n;) {
      const w = s.codePointAt(i) > 0xffff ? 2 : 1;
      let one = false;
      for (let l = 1; l <= this.max && i + l <= n; l++) {
        const t = this.id.get(s.slice(i, i + l));
        if (t === undefined || t < this.byte0 + 256) continue;
        const v = best[i] + this.sc[t];
        if (v > best[i + l]) {
          best[i + l] = v;
          from[i + l] = i;
          tok[i + l] = t;
        }
        if (l === w) one = true;
      }
      if (!one) {
        const v = best[i] + this.unk;
        if (v > best[i + w]) {
          best[i + w] = v;
          from[i + w] = i;
          tok[i + w] = -1;
        }
      }
      i += w;
    }
    const seg = [];
    for (let e = n; e > 0; e = from[e]) seg.push([from[e], e, tok[e]]);
    seg.reverse();
    const ids = [this.bos],
      off = [[0, 0]];
    for (let k = 0; k < seg.length; k++) {
      let [a, b, t] = seg[k];
      if (t >= 0) {
        ids.push(t);
        off.push([a, b]);
        continue;
      }
      while (k + 1 < seg.length && seg[k + 1][2] < 0) b = seg[++k][1]; // 知らない字が続いたら、まとめてバイトに分ける
      for (const x of enc.encode(s.slice(a, b))) {
        ids.push(this.byte0 + x);
        off.push([a, b]);
      }
    }
    ids.push(this.eos);
    off.push([0, 0]);
    return { ids, off };
  }
}

export class Bpe {
  /** pieces は点数の高い順（先にくっつける順）に並んでいる。first より前は印やバイト */
  constructor({ pieces, byte0, first }) {
    this.p = pieces;
    this.byte0 = byte0;
    this.first = first;
    this.id = new Map();
    for (let i = first; i < pieces.length; i++) this.id.set(pieces[i], i);
  }
  encode(s) {
    const c = Array.from(s.replace(/ /g, '▁'));
    for (;;) {
      let b = Infinity,
        k = -1;
      for (let i = 0; i + 1 < c.length; i++) {
        const t = this.id.get(c[i] + c[i + 1]);
        if (t < b) {
          b = t;
          k = i;
        }
      }
      if (k < 0) break;
      c.splice(k, 2, this.p[b]);
    }
    const o = [];
    for (const x of c) {
      const t = this.id.get(x);
      if (t !== undefined) o.push(t);
      else for (const y of enc.encode(x)) o.push(this.byte0 + y);
    }
    return o;
  }
  decode(ids) {
    let o = '',
      by = [];
    const flush = () => {
      if (by.length) {
        o += dec.decode(new Uint8Array(by));
        by = [];
      }
    };
    for (const t of ids) {
      if (t >= this.first) {
        flush();
        o += this.p[t];
      } else if (t >= this.byte0 && t < this.byte0 + 256) by.push(t - this.byte0);
    }
    flush();
    return o.replace(/▁/g, ' ');
  }
}

/** 文節の区切り。BudouX の判定（前後 3 字の手がかりに点をつけて足す）を、日本語だけに絞って書いたもの */
export class Phrases {
  constructor(m) {
    this.m = m;
    this.base = Object.values(m).reduce((s, g) => s + Object.values(g).reduce((a, b) => a + b, 0), 0);
  }
  /** 区切りの位置（0 と文の長さを含む） */
  bounds(s) {
    const c = [],
      at = [];
    for (let i = 0; i < s.length;) {
      const x = String.fromCodePoint(s.codePointAt(i));
      c.push(x);
      at.push(i);
      i += x.length;
    }
    const n = c.length,
      m = this.m,
      g = (k, a, b) => (a < 0 || b > n ? 0 : m[k]?.[c.slice(a, b).join('')] || 0),
      out = [0];
    for (let i = 1; i < n; i++) {
      const v =
        g('UW1', i - 3, i - 2) +
        g('UW2', i - 2, i - 1) +
        g('UW3', i - 1, i) +
        g('UW4', i, i + 1) +
        g('UW5', i + 1, i + 2) +
        g('UW6', i + 2, i + 3) +
        g('BW1', i - 2, i) +
        g('BW2', i - 1, i + 1) +
        g('BW3', i, i + 2) +
        g('TW1', i - 3, i) +
        g('TW2', i - 2, i + 1) +
        g('TW3', i - 1, i + 2) +
        g('TW4', i, i + 3);
      if (2 * v > this.base) out.push(at[i]);
    }
    out.push(s.length);
    return out;
  }
  /** bounds から、「かた｜つむりを」「あさが｜おの」のように、ひらがなの言葉の途中で切れているところを除いたもの。
   *  直し方を決めるときは使わない（学習に使った区切りと、ちがってしまう）。人に見せる場所や、言葉を取り出すときに使う */
  words(s) {
    const B = this.bounds(s);
    return B.filter((b, i) => !i || i === B.length - 1 || !broken(s.slice(B[i - 1], b), s.slice(b, B[i + 1])));
  }
}
const KANA = /^[ぁ-んー]+$/;
function broken(p, c) {
  if (/^とて$/.test(p) && c[0] === 'も') return true;
  if (!KANA.test(p) || !/^[ぁ-んー]/.test(c)) return false;
  if (/^[んっゃゅょぁぃぅぇぉー]|^れ(?![んいっきつ])/.test(c)) return true; // 言葉のはじめに来ない字
  if (/^[ぁ-ん][をにがはともへので]、?$/.test(c)) return p.length < 6; // 1 字だけの「言葉」
  return p.length === 1 || (p.length < 4 && !/[をにがはとでもへのやて]$/.test(p));
}

/* 英字の言葉（YouTube、iPad、「I like dogs.」）と、単位（3cm、25m）。AI の語彙は作文に出てくる字と言葉だけに絞ってあるので、知らない。
 * 「行きmした」のような、ローマ字の打ちのこし（小さい字で 2 字まで）は、読みかえずに見せて、直させる */
const UNIT = {
    mm: 'ミリ',
    cm: 'センチ',
    km: 'キロ',
    m: 'メートル',
    mg: 'ミリグラム',
    kg: 'キロ',
    g: 'グラム',
    t: 'トン',
    ml: 'ミリリットル',
    dl: 'デシリットル',
    kl: 'キロリットル',
    l: 'リットル',
    '℃': '度',
    '%': 'パーセント',
  },
  WORD = ['テレビ', 'パソコン', 'カード', 'アニメ', 'ゲーム'],
  RACE = /[0-9０-９一二三四五六七八九十百]+(?:[mｍ]|メートル|分間|時間)走/g, // 50m走、5分間走
  LATIN =
    /([0-9０-９一二三四五六七八九十百千])((?:[mckｍｃｋ]?[mｍ]|[mkｍｋ]?[gｇ]|[mdkｍｄｋ]?[lLｌＬ]|t)(?![A-Za-zＡ-Ｚａ-ｚ])|[℃%％])|(?:[A-ZＡ-Ｚ][A-Za-zＡ-Ｚａ-ｚ0-9０-９ .,!?'’&+-]|[a-zａ-ｚ]{1,2}[A-ZＡ-Ｚ]|[a-zａ-ｚ]{3})[A-Za-zＡ-Ｚａ-ｚ0-9０-９ .,!?'’&+-]*/g,
  half = (s) => s.replace(/[！-～]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
/* 友だちの名前（はるきくん、みうちゃん）。知らない名前は「はるくん」に直そうとするので、よく知っている名前に読みかえる。
 * 名前のはじめがはっきりしているところ（文のはじめと、読点やかっこのすぐあと）だけ。ほかは tools/gemma/data-src/known.txt で守る */
const NAME = /(^|[\s、。「」『』（）])([ぁ-ん]{2,5}?)(?=(くん|君|ちゃん|さん)(.{0,2}))/g,
  BOY = ['けん', 'まさお', 'ゆうき'],
  GIRL = ['ゆみ', 'リサ', 'ゆき'];
/** 「くん」など（title）の前にある name を、名前とみてよいか。next は、title のあとの 2 字 */
function isName(name, title, next) {
  if (/^(あか|みん?な)$|[がをはへ]$/.test(name)) return false; // あかちゃん、みんなさん、「すずめがさんわ」
  if (title === 'くん' || title === '君') return !/^[でだ]/.test(next); // 「かたをくんで」
  if (/^(お.*|ね[いえ]|に[いえ]|と[うお]|かあ|じい|ばあ)$/.test(name)) return false; // おとおさん、ねいちゃん（家族のよび方は、直させる）
  if (title === 'ちゃん') return !(next[0] === 'と' && /[にのもでおわえ]$/.test(name)); // 「いつもちゃんと」「へやおちゃんと」
  return !/たく$/.test(name) && /^([とがはもをのへおわえ、。]|に[、。]|から|たち|だけ|より|$)/.test(next); // たくさん、「つぎわさんすう」
}
/** 英字の言葉と単位と名前を、AI の知っている言葉に読みかえる。半角の数字は、AI がよく知っている全角にする
 *  → { text: 読みかえた文, at: [[もとの文でのはじめ, 終わり, 読みかえた文でのはじめ, 終わり], …] }（数字は長さが変わらないので、at には入れない） */
export function plain(s) {
  const at = [],
    as = new Map(), // もとの言葉 → 読みかえた言葉（同じ言葉は、いつも同じに読みかえる）
    put = []; // [はじめ, 終わり, 読みかえ先の候補]
  let text = '',
    p = 0;
  for (const m of s.matchAll(LATIN)) {
    const z = m.index + m[0].length; // m[1] は単位の前の数字、m[2] は単位
    put.push(m[2] ? [z - m[2].length, z, [UNIT[half(m[2]).toLowerCase()]]] : [m.index, z, WORD]);
  }
  for (const m of s.matchAll(NAME)) {
    const z = m.index + m[0].length;
    if (isName(m[2], m[3], m[4])) put.push([z - m[2].length, z, /ちゃん|さん/.test(m[3]) ? GIRL : BOY]);
  }
  for (const m of s.matchAll(RACE)) put.push([m.index, m.index + m[0].length, ['マラソン', 'かけっこ']]);
  put.sort((x, y) => x[0] - y[0]);
  for (const [a, z, list] of put) {
    if (a < p) continue; // 「50m走」の中の「m」は、もう読みかえた
    const key = half(s.slice(a, z)).trim() + list[0];
    if (!as.has(key)) as.set(key, list.find((x) => !s.includes(x) && ![...as.values()].includes(x)) || list[0]);
    text += s.slice(p, a);
    at.push([a, z, text.length, text.length + as.get(key).length]);
    text += as.get(key);
    p = z;
  }
  text = (text + s.slice(p)).replace(/[0-9]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0xfee0));
  return { text, at };
}
/** 読みかえた文の位置 i を、もとの文の位置にもどす。読みかえた言葉の中なら、その言葉のはじめ（end なら終わり） */
export function unplain(at, i, end) {
  let d = 0;
  for (const [a, z, b, y] of at) {
    if (i <= b) break;
    if (i < y) return end ? z : a;
    d = z - y;
  }
  return i + d;
}

const END = '、。！？」』）　 ',
  HEAD = '「『（　 ';
/** 検出係の印を文節にそろえて「直す範囲」にする。学習に使った tools/gemma/train/region.py と同じ手順
 *  → [[開始, 終わり, いちばん高い確からしさ], …] */
export function regions(ph, s, off, p, th, maxlen = 24) {
  const f = [];
  off.forEach(([a, b], i) => {
    if (b > a && p[i] > th) f.push(i);
  });
  if (!f.length) return [];
  const g = [[f[0], f[0]]];
  for (const i of f.slice(1)) {
    const l = g[g.length - 1];
    if (i - l[1] <= 2) l[1] = i;
    else g.push([i, i]);
  }
  const B = ph.bounds(s),
    out = [];
  for (const [i, j] of g) {
    const a = off[i][0],
      b = off[j][1];
    let A = 0,
      Z = s.length;
    for (const x of B) {
      if (x <= a) A = x;
    }
    for (const x of B)
      if (x >= b) {
        Z = x;
        break;
      }
    if (Z - A > maxlen) {
      A = Math.max(A, a - 4);
      Z = Math.min(Z, b + 4);
    }
    while (Z > b && END.includes(s[Z - 1])) Z--;
    while (A < a && HEAD.includes(s[A])) A++;
    let q = 0;
    for (let k = i; k <= j; k++) q = Math.max(q, p[k]);
    const l = out[out.length - 1];
    if (l && A <= l[1]) {
      l[1] = Math.max(Z, l[1]);
      l[2] = Math.max(q, l[2]);
    } else out.push([A, Z, q]);
  }
  return out;
}
