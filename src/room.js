/* ------------------------------------------------------------------
   先生と児童をつなぐ「あいことば」（接続コード）

   ⚠️ もとは 4桁の数字を PIN とし、ピアIDを genko-pro-1234 にしていた。
      PeerJS の公開ブローカーは誰でも使えるので、外の誰かが
      genko-pro-0000 から順に 9000 通り試すだけで、どこかの教室につながる。
      つながれば、児童が提出した作文（氏名・学級つき）がそのまま流れてくるし、
      先生のふりをして「添削」を返すこともできた。9000 通りは、
      手元のパソコンなら数分の作業でしかない。

   いまは 10 文字の英数字にした（31 の 10 乗 ＝ 約 820 兆通り）。
   総当たりは現実的でなくなる。
   教室で使いにくくならないよう、
      ・見まちがえる字は使わない（0とO、1とIとL は入れない）
      ・5文字ずつ区切って出す（例: ABC23-KM7PQ）ので、黒板に書き写せる
      ・児童の入力欄は小文字でも区切りの「-」抜きでも通る
   ようにしてある。
   ------------------------------------------------------------------ */
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // 0 O 1 I L は入れない
export const ROOM_CODE_LENGTH = 10;
export const PEER_ID_PREFIX = 'genko-pro-';

export const generateRoomCode = () => {
    const n = ROOM_CODE_ALPHABET.length;
    const bytes = new Uint32Array(ROOM_CODE_LENGTH);
    const c = window.crypto;
    if (c && typeof c.getRandomValues === 'function') c.getRandomValues(bytes);
    else for (let i = 0; i < ROOM_CODE_LENGTH; i++) bytes[i] = Math.floor(Math.random() * 4294967296);
    let code = '';
    for (let i = 0; i < ROOM_CODE_LENGTH; i++) code += ROOM_CODE_ALPHABET[bytes[i] % n];
    return code;
};

// 児童が打った文字を、コードとして扱える形にそろえる。
// 小文字でも、全角の英数字でも、区切りの「-」やスペースが入っていても通す。
export const normalizeRoomCode = (raw) => String(raw || '')
    .normalize('NFKC')
    .toUpperCase()
    .split('')
    .filter(ch => ROOM_CODE_ALPHABET.indexOf(ch) >= 0)
    .join('')
    .slice(0, ROOM_CODE_LENGTH);

// 画面に出すときだけ 5文字ずつ区切る。読み上げと書き写しのため。
export const formatRoomCode = (code) => {
    const c = normalizeRoomCode(code);
    return c.length > 5 ? `${c.slice(0, 5)}-${c.slice(5)}` : c;
};

export const peerIdForRoomCode = (code) => PEER_ID_PREFIX + normalizeRoomCode(code);
