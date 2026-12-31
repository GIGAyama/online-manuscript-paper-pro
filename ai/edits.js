/* 書きまちがいを逆にたどって、直し方の候補をならべる。
 *   「をよんで」と書きたくて「およんで」と書く。「機会」と打ちたくて「機械」になる。
 *   子どものまちがい方は、だいたい決まっている。そこで、1 か所だけ元に戻した形をぜんぶ作り、
 *   書く係（Gemma）に「どれがいちばん、この文らしいか」の点をつけさせる（review.js の rank）。
 *   自由に書かせるより速く、とっぴな直し方もしなくなる。
 * 漢字の表（kanji.json）は tools/gemma/data-src/kanji.tsv から作る。 */
const KANJI = /[一-龠々]/,
  KANA = /[ぁ-んァ-ヶー]/;
// となりどうしが、てんてんのありなしの組
const DAKU = 'かがきぎくぐけげこごさざしじすずせぜそぞただちぢつづてでとど',
  HA = ['はばぱ', 'ひびぴ', 'ふぶぷ', 'へべぺ', 'ほぼぽ'],
  SIZE = { や: 'ゃ', ゆ: 'ゅ', よ: 'ょ', つ: 'っ', ゃ: 'や', ゅ: 'ゆ', ょ: 'よ', っ: 'つ' };
// 音が同じ・近いので、書きまちがえるもの（まちがい → 正しい）
const SOUND = {
  わ: 'は',
  は: 'わ',
  お: 'をう',
  を: 'お',
  え: 'へい',
  へ: 'え',
  う: 'おー',
  い: 'え',
  ず: 'づ',
  づ: 'ず',
  じ: 'ぢ',
  ぢ: 'じ',
  ゆ: 'い',
};
const JOSHI = 'はがをにでとのもへ',
  LOST = 'いうしたてるりんまなれらきくかさせけえこっがをにのはでと',
  TAIL = 'をにがはでとのもったるいん';
// 送りがなの 1 字目が、活用で変わる範囲
const ROW = [
  'あいうえおわっ',
  'かきくけこいっ',
  'がぎぐげごい',
  'さしすせそ',
  'ざじずぜぞ',
  'たちつてとっ',
  'だぢづでど',
  'なにぬねのん',
  'はひふへほ',
  'ばびぶべぼん',
  'まみむめもん',
  'やゆよ',
  'らりるれろっ',
];
const row = (o) => (o === 'い' ? 'いかくけさそ' : o === 'っ' || o === 'ん' ? o : ROW.find((r) => r.includes(o)) || o);
const hira = (c) => (/[ァ-ヶ]/.test(c) ? String.fromCharCode(c.charCodeAt(0) - 96) : c),
  kata = (c) => (/[ぁ-ゖ]/.test(c) ? String.fromCharCode(c.charCodeAt(0) + 96) : c);

export class Edits {
  constructor({ words, on, kun, one, shape, known = {} }) {
    const add = (m, g) => {
      for (const c of g) {
        const s = (m[c] ||= new Set());
        for (const x of g) if (x !== c) s.add(x);
      }
    };
    this.words = words.split(' ');
    this.known = (known.words || '').split(' ').filter(Boolean);
    this.sure = (known.sure || []).map((x) => new RegExp(x, 'g'));
    this.never = known.never || [];
    this.shape = {};
    this.near = {}; // 熟語の中で同じ読みか、形が似ている漢字
    this.one = {};
    this.kun = {};
    for (const g of shape) {
      add(this.shape, g);
      add(this.near, g);
    }
    for (const g of on) add(this.near, g);
    for (const g of one) add(this.one, g);
    for (const [o, g] of kun) for (const c of g) (this.kun[c] ||= []).push([row(o), [...g].filter((x) => x !== c)]);
  }
  /** 文 u の中で、守る言葉（正しいのに、AI がまちがいと取りちがえやすい言葉）がある場所 → [[はじめ, 終わり, 漢字の入れかえもしないか], …] */
  keep(u) {
    const o = [];
    for (const w of this.known) for (let i = u.indexOf(w); i >= 0; i = u.indexOf(w, i + 1)) o.push([i, i + w.length, false]);
    for (const r of this.sure) for (const m of u.matchAll(r)) o.push([m.index, m.index + m[0].length, true]);
    return o;
  }
  /** 漢字 w と x は、入れかえを考えなくてよい組か（舟と船のように、どちらでもよい字など） */
  same(w, x) {
    return [...w].every((c, i) => c === x[i] || this.never.some((g) => g.includes(c) && g.includes(x[i])));
  }
  /** w を 1 か所だけ直した形。after は、文の中で w のすぐ後ろにある文字 */
  list(w, after = '') {
    const t = [...w],
      n = t.length,
      o = new Set(),
      put = (i, k, s) => {
        const r = t.slice(0, i).join('') + s + t.slice(i + k).join('');
        if (r && r !== w) o.add(r);
      };
    for (let i = 0; i < n; i++) {
      const c = t[i],
        next = t[i + 1];
      if (KANA.test(c)) {
        const h = hira(c),
          same = (x) => (h === c ? x : kata(x)),
          d = DAKU.indexOf(h);
        if (SIZE[h]) put(i, 1, same(SIZE[h]));
        if (d >= 0) put(i, 1, same(DAKU[d ^ 1]));
        for (const g of HA) if (g.includes(h)) for (const x of g) put(i, 1, same(x));
        for (const x of SOUND[h] || '') put(i, 1, same(x));
        if (i && JOSHI.includes(c)) for (const x of JOSHI) put(i, 1, x);
        put(i, 1, '');
        if (next && next !== c && KANA.test(next)) put(i, 2, next + c);
      } else if (KANJI.test(c)) {
        for (const x of this.shape[c] || []) put(i, 1, x);
        for (const [r, g] of this.kun[c] || []) if (r.includes(next ?? after[0])) for (const x of g) put(i, 1, x);
        const run = t
          .slice(i)
          .join('')
          .match(/^[一-龠々]+/)[0].length;
        if (run === 1 && !KANJI.test(t[i - 1] || '')) for (const x of this.one[c] || []) put(i, 1, x);
        for (const l of [2, 3]) if (run >= l) for (const x of this.alike(t.slice(i, i + l))) put(i, l, x);
      }
      if (i) for (const x of LOST) put(i, 0, x);
    }
    for (const x of TAIL) put(n, 0, x);
    return [...o];
  }
  /** 熟語 a と、読みや形が似ている熟語 */
  alike(a) {
    return this.words.filter((x) => {
      if (x.length !== a.length) return false;
      let d = 0;
      for (let i = 0; i < a.length; i++)
        if (x[i] !== a[i]) {
          if (!this.near[a[i]]?.has(x[i])) return false;
          d++;
        }
      return d > 0;
    });
  }
}
