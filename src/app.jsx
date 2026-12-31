// ==========================================================================
// app.jsx — 画面の原本。ここを直す。
//
// 以前は index.html の <script type="text/babel"> に直接書いてあり、
// ブラウザが開くたびに @babel/standalone（約3MB）で翻訳し直していた。
// いまは npm run build がビルド時に 1 回だけ翻訳して js/app.js を作る。
//
// ⚠️ 生成物（js/app.js）を直さないこと。次のビルドで消える。
// ==========================================================================
const { useState, useEffect, useRef, useMemo, useCallback, memo } = React;

const TEACHER_DB_KEY = 'genko_pro_teacher_db_v3';
const STUDENT_DB_KEY = 'genko_pro_student_db_v3';
const CLIENT_ID_KEY = 'genko_pro_client_id_v3';
const SETTINGS_KEY = 'genko_pro_settings_v4';
const AUTOSAVE_KEY = 'genko_pro_autosave_v4';
const READ_RECEIPTS_KEY = 'genko_pro_read_receipts_v4';

const DEFAULT_SETTINGS = { charsPerLine: 20, kinsokuMode: 'oidashi' };
const DRAFT_STATUSES = ['draft', 'submitted', 'rework', 'completed', 'returned'];
const RETURNED_STATUSES = ['rework', 'completed', 'returned'];

/* ------------------------------------------------------------------
   先生用の合言葉の持ち方

   ⚠️ もとは localStorage にそのままの文字で入れていた。合言葉を読めるという
      ことは先生モードに入れるということなので、いまは SHA-256 のハッシュだけを
      置く。元の文字には戻せないので、読まれても入られない。

   Gemini の APIキーは、もう使わない。AI添削はこの端末の中だけで動く
   （下の「AI添削」のところ）。前の版が残したキーと平文の合言葉は、
   起動時に片づける（migrateLegacySecrets）。
   ------------------------------------------------------------------ */
const LEGACY_API_KEY = 'gemini_api_key';       // 前の版の置き場所（localStorage と sessionStorage）
const LEGACY_PASS_KEY = 'teacher_password';    // 前の版の平文
const TEACHER_PASS_HASH_KEY = 'teacher_password_hash';

// crypto.subtle はセキュアコンテキスト（https / localhost）でしか使えない。
// 使えない環境では合言葉を安全にしまえないので、黙って平文に戻さず、はっきり断る。
const sha256Hex = async (text) => {
    const c = window.crypto;
    if (!c || !c.subtle) {
        throw new Error('この環境ではパスワードを安全に保存できません。https で開いてください。');
    }
    const buf = await c.subtle.digest('SHA-256', new TextEncoder().encode(String(text)));
    return Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');
};

const hasTeacherPassword = () => !!localStorage.getItem(TEACHER_PASS_HASH_KEY);


/** 前の版が localStorage に残した平文を、起動時に片づける。 */
const migrateLegacySecrets = async () => {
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

/* ------------------------------------------------------------------
   先生と児童をつなぐ「あいことば」（接続コード）

   ⚠️ もとは 4桁の数字を PIN とし、ピアIDを genko-pro-1234 にしていた。
      PeerJS の公開ブローカーは誰でも使えるので、外の誰かが
      genko-pro-0000 から順に 9000 通り試すだけで、どこかの教室につながる。
      つながれば、児童が提出した作文（氏名・学級つき）がそのまま流れてくるし、
      先生のふりをして「添削」を返すこともできた。9000 通りは、
      手元のパソコンなら数分の作業でしかない。

   いまは 10 文字の英数字にした（31 の 10 乗 ＝ 約 82 兆通り）。
   総当たりは現実的でなくなる。
   教室で使いにくくならないよう、
      ・見まちがえる字は使わない（0とO、1とIとL は入れない）
      ・5文字ずつ区切って出す（例: ABC23-KM7PQ）ので、黒板に書き写せる
      ・児童の入力欄は小文字でも区切りの「-」抜きでも通る
   ようにしてある。
   ------------------------------------------------------------------ */
const ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // 0 O 1 I L は入れない
const ROOM_CODE_LENGTH = 10;
const PEER_ID_PREFIX = 'genko-pro-';

const generateRoomCode = () => {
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
// 小文字でも、区切りの「-」やスペースが入っていても通す。
const normalizeRoomCode = (raw) => String(raw || '')
    .toUpperCase()
    .split('')
    .filter(ch => ROOM_CODE_ALPHABET.indexOf(ch) >= 0)
    .join('')
    .slice(0, ROOM_CODE_LENGTH);

// 画面に出すときだけ 5文字ずつ区切る。読み上げと書き写しのため。
const formatRoomCode = (code) => {
    const c = normalizeRoomCode(code);
    return c.length > 5 ? `${c.slice(0, 5)}-${c.slice(5)}` : c;
};

const peerIdForRoomCode = (code) => PEER_ID_PREFIX + normalizeRoomCode(code);

// crypto.randomUUID はセキュアコンテキスト限定。校内のhttp配信やfile://でも
// 起動時に落ちないようフォールバックを用意する。
const uuid = () => {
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

const safeParse = (raw, fallback) => {
    if (raw === null || raw === undefined) return fallback;
    try {
        const parsed = JSON.parse(raw);
        return parsed === null || parsed === undefined ? fallback : parsed;
    } catch (e) { return fallback; }
};

// localStorage・読み込みファイル・P2P受信データは壊れている可能性があるため、
// 常に同じ形へ整えてから使う（undefinedのままだと入力欄が非制御化して値が消える）。
const normalizeDraft = (raw) => {
    const d = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
    const str = (v) => (typeof v === 'string' ? v : '');
    return {
        ...d,
        id: (typeof d.id === 'string' && d.id) ? d.id : uuid(),
        title: str(d.title),
        class: str(d.class),
        name: str(d.name),
        content: str(d.content),
        status: DRAFT_STATUSES.includes(d.status) ? d.status : 'draft',
        correction: (d.correction === null || d.correction === undefined) ? '' : d.correction,
    };
};

const createEmptyDraft = () => normalizeDraft({ id: uuid() });

const normalizeSettings = (raw) => {
    const s = (raw && typeof raw === 'object') ? raw : {};
    return {
        charsPerLine: s.charsPerLine === 15 ? 15 : 20,
        kinsokuMode: s.kinsokuMode === 'burasagari' ? 'burasagari' : 'oidashi',
    };
};

const GLOBAL_STYLES = `
  @media print {
    body { background: white; margin: 0; padding: 0; }
    body > #root > div > .no-print { display: none !important; }
    body > #root > div > .print-only { display: block !important; position: absolute; left: 0; top: 0; width: 100%; background: white; z-index: 9999; }
    @page { size: A4 landscape; margin: 0; }
  }
  @media screen { .print-only { display: none !important; } }
  .vertical-rl { writing-mode: vertical-rl; text-orientation: mixed; }
  .hide-scrollbar::-webkit-scrollbar { display: none; }
  .hide-scrollbar { -ms-overflow-style: none; scrollbar-width: none; }
  ::-webkit-scrollbar { width: 8px; height: 8px; }
  ::-webkit-scrollbar-track { background: transparent; }
  ::-webkit-scrollbar-thumb { background: #cbd5e1; border-radius: 4px; }
  
  @keyframes modalFadeIn { 0% { opacity: 0; transform: translateY(15px) scale(0.98); } 100% { opacity: 1; transform: translateY(0) scale(1); } }
  .animate-modal { animation: modalFadeIn 0.25s cubic-bezier(0.16, 1, 0.3, 1) forwards; }
  
  @keyframes toastFadeIn { 0% { opacity: 0; transform: translate(-50%, 20px); } 100% { opacity: 1; transform: translate(-50%, 0); } }
  .animate-toast { animation: toastFadeIn 0.3s cubic-bezier(0.16, 1, 0.3, 1) forwards; }
  
  @keyframes miniToastFadeIn { 0% { opacity: 0; transform: translateX(20px); } 100% { opacity: 1; transform: translateX(0); } }
  .animate-minitoast { animation: miniToastFadeIn 0.3s cubic-bezier(0.16, 1, 0.3, 1) forwards; }

  /* 本文入力欄の罫線。
     1) 行の高さ(--line-h)と罫線の間隔を必ず同じ変数で駆動し、ズレを生まない。
     2) 罫線は行ボックスの「真下」に描く（以前は行の先頭に描かれ文字に重なっていた）。
     3) background-origin: content-box で padding 分だけ原点を下げ、1行目から位置を合わせる。
     4) background-attachment: local でスクロール時も罫線が文字に追従する
        （既定の scroll のままだと、スクロールした瞬間に罫線と文字が重なる）。
     フォントサイズ・行間・padding はここで完結させる（Tailwind のユーティリティと
     競合すると読み込み順によって値が入れ替わり、再びズレるため）。 */
  .lined-textarea {
      --line-h: 2.25rem;
      --line-color: rgba(148, 163, 184, 0.45);
      font-size: 1rem;
      line-height: var(--line-h);
      padding: 0.75rem 1rem;
      background-image: linear-gradient(to bottom, transparent calc(var(--line-h) - 1px), var(--line-color) calc(var(--line-h) - 1px));
      background-size: 100% var(--line-h);
      background-origin: content-box;
      background-attachment: local;
      background-repeat: repeat;
  }
  @media screen and (min-width: 640px) {
      .lined-textarea { --line-h: 2.5rem; font-size: 1.125rem; padding: 0.875rem 1rem; }
  }

  .cell-highlighted { background-color: rgba(254, 240, 138, 0.6) !important; }

  /* 画面高が低い端末（スマホ横向き等）ではフッターを隠して学習領域を広げる */
  @media screen and (max-height: 500px) { .app-footer { display: none !important; } }
  
  @media print {
    .print-page { width: 297mm; height: 210mm; page-break-after: always; position: relative; box-sizing: border-box; padding: 10mm; background: white; }
    .print-layout-grid { width: 100%; height: 100%; display: grid; grid-template-columns: 1fr 16mm 1fr; border: 2px solid #2e7d32; }
    .print-gyobi-area { border-left: 1px solid #2e7d32; border-right: 1px solid #2e7d32; display: flex; flex-direction: column; justify-content: center; align-items: center; color: #2e7d32; }
    .gyobi-content { writing-mode: vertical-rl; display: flex; align-items: center; gap: 10mm; }
    .gyobi-mark { border: 1px solid #2e7d32; width: 6mm; height: 10mm; border-radius: 50% 50% 0 0; margin-bottom: 5mm; }
    .print-half-grid { display: flex; flex-direction: row-reverse; }
    .print-line { flex: 1; display: flex; flex-direction: column; border-left: 1px solid rgba(46,125,50,0.4); }
    .print-half-grid.right-side .print-line:first-child { border-right: none; }
    .print-half-grid.left-side .print-line:first-child { border-right: none; }
    .print-cell { flex: 1; border-bottom: 1px solid rgba(46,125,50,0.4); display: flex; align-items: center; justify-content: center; position: relative; writing-mode: vertical-rl; text-orientation: mixed; }
    .hanging-chars-print { position: absolute; top: 100%; left: 50%; transform: translateX(-50%); white-space: nowrap; writing-mode: vertical-rl; font-size: 0.6em; margin-top: -2mm; line-height: 1; }
  }
`;

const Rb = ({ t, r }) => (
  <span className="relative inline-block text-center align-baseline leading-none">
    {t}
    <span className="absolute bottom-full left-1/2 -translate-x-1/2 text-[0.55em] opacity-90 pointer-events-none font-bold tracking-normal leading-none whitespace-nowrap mb-[0.15em]" style={{ letterSpacing: 'normal' }}>{r}</span>
  </span>
);

// すでに「アプリとして」開いているかどうか。
// ホーム画面から起動している人に「インストール」を勧めても意味がないので隠す。
const isStandaloneApp = () =>
    (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches)
    || window.navigator.standalone === true;

// インストール導線。head で先に捕まえておいた beforeinstallprompt を使う。
// iOS Safari はこの合図を出さないため、その場合は手順を案内する。
const InstallButton = () => {
    const [canInstall, setCanInstall] = useState(!!window.__deferredInstallPrompt);
    const [installed, setInstalled] = useState(isStandaloneApp());
    const [showIosHelp, setShowIosHelp] = useState(false);

    useEffect(() => {
        const onReady = () => setCanInstall(true);
        const onDone = () => { setCanInstall(false); setInstalled(true); };
        window.addEventListener('pwa-installable', onReady);
        window.addEventListener('pwa-installed', onDone);
        return () => {
            window.removeEventListener('pwa-installable', onReady);
            window.removeEventListener('pwa-installed', onDone);
        };
    }, []);

    // iOS は beforeinstallprompt が来ないので、Safari かつ未インストールなら案内を出す
    const isIos = /iPad|iPhone|iPod/.test(navigator.userAgent)
        || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

    if (installed) return null;
    if (!canInstall && !isIos) return null;

    const handleClick = async () => {
        if (isIos && !window.__deferredInstallPrompt) { setShowIosHelp(true); return; }
        const prompt = window.__deferredInstallPrompt;
        if (!prompt) return;
        window.__deferredInstallPrompt = null;
        setCanInstall(false);
        try { await prompt.prompt(); } catch (e) { /* ユーザーが閉じただけ。何もしない */ }
    };

    return (
        <>
          <button onClick={handleClick}
            className="flex items-center gap-1 sm:gap-1.5 text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 px-3 sm:px-4 py-1 sm:py-1.5 rounded-full text-xs sm:text-sm font-bold transition-all active:scale-95"
            title="このアプリをホーム画面に追加する" aria-label="このアプリをホーム画面に追加する">
            <i className="bi bi-box-arrow-down text-base sm:text-lg -mt-0.5"></i>
            <span className="hidden sm:inline"><Rb t="追加" r="ついか"/></span>
          </button>

          {showIosHelp && (
            <div className="fixed inset-0 z-[70] bg-black/40 flex items-center justify-center p-4"
                 role="dialog" aria-modal="true" aria-labelledby="ios-help-title"
                 onClick={() => setShowIosHelp(false)}>
              <div className="bg-white rounded-2xl shadow-xl max-w-sm w-full p-5 animate-modal"
                   onClick={e => e.stopPropagation()}>
                <h2 id="ios-help-title" className="font-bold text-lg mb-3 text-slate-800">
                  ホーム<Rb t="画面" r="がめん"/>に<Rb t="追加" r="ついか"/>するには
                </h2>
                <ol className="text-sm text-slate-600 leading-relaxed list-decimal pl-5 space-y-1">
                  <li>がめんの下（または上）にある <i className="bi bi-box-arrow-up"></i>（共有）を おす</li>
                  <li>「ホーム画面に追加」を えらぶ</li>
                  <li>右上の「追加」を おす</li>
                </ol>
                <button onClick={() => setShowIosHelp(false)}
                  className="mt-4 w-full py-2 rounded-lg bg-slate-100 hover:bg-slate-200 font-bold text-slate-700 transition-colors">
                  とじる
                </button>
              </div>
            </div>
          )}
        </>
    );
};

// 新しい版が用意できたことを知らせる帯。
// 「あとで」を選べるようにしてあるのは、作文の途中で強制的に
// 再読み込みされると書きかけが飛ぶように見えて不安になるため。
const UpdateBanner = () => {
    const [ready, setReady] = useState(false);
    useEffect(() => {
        const onReady = () => setReady(true);
        window.addEventListener('pwa-update-ready', onReady);
        return () => window.removeEventListener('pwa-update-ready', onReady);
    }, []);
    if (!ready) return null;
    return (
        <div role="status" aria-live="polite"
             className="fixed left-1/2 -translate-x-1/2 z-[80] bottom-[calc(1rem+var(--safe-b))] w-[min(92vw,26rem)] bg-slate-800 text-white rounded-xl shadow-2xl px-4 py-3 flex items-center gap-3 no-print">
          <i className="bi bi-arrow-clockwise text-xl flex-shrink-0"></i>
          <span className="text-sm font-bold flex-1">あたらしい バージョンが あります</span>
          <button onClick={() => window.__pwaApplyUpdate()}
            className="flex-shrink-0 px-3 py-1.5 rounded-lg bg-white text-slate-800 text-sm font-bold hover:bg-slate-100 transition-colors">
            さいしんに する
          </button>
          <button onClick={() => setReady(false)} aria-label="あとにする"
            className="flex-shrink-0 px-2 text-white/70 hover:text-white transition-colors">
            <i className="bi bi-x-lg"></i>
          </button>
        </div>
    );
};

/* ------------------------------------------------------------------
   AI添削：この端末の中だけで動く AI（ai/worker.js）とのやりとり

   以前は児童の作文を Gemini API へ送っていた。キーの登録・回数の上限・
   外部送信の手続きが要るうえ、作文が学校の外へ出ていた。
   いまは Gemma をもとにした小さな AI をこのアプリと一緒に配り、
   先生の端末の中で動かす。通信は、はじめの 1 回に AI の部品を
   同じ場所（./ai/model/）から取りこむときだけ。作文は外へ出ない。

   5 分使わなければ Worker を止めて、メモリを返す。
   ------------------------------------------------------------------ */
const AI = (() => {
    let worker = null, seq = 0, sleepTimer = 0;
    const jobs = new Map();
    const close = () => { if (worker) worker.terminate(); worker = null; };
    const rest = () => { clearTimeout(sleepTimer); sleepTimer = setTimeout(() => { if (jobs.size === 0) close(); }, 5 * 60 * 1000); };
    const open = () => {
        if (worker) return worker;
        worker = new Worker('./ai/worker.js', { type: 'module' });
        worker.onmessage = ({ data }) => {
            const j = jobs.get(data.id);
            if (!j) return;
            if (data.type === 'step') { if (j.onStep) j.onStep(data.value, data.text); return; }
            jobs.delete(data.id); rest();
            if (data.type === 'done') j.resolve(data.result); else j.reject(new Error(data.message));
        };
        worker.onerror = () => {
            const waiting = Array.from(jobs.values());
            jobs.clear(); close();
            waiting.forEach(j => j.reject(new Error('AI を動かせませんでした。ページを開き直して、もう一度ためしてください。')));
        };
        return worker;
    };
    const call = (type, job = null, onStep = null) => {
        const id = ++seq;
        clearTimeout(sleepTimer);
        const promise = new Promise((resolve, reject) => {
            jobs.set(id, { resolve, reject, onStep });
            try { open().postMessage({ id, type, job }); } catch (e) { jobs.delete(id); reject(new Error('このブラウザでは AI を動かせません。')); }
        });
        return { promise, stop: () => { if (worker) worker.postMessage({ id: 0, type: 'stop', job: id }); } };
    };
    return {
        status: () => call('status').promise,
        prepare: (onStep) => call('prepare', null, onStep),
        remove: () => call('remove').promise,
        review: (job, onStep) => call('review', job, onStep),
    };
})();
const AI_STOPPED = 'やめました';   // ai/worker.js・ai/review.js が「やめる」に応えたときの言葉
/** 取りこみや読みこみのあいだ、画面が消えて止まらないようにする → やめるときに呼ぶ関数 */
const keepAwake = () => {
    const lock = navigator.wakeLock ? navigator.wakeLock.request('screen').catch(() => null) : Promise.resolve(null);
    return () => { lock.then(l => l && l.release()).catch(() => {}); };
};
const formatMB = (bytes) => `約${Math.max(1, Math.round((bytes || 0) / 1048576))}MB`;

const parseCorrectionData = (raw, fallbackText) => {
    let parsed = raw;
    while (typeof parsed === 'string') { try { parsed = JSON.parse(parsed); } catch(e) { break; } }
    if (!parsed) return { baseText: fallbackText || '', items: [] };
    if (Array.isArray(parsed)) return { baseText: fallbackText || '', items: parsed };
    if (parsed.items && Array.isArray(parsed.items)) return { baseText: parsed.baseText || fallbackText || '', items: parsed.items };
    return { baseText: fallbackText || '', items: [] };
};

const mapIndex = (index, diffs) => {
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

const getAdjustedCorrections = (baseText, currentContent, items) => {
    const safeItems = Array.isArray(items) ? items : [];
    if (!baseText || safeItems.length === 0) return safeItems;
    if (typeof window.diff_match_patch !== 'function') return safeItems;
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

const parseGenkoPaper = (title, className, name, content, settings) => {
    const chars = settings.charsPerLine;
    const mode = settings.kinsokuMode;
    const lines = [];
    const createEmptyLine = () => Array(chars).fill({ c: '', idx: null });

    const titleParas = (title || '').split('\n');
    titleParas.forEach(p => {
        if (!p && lines.length === 0) return;
        let line = createEmptyLine();
        let cursor = 2;
        p.split('').forEach(char => {
            if (cursor >= chars) { lines.push(line); line = createEmptyLine(); cursor = 0; }
            line[cursor++] = { c: char, idx: null };
        });
        lines.push(line);
    });
    if (lines.length === 0 && !title) lines.push(createEmptyLine());
    
    const footerText = `${className || ''} ${name || ''}`.trim();
    if (footerText) {
        let line = createEmptyLine();
        let start = Math.max(0, chars - footerText.length - 1);
        footerText.split('').forEach((char, i) => {
            if (start + i < chars) line[start + i] = { c: char, idx: null };
        });
        lines.push(line);
    }

    const noStart = ['、','。','」','』','）','っ','ゃ','ゅ','ょ','ッ','ャ','ュ','ョ','ー',',','.','」','』',']','}','>','ぁ','ぃ','ぅ','ぇ','ぉ','ァ','ィ','ゥ','ェ','ォ','ヮ','ヵ','ヶ','・','？','！','‼','⁇','々'];
    const noEnd = ['「', '『', '（', '(', '[', '{', '<', '【', '〔', '［'];
    const compressionPairs = ['。」', '。』', '。）', '、」', '、』', '、）', '！』', '！」', '？』', '？」'];
    
    let charGlobalIndex = 0;

    (content || '').split('\n').forEach(p => {
        if (p === '') { lines.push(createEmptyLine()); charGlobalIndex++; return; }
        let line = [];
        const pChars = p.split('');
        let i = 0;

        while (i < pChars.length) {
            let char = pChars[i];
            let charIdx = charGlobalIndex + i;
            let step = 1;

            if (i < pChars.length - 1) {
                const pair = char + pChars[i+1];
                if (compressionPairs.includes(pair)) { char = pair; step = 2; }
            }

            if (line.length === chars - 1) {
                if (noEnd.includes(char.charAt(0))) {
                    lines.push(line); line = [];
                    line.push({ c: char, idx: charIdx });
                    i += step; continue;
                }
            }

            line.push({ c: char, idx: charIdx });
            i += step;

            if (line.length >= chars) {
                if (mode === 'oidashi') {
                    if (i < pChars.length) {
                        let nextChar = pChars[i];
                        let nextStep = 1;
                        if (i < pChars.length - 1) {
                            const nextPair = nextChar + pChars[i+1];
                            if (compressionPairs.includes(nextPair)) { nextChar = nextPair; nextStep = 2; }
                        }
                        if (noStart.includes(nextChar.charAt(0))) {
                            const kicked = line.pop();
                            lines.push(line);
                            line = [kicked];
                            continue;
                        }
                    }
                    lines.push(line); line = [];
                } else { 
                    while (i < pChars.length) {
                        let nextChar = pChars[i];
                        let nextStep = 1;
                        if (i < pChars.length - 1) {
                            const nextPair = nextChar + pChars[i+1];
                            if (compressionPairs.includes(nextPair)) { nextChar = nextPair; nextStep = 2; }
                        }
                        if (noStart.includes(nextChar.charAt(0))) {
                            line.push({ c: nextChar, idx: charGlobalIndex + i });
                            i += nextStep;
                        } else { break; }
                    }
                    lines.push(line); line = [];
                }
            }
        }
        if (line.length > 0) {
            while (line.length < chars) line.push({ c: '', idx: null });
            lines.push(line);
        }
        charGlobalIndex += pChars.length + 1;
    });

    if (lines.length === 0) lines.push(createEmptyLine());
    return lines;
};

const GenkoCell = memo(({ charObj, isLastLineChar, hangingChars, cellSize, showCorrection, isResolved, onClickCorrection }) => {
    let bgClass = ''; let afterElement = null;
    if (showCorrection) {
        bgClass = isResolved ? 'bg-emerald-50/50 cursor-pointer hover:bg-emerald-100' : 'bg-rose-50 cursor-pointer hover:bg-rose-100';
        const color = isResolved ? 'bg-emerald-500' : 'bg-rose-500';
        afterElement = <div className={`absolute top-0 right-[2px] bottom-0 w-[3px] rounded-full ${color} pointer-events-none`}></div>;
    }

    return (
        <div className={`genko-cell vertical-rl flex items-center justify-center border-b border-genkoLine relative flex-shrink-0 ${cellSize} ${isLastLineChar ? 'border-b-0' : ''} transition-colors duration-200 ${bgClass}`}
             data-idx={charObj.idx !== null ? charObj.idx : ''}
             onClick={(e) => { if (showCorrection && onClickCorrection) { e.stopPropagation(); onClickCorrection(); } }}>
            <span>{charObj.c}</span>
            {afterElement}
            {hangingChars && (
                <div className="absolute top-full left-1/2 -translate-x-1/2 whitespace-nowrap vertical-rl text-[0.7em] leading-none mt-1 pointer-events-none z-10 text-black">
                    {hangingChars}
                </div>
            )}
        </div>
    );
}, (prev, next) => {
    return prev.charObj.c === next.charObj.c && prev.charObj.idx === next.charObj.idx && prev.showCorrection === next.showCorrection && prev.isResolved === next.isResolved && prev.hangingChars === next.hangingChars && prev.cellSize === next.cellSize;
});

/* 升目 idx に出す赤ペン。重なるところは、いちばんせまいものを出す（文ぜんたいへのコメントの中の、1 字の直しもかくれない）。すんだものは、児童には出さない */
const correctionAt = (list, idx, isTeacher) => list.reduce((m, c) => idx >= c.start && idx < c.end && (isTeacher || c.status !== 'resolved') && (!m || c.end - c.start < m.end - m.start) ? c : m, null);

const GenkoLineComponent = memo(({ line, charsPerLine, cellSize, isFirst, isLast, safeCorrections, isTeacher, onClickCorrection }) => {
    return (
        <div className={`flex flex-col flex-shrink-0 border-l border-genkoLine ${isFirst ? 'border-r border-genkoStrong' : ''} ${isLast ? 'border-l-genkoStrong' : ''}`}>
            {Array.from({ length: charsPerLine }).map((_, j) => {
                const charObj = line[j] || { c: '', idx: null };
                const idx = charObj.idx;
                let correction = null;
                if (idx !== null && safeCorrections.length > 0) {
                    correction = correctionAt(safeCorrections, idx, isTeacher);
                }
                const isResolved = correction?.status === 'resolved';
                const showCorrection = !!(correction && (isTeacher || !isResolved));
                const isLastLineChar = j === charsPerLine - 1;
                const hangingChars = (isLastLineChar && line.length > charsPerLine) ? line.slice(charsPerLine).map(c => c.c).join('') : null;

                return (
                    <GenkoCell key={j} charObj={charObj} isLastLineChar={isLastLineChar} hangingChars={hangingChars} cellSize={cellSize} showCorrection={showCorrection} isResolved={isResolved} onClickCorrection={correction ? () => onClickCorrection(correction) : undefined} />
                );
            })}
        </div>
    );
}, (prev, next) => {
    if (prev.charsPerLine !== next.charsPerLine || prev.cellSize !== next.cellSize) return false;
    const prevLineStr = prev.line.map(c=>c.c+c.idx).join('');
    const nextLineStr = next.line.map(c=>c.c+c.idx).join('');
    if (prevLineStr !== nextLineStr) return false;
    const getLineCorrections = (line, corrections) => {
        const minIdx = line.find(c => c.idx !== null)?.idx ?? 999999;
        const maxIdx = line.slice().reverse().find(c => c.idx !== null)?.idx ?? -1;
        return corrections.filter(c => c.end > minIdx && c.start <= maxIdx).map(c=>c.id+c.status).join(',');
    };
    const prevCorStr = getLineCorrections(prev.line, prev.safeCorrections);
    const nextCorStr = getLineCorrections(next.line, next.safeCorrections);
    return prevCorStr === nextCorStr && prev.isTeacher === next.isTeacher;
});

const GenkoPaper = ({ draft, settings, corrections, isTeacher, onCorrectionAdded, onClickCorrection }) => {
    const lines = useMemo(() => parseGenkoPaper(draft?.title, draft?.class, draft?.name, draft?.content, settings), [draft, settings]);
    const { charsPerLine } = settings;
    const linesPerPage = charsPerLine === 20 ? 20 : 16;
    const cellSize = charsPerLine === 20 ? 'w-[2.8rem] h-[2.8rem] text-[1.6rem]' : 'w-[3.6rem] h-[3.6rem] text-[2.0rem]';
    const safeCorrections = Array.isArray(corrections) ? corrections : [];
    const pageCount = Math.ceil(lines.length / linesPerPage) || 1;
    const renderLen = pageCount * linesPerPage;

    const dragRef = useRef({ isDragging: false, startIdx: null, currentIdx: null });
    const tapRef = useRef(null);
    const paperRef = useRef(null);

    const updateHighlightDOM = (start, end) => {
        if (!paperRef.current) return;
        const s = Math.min(start, end);
        const e = Math.max(start, end);
        const cells = paperRef.current.querySelectorAll('.genko-cell');
        cells.forEach(cell => {
            const idxStr = cell.getAttribute('data-idx');
            if (!idxStr) return;
            const i = parseInt(idxStr, 10);
            if (i >= s && i <= e) cell.classList.add('cell-highlighted');
            else cell.classList.remove('cell-highlighted');
        });
    };

    const clearHighlightDOM = () => {
        if (!paperRef.current) return;
        paperRef.current.querySelectorAll('.genko-cell.cell-highlighted').forEach(c => c.classList.remove('cell-highlighted'));
    };

    // タッチ端末（タブレット等）でもドラッグ添削できるようPointer Eventsを使用する。
    // タッチではpointerdown元の要素にイベントが固定されるため、座標からセルを特定する。
    const cellFromPoint = (e) => {
        const el = document.elementFromPoint(e.clientX, e.clientY);
        return el ? el.closest('.genko-cell') : null;
    };

    const handlePointerDown = useCallback((e) => {
        if (!isTeacher) return;
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        const cell = cellFromPoint(e);
        if (!cell) return;
        const idxStr = cell.getAttribute('data-idx');
        if (!idxStr) return;
        const idx = parseInt(idxStr, 10);
        // ポインタを捕捉して、用紙の外に出てもmove/upを取りこぼさないようにする
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch (err) {}
        dragRef.current = { isDragging: true, startIdx: idx, currentIdx: idx };
        updateHighlightDOM(idx, idx);
    }, [isTeacher]);

    const handlePointerMove = useCallback((e) => {
        if (!dragRef.current.isDragging) return;
        const cell = cellFromPoint(e);
        if (!cell) return;
        const idxStr = cell.getAttribute('data-idx');
        if (!idxStr) return;
        const idx = parseInt(idxStr, 10);
        if (dragRef.current.currentIdx !== idx) {
            dragRef.current.currentIdx = idx;
            updateHighlightDOM(dragRef.current.startIdx, idx);
        }
    }, []);

    const handlePointerUp = useCallback((e) => {
        if (!dragRef.current.isDragging) return;
        if (e) { try { e.currentTarget.releasePointerCapture(e.pointerId); } catch (err) {} }
        dragRef.current.isDragging = false;
        const start = dragRef.current.startIdx;
        const end = dragRef.current.currentIdx;
        tapRef.current = start === end ? start : null;
        if (start !== null && end !== null && onCorrectionAdded) {
            onCorrectionAdded(Math.min(start, end), Math.max(start, end));
        }
        clearHighlightDOM();
    }, [onCorrectionAdded]);

    // ブラウザがスクロール操作としてジェスチャを引き取った場合は添削を確定しない
    const handlePointerCancel = useCallback((e) => {
        if (!dragRef.current.isDragging) return;
        if (e) { try { e.currentTarget.releasePointerCapture(e.pointerId); } catch (err) {} }
        dragRef.current.isDragging = false;
        clearHighlightDOM();
    }, []);

    // マウスでは、用紙がポインタをつかまえているので、升目の onClick は呼ばれず、用紙に届く。赤ペンのある升なら、ここでコメントを開く
    const handleClick = () => {
        const cor = tapRef.current !== null && correctionAt(safeCorrections, tapRef.current, isTeacher);
        tapRef.current = null;
        if (cor && onClickCorrection) onClickCorrection(cor);
    };

    // pan-x: 横スワイプはページ送りスクロール、縦ドラッグは添削の範囲選択として扱う
    return (
        <div ref={paperRef} className="flex flex-row-reverse p-10 gap-8 font-genko w-max text-slate-800 select-none bg-[#fffaf0]" style={{ touchAction: isTeacher ? 'pan-x' : 'auto' }} onClick={handleClick} onPointerDown={handlePointerDown} onPointerMove={handlePointerMove} onPointerUp={handlePointerUp} onPointerCancel={handlePointerCancel}>
            <div className="flex flex-row-reverse border-y border-genkoStrong bg-paper shadow-sm">
                {Array.from({ length: renderLen }).map((_, i) => (
                    <GenkoLineComponent key={i} line={lines[i] || []} charsPerLine={charsPerLine} cellSize={cellSize} isFirst={i === 0} isLast={i === renderLen - 1} safeCorrections={safeCorrections} isTeacher={isTeacher} onClickCorrection={onClickCorrection} />
                ))}
            </div>
        </div>
    );
};

const DiffViewer = ({ draft, settings }) => {
    const parsedCorrections = parseCorrectionData(draft?.correction, draft?.content);
    const oldText = parsedCorrections.baseText || '';
    const newText = draft?.content || '';
    
    const charsPerLine = settings?.charsPerLine || 20;
    const viewerHeight = charsPerLine === 20 ? '700px' : '550px';
    const viewerMinWidth = charsPerLine === 20 ? '500px' : '400px';

    const getDiffElements = (oldText, newText) => {
        if (!oldText || !newText || typeof window.diff_match_patch !== 'function') {
            return (newText || '').split('\n').map((line, i) => <React.Fragment key={i}>{line}<br/></React.Fragment>);
        }
        try {
            const dmp = new window.diff_match_patch();
            const diffs = dmp.diff_main(oldText, newText);
            dmp.diff_cleanupSemantic(diffs);
            let elements = []; let key = 0;
            diffs.forEach((diff) => {
                const [op, text] = diff;
                const lines = text.split('\n');
                lines.forEach((line, index) => {
                    if (line) {
                        if (op === 1) elements.push(<span key={key++} className="bg-blue-200/80 text-blue-900 rounded-sm px-0.5 mx-[1px] font-bold shadow-sm border border-blue-300/50">{line}</span>);
                        else if (op === -1) elements.push(<del key={key++} className="bg-rose-200/80 text-rose-900 rounded-sm px-0.5 mx-[1px] line-through opacity-70 shadow-sm border border-rose-300/50">{line}</del>);
                        else elements.push(<span key={key++}>{line}</span>);
                    }
                    if (index < lines.length - 1) elements.push(<br key={key++} />);
                });
            });
            return elements;
        } catch (e) { return newText; }
    };

    return (
        <div className="p-4 sm:p-10 font-genko flex justify-center items-center h-full w-full">
            <div className="relative bg-white shadow-xl border border-slate-200/60 flex flex-col" style={{ height: viewerHeight, minWidth: viewerMinWidth }}>
                <div className="flex-1 overflow-auto p-6 sm:p-12 pb-20 hide-scrollbar" style={{ direction: 'rtl' }}>
                    <div className="vertical-rl text-[1.1rem] sm:text-[1.25rem] text-slate-800 tracking-wide text-justify h-full w-max" style={{ lineHeight: '2.2', wordBreak: 'break-all', direction: 'ltr' }}>
                        {getDiffElements(oldText, newText)}
                    </div>
                </div>
                <div className="absolute bottom-0 left-0 w-full px-4 py-3 border-t border-slate-100 bg-slate-50/90 backdrop-blur-sm flex justify-center gap-4 text-xs sm:text-sm font-sans tracking-wider text-slate-600">
                    <span className="flex items-center gap-1 sm:gap-2"><div className="w-3 h-3 sm:w-4 sm:h-4 bg-blue-200 rounded-sm border border-blue-300 shadow-sm"></div> <Rb t="児童" r="じどう"/>が<Rb t="修正" r="しゅうせい"/>・<Rb t="追加" r="ついか"/></span>
                    <span className="flex items-center gap-1 sm:gap-2"><div className="w-3 h-3 sm:w-4 sm:h-4 bg-rose-200 rounded-sm border border-rose-300 shadow-sm"></div> <Rb t="児童" r="じどう"/>が<Rb t="削除" r="さくじょ"/></span>
                </div>
            </div>
        </div>
    );
};

const ScalableWrapper = ({ children, externalScrollRatio }) => {
  const wrapperRef = useRef(null);
  const containerRef = useRef(null); 
  const contentRef = useRef(null);
  const [scale, setScale] = useState(1); const [dims, setDims] = useState({ w: 0, h: 0 });

  useEffect(() => {
    let reqId; let timeoutId;
    const updateScale = () => {
      if (!containerRef.current || !contentRef.current) return;
      // コンテナのpaddingはブレークポイントで変わる（p-2 / sm:p-6）ため実測する
      const cs = window.getComputedStyle(containerRef.current);
      const padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
      const availableH = containerRef.current.clientHeight - padY;
      const firstChild = contentRef.current.firstElementChild;
      if (!firstChild) return;
      const originalW = firstChild.offsetWidth; const originalH = firstChild.offsetHeight;

      if (originalH > 10 && availableH > 10) {
        let s = availableH / originalH;
        if (s > 1.2) s = 1.2; if (s < 0.1) s = 0.1;
        setDims(prev => (prev.w !== originalW || prev.h !== originalH) ? { w: originalW, h: originalH } : prev);
        setScale(s);
      }
    };
    const observer = new ResizeObserver(() => { reqId = requestAnimationFrame(updateScale); });
    if (containerRef.current) observer.observe(containerRef.current);
    if (contentRef.current && contentRef.current.firstElementChild) observer.observe(contentRef.current.firstElementChild);

    updateScale(); timeoutId = setTimeout(updateScale, 100);
    return () => { observer.disconnect(); cancelAnimationFrame(reqId); clearTimeout(timeoutId); };
  }, [children]);

  useEffect(() => {
      if (externalScrollRatio !== undefined && containerRef.current && dims.w > 0) {
          const c = containerRef.current;
          const maxScroll = c.scrollWidth - c.clientWidth;
          if (maxScroll > 0) c.scrollLeft = - (maxScroll * externalScrollRatio);
      }
  }, [externalScrollRatio, dims.w, scale]);

  useEffect(() => {
    const wrapper = wrapperRef.current; const container = containerRef.current;
    if (!wrapper || !container) return;
    const handleWheel = (e) => {
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && !e.ctrlKey && !e.shiftKey && !e.altKey) {
        e.preventDefault(); 
        if (typeof container.scrollBy === 'function') container.scrollBy({ left: -e.deltaY, behavior: 'auto' });
        else container.scrollLeft -= e.deltaY;
      }
    };
    wrapper.addEventListener('wheel', handleWheel, { passive: false });
    return () => wrapper.removeEventListener('wheel', handleWheel);
  }, []);

  return (
    <div ref={wrapperRef} className="absolute inset-0 bg-slate-100/50 overflow-hidden">
      <div ref={containerRef} className="w-full h-full overflow-auto relative hide-scrollbar p-2 sm:p-6 scroll-smooth" style={{ direction: 'rtl' }}>
        <div style={{ direction: 'ltr' }} className="flex-shrink-0 w-max h-max mx-auto">
          <div style={{ width: dims.w > 0 ? dims.w * scale : '100%', height: dims.h > 0 ? dims.h * scale : '100%', minHeight: '100%', position: 'relative' }}>
            <div ref={contentRef} style={{ transform: `scale(${scale})`, transformOrigin: 'top right', position: 'absolute', top: 0, right: 0 }} className="shadow-2xl rounded-sm inline-block">
              {children}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

/* keepOpen … 窓の外をさわっても閉じない（読んでいる途中や、たしかめている途中のものが、さわっただけで消えないように） */
const Modal = ({ isOpen, onClose, title, children, maxWidth = 'max-w-2xl', keepOpen = false }) => {
  useEffect(() => {
    const handleEsc = (e) => { if (e.key === 'Escape') onClose(); };
    if (isOpen) window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [isOpen, onClose]);
  if (!isOpen) return null;
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-2 sm:p-4 no-print transition-opacity" onMouseDown={keepOpen ? undefined : onClose}>
      <div className={`bg-white rounded-2xl shadow-2xl w-full ${maxWidth} flex flex-col max-h-[95vh] overflow-hidden transform transition-all animate-modal ring-1 ring-slate-900/5`} onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex justify-between items-center p-4 sm:p-5 border-b border-slate-100 bg-slate-50/50 shrink-0">
          <h3 className="font-bold text-lg text-slate-800 pt-3 leading-loose">{title}</h3>
          <button onClick={onClose} aria-label="閉じる" className="min-w-[44px] min-h-[44px] -my-1 -mr-2 hover:bg-slate-200 rounded-full text-slate-500 transition-all active:scale-90"><i className="bi bi-x-lg text-[20px]"></i></button>
        </div>
        <div className="flex-1 overflow-auto p-4 sm:p-5">{children}</div>
      </div>
    </div>
  );
};

/* 入力欄の高さを、中の文の行数に合わせる（狭い画面で、コメントの終わりが隠れないように） */
const fitHeight = (el) => { if (el) { el.style.height = 'auto'; el.style.height = `${el.scrollHeight + 2}px`; } };

const AiProgress = ({ value, text }) => (
    <div role="status" aria-live="polite">
        <div className="h-3 rounded-full bg-slate-200 overflow-hidden" aria-hidden="true"><div className="h-full bg-amber-500 transition-all" style={{ width: `${Math.round(Math.min(1, value || 0) * 100)}%` }}></div></div>
        <p className="mt-2 text-sm font-bold text-slate-700">{text}</p>
    </div>
);

/* AI の部品を、この端末に取りこむ・消す。先生用設定と、はじめて AI添削を押したときの両方で使う */
const AiPreparePanel = ({ onReady, showToast }) => {
    const [st, setSt] = useState(null);
    const [run, setRun] = useState(null);
    const [error, setError] = useState('');
    const job = useRef(null);
    useEffect(() => {
        let alive = true;
        AI.status().then(r => { if (alive) setSt(r); }).catch(e => { if (alive) setError(e.message); });
        // 閉じたら取りこみも止める。そろった分は端末に残るので、次は続きから始まる
        return () => { alive = false; if (job.current) job.current.stop(); };
    }, []);
    const start = async () => {
        setError(''); setRun({ value: (st?.have || 0) / (st?.total || 1), text: 'はじめています' });
        // 空きが減ったときに、ブラウザが部品をかってに消さないようにお願いしておく（断られても、そのまま使える）
        if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
        const j = AI.prepare((value, text) => { if (job.current === j) setRun({ value, text }); });
        job.current = j;
        const sleepOk = keepAwake();
        try { const r = await j.promise; job.current = null; setRun(null); setSt(r); if (onReady) onReady(); }
        catch (e) { job.current = null; setRun(null); if (e.message !== AI_STOPPED) setError(e.message); AI.status().then(setSt).catch(() => {}); }
        finally { sleepOk(); }
    };
    const remove = async () => { try { setSt(await AI.remove()); showToast('AI の部品を、この端末から消しました', 'success'); } catch (e) { setError(e.message); } };
    return (
        <div className="space-y-3">
            <p className="text-sm text-slate-600 leading-relaxed">
                AI は<b>この端末の中だけ</b>で動きます。作文は外へ送りません。APIキーも、回数の上限も、料金もありません。
                はじめに 1 回だけ、AI の部品{st && st.total ? `（${formatMB(st.total)}）` : ''}を取りこみます。そのあとは、ネットにつながなくても使えます。
            </p>
            {st && st.unsupported && <p className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-sm font-bold text-amber-900">このブラウザでは AI を動かせません。Chrome・Edge・Safari などを新しくするか、シークレットではない、ふつうのウィンドウで開き直してください。</p>}
            {error && <p role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-sm font-bold text-rose-700">{error}</p>}
            {run ? (
                <>
                    <AiProgress value={run.value} text={`取りこんでいます…　${run.text}`} />
                    <button onClick={() => job.current && job.current.stop()} className="w-full min-h-[44px] bg-slate-200 text-slate-700 font-bold rounded-xl hover:bg-slate-300 transition-all active:scale-95">やめる</button>
                </>
            ) : st && st.ready ? (
                <div className="flex flex-wrap items-center gap-3">
                    <span className="text-sm font-bold text-emerald-700"><i className="bi bi-check-circle-fill mr-1"></i>準備ずみです</span>
                    <button onClick={remove} className="min-h-[44px] px-3 text-sm font-bold text-rose-600 hover:text-rose-700 underline">この端末から消す</button>
                </div>
            ) : (
                <button onClick={start} disabled={!st || st.unsupported} className="w-full min-h-[44px] py-2 bg-amber-700 text-white font-bold rounded-xl hover:bg-amber-800 transition-all active:scale-95 shadow-sm disabled:bg-slate-300 disabled:cursor-not-allowed">{st && st.have ? '続きから準備する' : 'AI を準備する'}</button>
            )}
            <p className="text-xs text-slate-500 leading-relaxed">
                Google の Gemma と、SB Intuitions の日本語モデルをもとに、作文添削だけに絞って作り直した小さな AI です。
                <a href="./ai/NOTICE.txt" target="_blank" rel="noopener" className="underline text-blue-700">もとにしたものと利用条件</a>
            </p>
        </div>
    );
};

const AI_KINDS = { fix: ['なおす', 'bg-rose-100 text-rose-700'], look: ['読み直す', 'bg-violet-100 text-violet-800'], form: ['きまり', 'bg-amber-100 text-amber-800'], ask: ['問いかけ', 'bg-blue-100 text-blue-700'] };

/* AI の提案を先生がたしかめて、つけるものだけを選ぶ。「つける」を押すまで児童には届かない */
const AiReviewModal = ({ entry, position, total, onApply, onSkip, onClose }) => {
    const [rows, setRows] = useState(entry.items);
    // 「つける」を 2 回押してしまっても、つぎの児童の分まで送らないように、出てすぐは押せない
    const [open, setOpen] = useState(false);
    useEffect(() => { const t = setTimeout(() => setOpen(true), 700); return () => clearTimeout(t); }, []);
    const text = entry.draft.content || '';
    const chosen = rows.filter(r => r.on && r.comment.trim());
    const change = (i, v) => setRows(rs => rs.map((r, k) => k === i ? { ...r, ...v } : r));
    return (
        <Modal isOpen={true} onClose={onClose} keepOpen title={<><i className="bi bi-magic text-amber-600 mr-2"></i>AIの提案をたしかめる{total > 1 && <span className="ml-2 text-sm text-slate-500">{position} / {total}</span>}</>}>
            <div className="space-y-3">
                <p className="font-bold text-slate-800">{entry.draft.name}　「{entry.draft.title}」</p>
                <p className="text-sm text-slate-600 leading-relaxed">AI はまちがえることがあります。つけるものだけに印を入れてください（AI に自信のないものは、はじめは印が入っていません）。コメントは、ここで書き直せます。<b>下の「つける」を押すまで、児童には届きません。</b></p>
                <ul className="space-y-2">
                    {rows.map((r, i) => {
                        const [label, color] = AI_KINDS[r.kind] || AI_KINDS.fix;
                        return (
                            <li key={i} className={`flex gap-1 sm:gap-2 p-2 rounded-xl border ${r.on ? 'border-amber-300 bg-amber-50/50' : 'border-slate-200 bg-slate-50'}`}>
                                <label className="shrink-0 w-11 h-11 flex items-center justify-center cursor-pointer">
                                    <input type="checkbox" checked={r.on} onChange={e => change(i, { on: e.target.checked })} aria-label={`「${text.slice(r.start, r.end)}」への提案をつける`} className="w-6 h-6 accent-amber-600 cursor-pointer" />
                                </label>
                                <div className="flex-1 min-w-0">
                                    <p className="text-sm text-slate-600 leading-relaxed mb-1">
                                        <span className={`inline-block mr-2 px-2 py-0.5 rounded-full text-xs font-bold ${color}`}>{label}</span>
                                        {r.start > 12 ? '…' : ''}{text.slice(Math.max(0, r.start - 12), r.start).replace(/\n/g, ' ')}<mark className="bg-rose-100 text-rose-800 font-bold rounded px-0.5">{text.slice(r.start, r.end)}</mark>{text.slice(r.end, r.end + 12).replace(/\n/g, ' ')}{r.end + 12 < text.length ? '…' : ''}
                                    </p>
                                    <textarea ref={fitHeight} value={r.comment} onChange={e => change(i, { comment: e.target.value })} rows={2} aria-label="児童に見せるコメント" className="w-full p-2 bg-white border border-slate-300 rounded-lg text-slate-800 leading-relaxed outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-100 resize-y"></textarea>
                                    {/* 問いかけは、同じ場面のほかの候補に取りかえられる。書き直した言葉も、ひと回りすると戻ってくる */}
                                    {r.others && r.others.length > 0 && (
                                        <button onClick={() => change(i, { comment: r.others[0], others: [...r.others.slice(1), r.comment].filter(Boolean) })} className="min-h-[44px] px-2 text-sm font-bold text-blue-700 hover:text-blue-800 underline"><i className="bi bi-arrow-repeat mr-1"></i>べつの問いかけにする</button>
                                    )}
                                </div>
                            </li>
                        );
                    })}
                </ul>
                <div className="sticky -bottom-4 sm:-bottom-5 -mx-4 sm:-mx-5 px-4 sm:px-5 py-3 bg-white border-t border-slate-200 flex gap-3">
                    <button onClick={onSkip} disabled={!open} className="flex-1 min-h-[44px] bg-slate-200 text-slate-700 font-bold rounded-xl hover:bg-slate-300 transition-all active:scale-95">{position < total ? 'つけずに次へ' : 'つけない'}</button>
                    <button onClick={() => onApply(chosen)} disabled={!open || chosen.length === 0} className="flex-1 min-h-[44px] bg-rose-600 text-white font-bold rounded-xl hover:bg-rose-700 transition-all active:scale-95 shadow-sm disabled:bg-slate-300 disabled:cursor-not-allowed">{chosen.length}件をつける{position < total ? '（次へ）' : ''}</button>
                </div>
            </div>
        </Modal>
    );
};

const ConnectModal = ({ isOpen, onClose, onConnect }) => {
    // 打った文字はその場で整える（小文字→大文字、「-」やスペースは無視）。
    // 児童が黒板の写しを見ながら打つので、区切りを入れても入れなくても通るようにする。
    const [code, setCode] = useState('');
    const isReady = code.length === ROOM_CODE_LENGTH;
    const submit = () => { if (isReady) { onConnect(code); onClose(); } };
    useEffect(() => { if (isOpen) setCode(''); }, [isOpen]);
    if (!isOpen) return null;
    return (
        <Modal isOpen={isOpen} onClose={onClose} title={<><i className="bi bi-link-45deg text-blue-500 mr-2"></i><Rb t="先生" r="せんせい"/>と<Rb t="接続" r="せつぞく"/></>} maxWidth="max-w-sm">
            <div className="p-2 text-center">
                <p className="mb-4 text-slate-600 font-bold leading-[2.5] pt-2">
                    <Rb t="先生" r="せんせい"/>の<Rb t="画面" r="がめん"/>に<Rb t="表示" r="ひょうじ"/>されている<br/>
                    あいことば（{ROOM_CODE_LENGTH}<Rb t="文字" r="もじ"/>）を<Rb t="入力" r="にゅうりょく"/>してください
                </p>
                <input type="text" inputMode="text" autoCapitalize="characters" autoComplete="off" spellCheck={false}
                    value={formatRoomCode(code)}
                    onChange={e=>setCode(normalizeRoomCode(e.target.value))}
                    onKeyDown={(e) => { if (e.key === 'Enter') submit(); }}
                    className="text-center text-2xl sm:text-3xl font-bold tracking-[0.2em] w-full py-4 border-2 border-blue-200 rounded-xl mb-2 outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-100 transition-all text-slate-800 bg-slate-50/50 font-mono"
                    placeholder="ABC23-KM7PQ" autoFocus />
                <p className="text-xs text-slate-500 mb-6 leading-relaxed">
                    <Rb t="小" r="ちい"/>さい<Rb t="文字" r="もじ"/>でも、まん<Rb t="中" r="なか"/>の「-」を<Rb t="入" r="い"/>れなくても だいじょうぶです。<br/>
                    <b>0とO、1とIとL は つかいません。</b>
                    （あと {Math.max(0, ROOM_CODE_LENGTH - code.length)} <Rb t="文字" r="もじ"/>）
                </p>
                <button onClick={submit} disabled={!isReady} className="w-full py-3.5 bg-blue-500 text-white text-lg font-bold rounded-xl disabled:bg-slate-300 disabled:cursor-not-allowed hover:bg-blue-600 hover:shadow-lg transition-all active:scale-95 shadow-sm"><Rb t="接続" r="せつぞく"/>する</button>
            </div>
        </Modal>
    );
};

const TeacherAuthModal = ({ isOpen, onClose, onSubmit }) => {
  const [password, setPassword] = useState('');
  const inputRef = useRef(null);
  useEffect(() => { if (isOpen) { setPassword(''); setTimeout(() => inputRef.current?.focus(), 100); } }, [isOpen]);
  if (!isOpen) return null;
  return (
    <div className="fixed inset-0 z-[110] flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4 no-print" onMouseDown={onClose}>
      <div className="bg-white rounded-[2rem] shadow-2xl w-full max-w-sm flex flex-col max-h-[95vh] overflow-y-auto transform transition-all animate-modal ring-1 ring-slate-900/5" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex justify-end p-2 absolute right-0 top-0">
           <button onClick={onClose} aria-label="閉じる" className="p-2 hover:bg-slate-100/50 rounded-full text-slate-400 transition-all active:scale-90"><i className="bi bi-x-lg text-[20px]"></i></button>
        </div>
        <div className="flex flex-col items-center pt-10 pb-4 px-6 bg-gradient-to-b from-rose-50/50 to-white">
          <div className="w-16 h-16 bg-white rounded-full shadow-sm flex items-center justify-center text-rose-500 mb-4 border border-rose-100 ring-4 ring-rose-50/50">
            <i className="bi bi-shield-lock text-[32px]"></i>
          </div>
          <h3 className="font-bold text-xl text-slate-800 tracking-wide mt-2 pt-4 leading-loose"><Rb t="先生用" r="せんせいよう"/>ログイン</h3>
        </div>
        <div className="p-6 pt-2 text-center">
          <p className="text-sm text-slate-500 mb-4 font-bold">※設定画面で決めたパスワードを入力<br/>（初期設定はパスワードなしで入れます）</p>
          <input ref={inputRef} type="password" value={password} onChange={(e) => setPassword(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && onSubmit(password)} placeholder="••••••••" className="w-full px-4 py-3.5 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:bg-white focus:border-rose-400 focus:ring-2 focus:ring-rose-100 font-bold text-xl text-center tracking-[0.5em] transition-all" />
          <button onClick={() => onSubmit(password)} className="w-full mt-6 py-3.5 rounded-xl bg-gradient-to-r from-rose-500 to-rose-400 text-white font-bold text-lg hover:from-rose-600 hover:to-rose-500 hover:shadow-lg active:scale-95 transition-all shadow-md">ログインする</button>
        </div>
      </div>
    </div>
  );
};

const ToastMessage = ({ isVisible, message, type, onClose }) => {
  // messageを依存に含めないと、表示中に次のトーストが来たとき前のタイマーで即座に消えてしまう
  useEffect(() => { if (isVisible) { const t = setTimeout(onClose, 3500); return () => clearTimeout(t); } }, [isVisible, message, type, onClose]);
  if (!isVisible) return null;
  const bg = type === 'success' ? 'bg-slate-800' : type === 'error' ? 'bg-rose-600' : 'bg-blue-600';
  const iconColor = type === 'success' ? 'text-emerald-400' : 'text-white';
  return (
    <div className={`fixed bottom-10 left-1/2 z-[150] px-4 sm:px-6 pt-4 pb-3 rounded-2xl shadow-2xl text-white font-bold flex items-center gap-2 sm:gap-3 animate-toast ${bg} no-print w-max max-w-[90vw]`}>
      {type === 'error' ? <i className={`bi bi-exclamation-triangle-fill text-[16px] sm:text-[20px] ${iconColor}`}></i> : <i className={`bi bi-check-circle-fill text-[16px] sm:text-[20px] ${iconColor}`}></i>} 
      <span className="tracking-wide text-sm sm:text-base truncate">{message}</span>
    </div>
  );
};

const MiniToast = ({ isVisible, message, type, onClose }) => {
  useEffect(() => { if (isVisible) { const t = setTimeout(onClose, 2500); return () => clearTimeout(t); } }, [isVisible, message, type, onClose]);
  if (!isVisible) return null;
  return (
    <div className={`fixed bottom-6 right-6 z-[140] px-4 py-3 bg-white border ${type === 'error' ? 'border-rose-300' : 'border-slate-200'} rounded-xl shadow-lg text-slate-700 font-bold text-xs sm:text-sm flex items-center gap-2 animate-minitoast no-print max-w-[80vw]`}>
      {type === 'error' ? <i className="bi bi-x-circle-fill text-rose-500 text-base sm:text-lg"></i> : <i className="bi bi-cloud-check-fill text-blue-500 text-base sm:text-lg"></i>} 
      <span className="truncate">{message}</span>
    </div>
  );
};

const LoadingOverlay = ({ isVisible, text }) => {
  if (!isVisible) return null;
  return (
    <div className="fixed inset-0 z-[9999] flex flex-col items-center justify-center bg-white/60 backdrop-blur-sm no-print transition-all">
      <div className="relative flex flex-col items-center">
        <div className="animate-bounce z-10 bg-gradient-to-br from-blue-400 to-blue-500 text-white p-4 rounded-2xl shadow-lg border border-blue-300/50">
          <i className="bi bi-pencil-square text-[40px]"></i>
        </div>
        <div className="w-16 h-3 bg-slate-300/60 rounded-[100%] mt-2 animate-pulse"></div>
      </div>
      <div className="mt-6 font-bold text-slate-700 bg-white/90 px-6 pt-3 pb-2 rounded-2xl shadow-sm border border-slate-100 tracking-wide text-center whitespace-pre-line">{text || 'しょりちゅう...'}</div>
    </div>
  );
};

const PrintGenkoView = ({ draft, settings }) => {
    if (!draft) return null;
    const lines = parseGenkoPaper(draft.title, draft.class, draft.name, draft.content, settings);
    const { charsPerLine } = settings;
    const linesPerPage = charsPerLine === 20 ? 20 : 16;
    const halfLines = linesPerPage / 2;
    const pageCount = Math.ceil(lines.length / linesPerPage) || 1;
    const fontSize = charsPerLine === 20 ? '16pt' : '20pt';

    const pages = Array.from({ length: pageCount }, (_, i) => lines.slice(i * linesPerPage, (i + 1) * linesPerPage));
    const shortTitle = (draft.title || '無題').substring(0, 10);

    return (
        <div className="print-only font-genko">
            {pages.map((pageLines, pIndex) => {
                const rightGrid = pageLines.slice(0, halfLines);
                const leftGrid = pageLines.slice(halfLines, linesPerPage);
                while(rightGrid.length < halfLines) rightGrid.push(Array(charsPerLine).fill({c:'', idx:null}));
                while(leftGrid.length < halfLines) leftGrid.push(Array(charsPerLine).fill({c:'', idx:null}));

                return (
                    <div key={pIndex} className="print-page">
                        <div className="print-layout-grid">
                            <div className="print-half-grid left-side">
                                {leftGrid.map((line, lIdx) => (
                                    <div key={lIdx} className="print-line">
                                        {line.slice(0, charsPerLine).map((cell, cIdx) => (
                                            <div key={cIdx} className="print-cell" style={{ fontSize }}>
                                                {cell.c}
                                                {cIdx === charsPerLine - 1 && line.length > charsPerLine && (
                                                    <div className="hanging-chars-print">{line.slice(charsPerLine).map(d => d.c).join('')}</div>
                                                )}
                                            </div>
                                        ))}
                                    </div>
                                ))}
                            </div>
                            <div className="print-gyobi-area">
                                <div className="gyobi-content">
                                    <div className="gyobi-mark"></div>
                                    <div className="font-bold tracking-widest">{shortTitle}</div>
                                    <div className="text-[0.8em] mt-[5mm]">{pIndex + 1}</div>
                                </div>
                            </div>
                            <div className="print-half-grid right-side">
                                {rightGrid.map((line, lIdx) => (
                                    <div key={lIdx} className="print-line">
                                        {line.slice(0, charsPerLine).map((cell, cIdx) => (
                                            <div key={cIdx} className="print-cell" style={{ fontSize }}>
                                                {cell.c}
                                                {cIdx === charsPerLine - 1 && line.length > charsPerLine && (
                                                    <div className="hanging-chars-print">{line.slice(charsPerLine).map(d => d.c).join('')}</div>
                                                )}
                                            </div>
                                        ))}
                                    </div>
                                ))}
                            </div>
                        </div>
                    </div>
                );
            })}
        </div>
    );
};

const usePeerCommunication = (updateTeacherDb, setSyncStatus, showToast, clientId, onSyncRequest, onReceiveReturn) => {
    const [peerId, setPeerId] = useState('');
    const [roomCode, setRoomCode] = useState('');
    const [connections, setConnections] = useState([]);
    const [hostConn, setHostConn] = useState(null);

    // 接続確立後もPeerJSのイベントハンドラが常に最新の状態・コールバックを参照できるようにする
    const cbRef = useRef({});
    cbRef.current = { updateTeacherDb, setSyncStatus, showToast, onSyncRequest, onReceiveReturn };
    const peerRef = useRef(null);

    useEffect(() => () => { if (peerRef.current) peerRef.current.destroy(); }, []);

    const destroyPeer = () => {
        if (peerRef.current) { try { peerRef.current.destroy(); } catch (e) {} peerRef.current = null; }
        setPeerId(''); setRoomCode(''); setConnections([]); setHostConn(null);
    };

    const attachHostHandlers = (newPeer) => {
        newPeer.on('connection', conn => {
            conn.on('open', () => {
                setConnections(prev => (prev.find(c => c.peer === conn.peer) ? prev : [...prev, conn]));
            });
            conn.on('data', data => {
                const parsed = typeof data === 'string' ? safeParse(data, null) : data;
                if (!parsed || typeof parsed !== 'object') return;
                if (parsed.type === 'submission') {
                    cbRef.current.updateTeacherDb(normalizeDraft(parsed.data));
                } else if (parsed.type === 'sync_request') {
                    const info = (parsed.draftsInfo && typeof parsed.draftsInfo === 'object') ? parsed.draftsInfo : {};
                    if (cbRef.current.onSyncRequest) cbRef.current.onSyncRequest(parsed.clientId, info, conn);
                }
            });
            conn.on('close', () => {
                setConnections(prev => prev.filter(c => c.peer !== conn.peer));
            });
            conn.on('error', () => {
                setConnections(prev => prev.filter(c => c.peer !== conn.peer));
            });
        });
    };

    // 10文字の接続コードなので、ほかの教室とぶつかることはまず無い。
    // それでも万一ぶつかったときのために、別のコードで自動的にやり直す
    // （以前は一度失敗すると先生が手でやり直す必要があった）。
    const createRoom = useCallback((attempt = 0) => {
        destroyPeer();
        const code = generateRoomCode();
        const newPeer = new Peer(peerIdForRoomCode(code));

        newPeer.on('open', actualId => {
            setPeerId(actualId);
            setRoomCode(code);
            cbRef.current.setSyncStatus('connected');
        });
        newPeer.on('error', (err) => {
            if (err.type === 'unavailable-id') {
                if (attempt < 5) { createRoomRef.current(attempt + 1); return; }
                cbRef.current.showToast('通信ルームを作成できませんでした。もう一度お試しください。', 'error');
            } else if (err.type === 'network' || err.type === 'server-error' || err.type === 'socket-error') {
                cbRef.current.showToast('通信サーバーに接続できませんでした。ネットワークを確認してください。', 'error');
            } else { return; }
            setPeerId(''); setRoomCode('');
            cbRef.current.setSyncStatus('offline');
        });
        attachHostHandlers(newPeer);
        peerRef.current = newPeer;
    }, []);

    const createRoomRef = useRef(createRoom);
    createRoomRef.current = createRoom;

    const connectToHost = useCallback((code, currentDraftsInfo) => {
        destroyPeer();
        setSyncStatus('connecting');
        const newPeer = new Peer();
        newPeer.on('open', (id) => {
            setPeerId(id);
            const hostId = peerIdForRoomCode(code);
            const conn = newPeer.connect(hostId, { reliable: true });

            conn.on('open', () => {
                setHostConn(conn);
                cbRef.current.setSyncStatus('connected');
                conn.send({ type: 'sync_request', clientId: clientId, draftsInfo: currentDraftsInfo });
            });
            conn.on('data', data => {
                const parsed = typeof data === 'string' ? safeParse(data, null) : data;
                if (!parsed || typeof parsed !== 'object') return;
                if (parsed.type === 'return' && cbRef.current.onReceiveReturn) {
                    cbRef.current.onReceiveReturn(normalizeDraft(parsed.data));
                }
            });
            conn.on('close', () => {
                setHostConn(null);
                cbRef.current.setSyncStatus('offline');
            });
        });
        newPeer.on('error', (err) => {
            cbRef.current.setSyncStatus('offline');
            if (err.type === 'peer-unavailable') {
                cbRef.current.showToast('せんせいが みつかりません。あいことばを かくにん してください。', 'error');
            } else {
                cbRef.current.showToast('せつぞくエラーが はっせい しました。', 'error');
            }
        });
        peerRef.current = newPeer;
    }, [clientId]);

    const sendToHost = useCallback((data) => {
        if (!hostConn || !hostConn.open) return false;
        // 元のオブジェクトを書き換えないようdataも複製する
        const payload = { ...data };
        if (payload.data) payload.data = { ...payload.data, peerId, clientId };
        try { hostConn.send(payload); } catch (e) { return false; }
        return true;
    }, [hostConn, peerId, clientId]);

    const sendToClient = useCallback((clientPeerId, data) => {
        const conn = connections.find(c => c.peer === clientPeerId);
        if (!conn || !conn.open) return false;
        try { conn.send(data); } catch (e) { return false; }
        return true;
    }, [connections]);

    return { peerId, roomCode, connections, hostConn, createRoom, connectToHost, sendToHost, sendToClient };
};

const StudentView = ({ draft, settings, updateDraft, onSave, onNew, onPrint, showToast, setSyncStatus, setLoadModalOpen }) => {
    const [selectedCor, setSelectedCor] = useState(null);
    const [isDuplicateConfirmOpen, setIsDuplicateConfirmOpen] = useState(false);
    const [scrollRatio, setScrollRatio] = useState(0);

    const [localDraft, setLocalDraft] = useState(draft);
    
    useEffect(() => {
        setLocalDraft(draft);
    }, [draft.id, draft.status, draft.correction]); 

    const isCompleted = localDraft.status === 'completed';
    const isSubmitted = localDraft.status === 'submitted';
    const isLocked = isCompleted || isSubmitted;

    const parsedCorrections = parseCorrectionData(localDraft.correction, localDraft.content);
    const hasDiff = parsedCorrections.baseText && parsedCorrections.baseText !== localDraft.content;

    useEffect(() => {
        if (isLocked) return;
        if (localDraft.content === draft.content && localDraft.title === draft.title && localDraft.name === draft.name && localDraft.class === draft.class) return;

        setSyncStatus('saving');
        const timer = setTimeout(() => {
            updateDraft(localDraft);
            onSave(false, true, localDraft); 
        }, 600);

        return () => clearTimeout(timer);
    }, [localDraft.content, localDraft.title, localDraft.class, localDraft.name]); // eslint-disable-line

    const handleEditorScroll = (e) => {
        const el = e.target;
        const maxScroll = el.scrollHeight - el.clientHeight;
        if (maxScroll > 0) setScrollRatio(el.scrollTop / maxScroll);
    };

    const executeDuplicate = () => {
        const newDraft = { id: uuid(), title: localDraft.title, class: localDraft.class, name: localDraft.name, content: localDraft.content, status: 'draft', correction: '' };
        updateDraft(newDraft);
        setLocalDraft(newDraft);
        // 内容が同じだと自動保存の差分チェックに引っかからず端末に残らないため、ここで保存する
        onSave(false, true, newDraft);
        setIsDuplicateConfirmOpen(false);
        showToast('コピーしました！あたらしく かきはじめられます。', 'success');
    };

    const handleResolveCorrection = () => {
        if (!selectedCor) return;
        let currentParsed = parseCorrectionData(localDraft.correction, localDraft.content);
        const newItems = currentParsed.items.map(c => c.id === selectedCor.id ? { ...c, status: 'resolved' } : c);
        const updatedDraft = { ...localDraft, correction: JSON.stringify({ baseText: localDraft.content, items: newItems }) };
        
        setLocalDraft(updatedDraft);
        updateDraft(updatedDraft);
        onSave(false, false, updatedDraft);

        setSelectedCor(null);
        showToast('しゅうせい かんりょうに しました', 'success');
    };

    const adjustedCorrections = useMemo(() => {
        const parsed = parseCorrectionData(draft.correction, draft.content);
        return getAdjustedCorrections(parsed.baseText, draft.content, parsed.items);
    }, [draft.correction, draft.content]);

    const handleExportFile = () => {
        const dataStr = JSON.stringify(localDraft, null, 2);
        const blob = new Blob([dataStr], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${localDraft.name || '無題'}_${localDraft.title || '作文'}.json`;
        a.click();
        URL.revokeObjectURL(url);
        showToast('バックアップファイルを ほぞん しました', 'success');
    };

    return (
        <div className="flex-1 flex flex-col lg:flex-row gap-2 lg:gap-4 p-2 lg:p-4 min-h-0 bg-slate-50 overflow-y-auto lg:overflow-hidden pb-12 lg:pb-4">
            <div className="contents lg:flex lg:flex-col lg:w-1/3 lg:min-w-[320px] lg:max-w-[450px] lg:bg-white lg:rounded-2xl lg:shadow-sm lg:border lg:border-slate-200 lg:overflow-hidden lg:ring-1 lg:ring-slate-900/5 lg:h-full">
                <div className="order-1 lg:order-none flex-1 overflow-visible lg:overflow-auto p-4 flex flex-col bg-white rounded-2xl shadow-sm border border-slate-200 ring-1 ring-slate-900/5 lg:bg-transparent lg:rounded-none lg:shadow-none lg:border-none lg:ring-0 shrink-0 lg:shrink min-h-[300px] lg:min-h-0">
                    <div className="flex justify-between items-center mb-2 sm:mb-3 shrink-0">
                        <div className="flex items-center gap-2 sm:gap-3">
                            <span className="text-xs sm:text-sm font-bold text-slate-500 pt-1 leading-normal"><Rb t="基本情報" r="きほんじょうほう"/></span>
                            {isLocked && (
                                <span className={`px-2 py-0.5 sm:px-2.5 sm:py-1 rounded text-[10px] sm:text-xs font-bold shadow-sm flex items-center gap-1 mt-1 ${isCompleted ? 'bg-emerald-100 text-emerald-700 border border-emerald-200' : 'bg-blue-100 text-blue-700 border border-blue-200'}`}>
                                    <i className="bi bi-lock-fill -mt-0.5"></i> <span className="leading-relaxed">{isCompleted ? <><Rb t="完了" r="かんりょう"/>のため<Rb t="編集不可" r="へんしゅうふか"/></> : <><Rb t="提出済" r="ていしゅつずみ"/>のため<Rb t="編集不可" r="へんしゅうふか"/></>}</span>
                                </span>
                            )}
                            {!isLocked && hasDiff && (
                                <span className="px-2 py-0.5 sm:px-2.5 sm:py-1 rounded text-[10px] sm:text-xs font-bold bg-blue-50 text-blue-700 shadow-sm border border-blue-200 flex items-center gap-1 mt-1">
                                    <i className="bi bi-info-circle -mt-0.5"></i> <span className="leading-relaxed"><Rb t="前回" r="ぜんかい"/>からの<Rb t="変更" r="へんこう"/>あり</span>
                                </span>
                            )}
                        </div>
                        <span className={`pt-1 pb-0.5 px-2 sm:px-3 rounded-full text-[10px] sm:text-xs font-bold text-white shadow-sm leading-normal ${localDraft.status==='submitted'?'bg-blue-500':localDraft.status==='completed'?'bg-emerald-500':localDraft.status==='rework'?'bg-amber-500':'bg-slate-400'}`}>
                            {localDraft.status==='submitted' ? <Rb t="提出済" r="ていしゅつずみ"/> : localDraft.status==='completed' ? <Rb t="完了" r="かんりょう"/> : localDraft.status==='rework' ? <Rb t="再提出" r="さいていしゅつ"/> : <><Rb t="下書" r="したが"/>き</>}
                        </span>
                    </div>
                    
                    <input type="text" readOnly={isLocked} placeholder="題名" value={localDraft.title} onChange={e=>setLocalDraft(prev=>({...prev, title:e.target.value}))} className={`shrink-0 w-full px-3 py-2 mb-2 border border-slate-200 rounded-xl outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100 font-bold text-base sm:text-lg transition-all ${isLocked ? 'bg-slate-100 text-slate-500 cursor-not-allowed' : 'bg-slate-50/50 hover:bg-slate-50 focus:bg-white text-slate-800'}`} />
                    <div className="flex gap-2 mb-2 shrink-0">
                        <input type="text" readOnly={isLocked} placeholder="学年・クラス" value={localDraft.class} onChange={e=>setLocalDraft(prev=>({...prev, class:e.target.value}))} className={`w-1/3 px-3 py-1.5 border border-slate-200 rounded-xl outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100 transition-all text-sm sm:text-base ${isLocked ? 'bg-slate-100 text-slate-500 cursor-not-allowed' : 'bg-slate-50/50 hover:bg-slate-50 focus:bg-white text-slate-800'}`} />
                        <input type="text" readOnly={isLocked} placeholder="名前" value={localDraft.name} onChange={e=>setLocalDraft(prev=>({...prev, name:e.target.value}))} className={`flex-1 px-3 py-1.5 border border-slate-200 rounded-xl outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100 transition-all text-sm sm:text-base ${isLocked ? 'bg-slate-100 text-slate-500 cursor-not-allowed' : 'bg-slate-50/50 hover:bg-slate-50 focus:bg-white text-slate-800'}`} />
                    </div>

                    <textarea onScroll={handleEditorScroll} readOnly={isLocked} placeholder="ここに作文を書いてください..." value={localDraft.content} onChange={e=>setLocalDraft(prev=>({...prev, content:e.target.value}))} className={`flex-1 min-h-[100px] sm:min-h-[120px] w-full border border-slate-200 rounded-xl outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100 resize-none mb-1 shadow-inner transition-all hide-scrollbar lined-textarea ${isLocked ? 'bg-slate-100 text-slate-500 cursor-not-allowed' : 'bg-blue-50/20 hover:bg-blue-50/40 focus:bg-white text-slate-800'}`} />
                    <div className="text-right text-xs sm:text-sm text-slate-500 font-bold pt-1 leading-normal shrink-0">
                        {(localDraft.content || '').replace(/\n/g, '').length} <Rb t="文字" r="もじ"/>
                    </div>
                </div>

                <div className="order-3 lg:order-none p-3 bg-slate-50 grid grid-cols-2 gap-2 shrink-0 rounded-2xl shadow-sm border border-slate-200 ring-1 ring-slate-900/5 lg:rounded-none lg:shadow-none lg:border-x-0 lg:border-b-0 lg:border-t lg:border-slate-100 lg:ring-0">
                    <button onClick={onNew} className="flex items-center justify-center gap-1 sm:gap-2 pt-3 pb-2 border border-slate-200 rounded-xl bg-white hover:bg-slate-50 font-bold text-slate-700 transition-all active:scale-95 leading-normal shadow-sm text-sm"><i className="bi bi-plus-lg text-[16px]"></i> <span><Rb t="新規" r="しんき"/></span></button>
                    <button onClick={() => setLoadModalOpen(true)} className="flex items-center justify-center gap-1 sm:gap-2 pt-3 pb-2 border border-blue-200 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 font-bold transition-all active:scale-95 leading-normal shadow-sm text-sm"><i className="bi bi-folder2-open text-[16px]"></i> <span><Rb t="開" r="ひら"/>く</span></button>
                    
                    {isCompleted ? (
                        <button onClick={() => setIsDuplicateConfirmOpen(true)} className="col-span-2 flex items-center justify-center gap-1 sm:gap-2 pt-3 pb-2 bg-emerald-500 text-white rounded-xl font-bold hover:bg-emerald-600 hover:shadow-lg transition-all active:scale-95 shadow-md leading-normal text-sm"><i className="bi bi-files text-[16px]"></i> <span>コピーして<Rb t="新" r="あたら"/>しく<Rb t="書" r="か"/>く</span></button>
                    ) : isSubmitted ? (
                        <button disabled className="col-span-2 flex items-center justify-center gap-1 sm:gap-2 pt-3 pb-2 bg-slate-300 text-white rounded-xl font-bold leading-normal cursor-not-allowed text-sm"><i className="bi bi-send-check text-[16px]"></i> <span><Rb t="提出済" r="ていしゅつずみ"/>（<Rb t="先生" r="せんせい"/>の<Rb t="確認待" r="かくにんま"/>ち）</span></button>
                    ) : (
                        <>
                            <div className="flex gap-1 col-span-1">
                                <button onClick={() => onSave(false, false, localDraft)} className="flex-1 flex items-center justify-center gap-1 sm:gap-2 pt-3 pb-2 bg-slate-800 text-white rounded-xl font-bold hover:bg-slate-700 hover:shadow-lg transition-all active:scale-95 shadow-md leading-normal text-sm"><i className="bi bi-floppy text-[16px]"></i> <span><Rb t="保存" r="ほぞん"/></span></button>
                                <button onClick={handleExportFile} className="px-2 sm:px-3 pt-3 pb-2 bg-white border border-slate-200 text-slate-600 rounded-xl hover:bg-slate-100 transition-all active:scale-95 shadow-sm" title="ファイルに書き出す" aria-label="ファイルに書き出す"><i className="bi bi-download"></i></button>
                            </div>
                            <button onClick={async () => {
                                const confirmResult = await Swal.fire({
                                    title: 'ていしゅつ しますか？',
                                    text: 'せんせいに そうしん します。かくにん されるまで なおせなくなります。',
                                    icon: 'question',
                                    showCancelButton: true,
                                    confirmButtonColor: '#2563eb',
                                    cancelButtonColor: '#94a3b8',
                                    confirmButtonText: 'はい、ていしゅつします',
                                    cancelButtonText: 'キャンセル'
                                });
                                if (confirmResult.isConfirmed) onSave(true, false, localDraft);
                            }} className="flex items-center justify-center gap-1 sm:gap-2 pt-3 pb-2 bg-gradient-to-r from-blue-500 to-blue-400 text-white rounded-xl font-bold hover:from-blue-600 hover:to-blue-500 hover:shadow-lg transition-all active:scale-95 shadow-md leading-normal text-sm"><i className="bi bi-send text-[16px]"></i> <span><Rb t="提出" r="ていしゅつ"/></span></button>
                        </>
                    )}
                </div>
            </div>

            <div className="order-2 lg:order-none w-full lg:flex-1 bg-white rounded-2xl shadow-sm border border-slate-200 flex flex-col overflow-hidden relative min-w-0 ring-1 ring-slate-900/5 h-[50vh] lg:h-full shrink-0 lg:shrink">
                <div className="absolute top-2 right-2 sm:top-4 sm:right-4 z-20">
                    <button onClick={onPrint} aria-label="印刷する" title="印刷する" className="px-2 pt-2 pb-1 sm:px-3 sm:pt-3 sm:pb-1.5 rounded-lg bg-white shadow-sm border border-slate-200 text-xs sm:text-sm font-bold text-emerald-600 hover:bg-emerald-50 transition-all active:scale-95 flex items-center gap-1 leading-loose"><i className="bi bi-printer text-[14px] sm:text-[15px] -mt-1"></i><span className="hidden sm:inline"><Rb t="印刷" r="いんさつ"/></span></button>
                </div>
                <div className="flex-1 relative min-h-0 bg-slate-100/30 rounded-2xl">
                    <ScalableWrapper key={`${draft?.id || 'new'}-${settings.charsPerLine}-${settings.kinsokuMode}`} externalScrollRatio={scrollRatio}>
                        <GenkoPaper draft={draft} settings={settings} corrections={adjustedCorrections} isTeacher={false} onClickCorrection={(cor) => setSelectedCor(cor)} />
                    </ScalableWrapper>
                </div>
            </div>

            <Modal isOpen={isDuplicateConfirmOpen} onClose={() => setIsDuplicateConfirmOpen(false)} title={<><Rb t="作品" r="さくひん"/>のコピー</>} maxWidth="max-w-md">
                <div className="space-y-4">
                    <p className="text-slate-700 font-bold leading-[2.5] pt-2">
                        この<Rb t="作品" r="さくひん"/>は「<Rb t="完了" r="かんりょう"/>」しているため、そのまま<Rb t="編集" r="へんしゅう"/>することはできません。<br/><br/>
                        コピーして、<Rb t="新" r="あたら"/>しい<Rb t="作品" r="さくひん"/>として<Rb t="書" r="か"/>き<Rb t="直" r="なお"/>しますか？
                    </p>
                    <div className="flex gap-3 pt-4 border-t border-slate-100">
                        <button onClick={() => setIsDuplicateConfirmOpen(false)} className="flex-1 py-3 bg-slate-200 text-slate-700 font-bold rounded-xl hover:bg-slate-300 transition-all active:scale-95">キャンセル</button>
                        <button onClick={executeDuplicate} className="flex-1 py-3 bg-emerald-500 text-white font-bold rounded-xl hover:bg-emerald-600 transition-all active:scale-95 shadow-sm">コピーする</button>
                    </div>
                </div>
            </Modal>

            <Modal isOpen={!!selectedCor} onClose={() => setSelectedCor(null)} title={<><Rb t="先生" r="せんせい"/>からのコメント</>} maxWidth="max-w-md">
                {selectedCor && (
                    <div className="space-y-4">
                        <div className="p-4 bg-blue-50 border border-blue-200 rounded-xl text-slate-800 font-medium leading-relaxed">
                            {selectedCor.comment.replace('【AI】', '')}
                        </div>
                        {isLocked ? (
                            <button disabled className="w-full pt-5 pb-3 leading-loose bg-slate-300 text-white font-bold rounded-xl cursor-not-allowed"><Rb t="提出中" r="ていしゅつちゅう"/>のため<Rb t="変更不可" r="へんこうふか"/></button>
                        ) : (
                            <button onClick={handleResolveCorrection} className="w-full pt-5 pb-3 leading-loose bg-emerald-500 text-white font-bold rounded-xl hover:bg-emerald-600 transition-all active:scale-95 shadow-sm"><Rb t="修正完了" r="しゅうせいかんりょう"/>（<Rb t="赤線" r="あかせん"/>を<Rb t="消" r="け"/>す）</button>
                        )}
                    </div>
                )}
            </Modal>
        </div>
    );
};

// 🌟 TeacherViewのスマホ向け完全最適化
const TeacherView = ({ db, setDb, settings, updateStatus, updateDraftInDB, selectedId, setSelectedId, setGlobalPrintDrafts, showLoading, hideLoading, showToast, showMiniToast, peerId, roomCode, connections, createRoom, sendToClient }) => {
    const [checkedIds, setCheckedIds] = useState(new Set());
    const drafts = useMemo(() => db.filter(d => d.status !== 'draft'), [db]);

    const [searchQuery, setSearchQuery] = useState('');
    const [filterStatus, setFilterStatus] = useState('active');
    const [filterStartDate, setFilterStartDate] = useState('');
    const [filterEndDate, setFilterEndDate] = useState('');
    const [previewMode, setPreviewMode] = useState('genko');

    // 一覧の差分バッジ判定は JSON.parse を伴うため、行ごとに毎回実行すると重い。
    // db が変わったときだけまとめて算出する。
    const diffFlags = useMemo(() => {
        const map = {};
        drafts.forEach(d => {
            const pc = parseCorrectionData(d.correction, d.content);
            map[d.id] = !!(pc.baseText && pc.baseText !== d.content);
        });
        return map;
    }, [drafts]);
    
    // 📱 スマホ表示時にリストとプレビューを切り替えるステート
    const [isMobileListOpen, setIsMobileListOpen] = useState(true);

    const filteredDrafts = useMemo(() => {
        return drafts.filter(d => {
            if (filterStatus === 'active' && d.status === 'completed') return false;
            if (filterStatus !== 'all' && filterStatus !== 'active' && d.status !== filterStatus) return false;
            // updatedAt は "2026/8/6 12:34:56" のようにゼロ埋めされないため、
            // "2026-08-06" との文字列比較は正しく動かない。数値のtimestampで比較する。
            if (filterStartDate || filterEndDate) {
                const ts = d.updatedTimestamp || 0;
                if (!ts) return false;
                if (filterStartDate) {
                    const from = new Date(`${filterStartDate}T00:00:00`).getTime();
                    if (!Number.isNaN(from) && ts < from) return false;
                }
                if (filterEndDate) {
                    const to = new Date(`${filterEndDate}T23:59:59.999`).getTime();
                    if (!Number.isNaN(to) && ts > to) return false;
                }
            }
            if (searchQuery) {
                const q = searchQuery.toLowerCase();
                if (!(d.title?.toLowerCase().includes(q) || d.name?.toLowerCase().includes(q) || d.content?.toLowerCase().includes(q))) return false;
            }
            return true;
        })
        .sort((a, b) => (b.updatedTimestamp || 0) - (a.updatedTimestamp || 0));
    }, [drafts, filterStatus, filterStartDate, filterEndDate, searchQuery]);

    useEffect(() => {
        if (filteredDrafts.length > 0) {
            if (!selectedId || !filteredDrafts.find(d => d.id === selectedId)) setSelectedId(filteredDrafts[0].id);
        } else if (selectedId) setSelectedId(null);
    }, [filteredDrafts, selectedId, setSelectedId]);

    useEffect(() => {
        if (selectedId) {
            const d = db.find(x => x.id === selectedId);
            if (d) {
                const pc = parseCorrectionData(d.correction, d.content);
                if (pc.baseText && pc.baseText !== d.content) setPreviewMode('diff');
                else setPreviewMode('genko');
            }
        }
    }, [selectedId, db]);

    const selectedDraft = db.find(d => d.id === selectedId);
    const [correctionModal, setCorrectionModal] = useState({ isOpen: false, text: '', start: null, end: null });
    const [deleteConfirmInfo, setDeleteConfirmInfo] = useState(null);
    const [isShortcutModalOpen, setIsShortcutModalOpen] = useState(false);
    const [aiRun, setAiRun] = useState(null);                       // 読んでいるときの進みぐあい
    const [aiPrepareFor, setAiPrepareFor] = useState(null);         // 準備がすんだら読む作品
    const [aiQueue, setAiQueue] = useState({ list: [], at: 0 });    // たしかめを待っている提案
    const aiStop = useRef(null);
    const aiBusy = useRef(false);                                   // 二度押しで、同じ作品を 2 回読まないように
    useEffect(() => () => { if (aiStop.current) aiStop.current(); }, []);

    useEffect(() => {
        const handleKeyDown = (e) => {
            if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName) || e.target.isContentEditable) return;
            if (e.key === 'Escape') {
                setIsShortcutModalOpen(false); setCorrectionModal({ isOpen: false, text: '', start: null, end: null }); setDeleteConfirmInfo(null); return;
            }

            // ダイアログを開いている間は、背後の作品が操作されないようにする
            const dialogOpen = correctionModal.isOpen || !!deleteConfirmInfo || !!aiRun || !!aiPrepareFor || aiQueue.list.length > 0 || !!document.querySelector('.swal2-container');
            if (dialogOpen) return;

            if (e.key === '?') { setIsShortcutModalOpen(prev => !prev); return; }
            if (isShortcutModalOpen) return;

            const key = e.key.toLowerCase();
            if (key === 's' && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); toggleAll(); return; }
            if (key === 'p' && e.shiftKey) { e.preventDefault(); handleBulkPrint(); return; }
            if (key === 'a' && e.shiftKey) { e.preventDefault(); handleBulkAiCorrection(); return; }

            if (!selectedDraft) return;
            
            const currentIndex = filteredDrafts.findIndex(d => d.id === selectedDraft.id);
            switch(key) {
                case 'arrowup': e.preventDefault(); if (currentIndex > 0) setSelectedId(filteredDrafts[currentIndex - 1].id); break;
                case 'arrowdown': e.preventDefault(); if (currentIndex < filteredDrafts.length - 1) setSelectedId(filteredDrafts[currentIndex + 1].id); break;
                case 'c': e.preventDefault(); updateStatus(selectedDraft.id, 'completed'); break;
                case 'r': e.preventDefault(); updateStatus(selectedDraft.id, 'rework'); break;
                case 'v': e.preventDefault(); setPreviewMode(prev => prev === 'genko' ? 'diff' : 'genko'); break;
                case 'a': if (!e.shiftKey) { e.preventDefault(); handleAiCorrection(); } break;
                case 'p': if (!e.shiftKey) { e.preventDefault(); setGlobalPrintDrafts([selectedDraft]); setTimeout(()=>window.print(), 500); } break;
            }
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [selectedDraft, filteredDrafts, checkedIds, previewMode, correctionModal.isOpen, deleteConfirmInfo, isShortcutModalOpen, aiRun, aiPrepareFor, aiQueue]);

    const toggleCheck = (e, id) => {
        e.stopPropagation();
        const newSet = new Set(checkedIds);
        if (newSet.has(id)) newSet.delete(id); else newSet.add(id);
        setCheckedIds(newSet);
    };

    const visibleIds = filteredDrafts.map(d => d.id);
    const allVisibleChecked = visibleIds.length > 0 && visibleIds.every(id => checkedIds.has(id));
    const toggleAll = () => {
        const newSet = new Set(checkedIds);
        if (allVisibleChecked) visibleIds.forEach(id => newSet.delete(id)); else visibleIds.forEach(id => newSet.add(id));
        setCheckedIds(newSet);
    };

    const handleCorrectionAdded = (start, end) => {
        // 既存の添削セルを単にタップした場合はコメント閲覧（削除）モーダル側に任せる
        if (start === end && adjustedCorrections.some(c => start >= c.start && start < c.end)) return;
        setCorrectionModal({ isOpen: true, text: '', start, end });
    };

    const handleSaveCorrection = () => {
        if (!selectedDraft || !correctionModal.text.trim()) return;
        const { start, end } = correctionModal;
        const displayStart = start;
        const displayEnd = end + 1;
        const currentContent = selectedDraft.content || '';
        let parsedCorrections = parseCorrectionData(selectedDraft.correction, currentContent);
        const currentItems = getAdjustedCorrections(parsedCorrections.baseText, currentContent, parsedCorrections.items);
        const originalText = currentContent.substring(displayStart, displayEnd);
        currentItems.push({ id: uuid(), start: displayStart, end: displayEnd, comment: correctionModal.text, originalText, status: 'active' });
        
        const updatedDraft = { ...selectedDraft, correction: JSON.stringify({ baseText: currentContent, items: currentItems }), updatedAt: new Date().toLocaleString('ja-JP'), updatedTimestamp: Date.now() };
        
        updateDraftInDB(updatedDraft);
        setCorrectionModal({ isOpen: false, text: '', start:null, end:null });
        showMiniToast('添削を保存しました', 'success');

        if (updatedDraft.peerId) {
            sendToClient(updatedDraft.peerId, { type: 'return', data: updatedDraft });
        }
    };

    const executeDeleteCorrection = () => {
        if (!deleteConfirmInfo) return;
        const currentContent = selectedDraft.content || '';
        let parsedCorrections = parseCorrectionData(selectedDraft.correction, currentContent);
        let currentItems = getAdjustedCorrections(parsedCorrections.baseText, currentContent, parsedCorrections.items);
        const newItems = currentItems.filter(c => c.id !== deleteConfirmInfo.id);
        
        const updatedDraft = { ...selectedDraft, correction: JSON.stringify({ baseText: currentContent, items: newItems }), updatedAt: new Date().toLocaleString('ja-JP'), updatedTimestamp: Date.now() };
        
        updateDraftInDB(updatedDraft);
        setDeleteConfirmInfo(null);
        showMiniToast('添削を削除しました', 'success');
        
        if (updatedDraft.peerId) sendToClient(updatedDraft.peerId, { type: 'return', data: updatedDraft });
    };

    /* AI添削の流れ： 準備がまだなら準備 → 1 作品ずつ読む → 先生がたしかめて選ぶ → 児童へ届く */
    const runAi = async (targets) => {
        if (aiBusy.current || targets.length === 0) return;
        aiBusy.current = true;
        const results = [], failed = [];
        let stopped = false, message = '', sleepOk = () => {}, inRow = 0;
        try {
            const st = await AI.status();
            if (!st.ready) { setAiPrepareFor(targets); return; }
            sleepOk = keepAwake();
            const began = performance.now();
            for (let i = 0; i < targets.length && !stopped; i++) {
                const d = targets[i];
                // 2 人目からは、ここまでの速さから残り時間を出す
                const left = i ? `（のこり 約${Math.ceil((performance.now() - began) / i * (targets.length - i) / 60000)}分）` : '';
                const label = targets.length > 1 ? `${i + 1} / ${targets.length}${left}　${d.name || ''}` : (d.title || '');
                setAiRun({ value: 0, text: 'AI を起こしています', label });
                // 名前は渡さない。学年を読むための学級と、題名・本文だけ
                const job = AI.review({ title: d.title || '', klass: d.class || '', content: d.content || '' }, (value, text) => setAiRun({ value, text, label }));
                aiStop.current = () => { stopped = true; job.stop(); };
                let items;
                try { items = await job.promise; inRow = 0; } catch (e) {
                    // 1 人分が読めなくても、残りの人はつづける。2 人つづけてだめなら端末のほうの問題なので、そこでやめる
                    if (!stopped) { failed.push(d.name || d.title || '名前なし'); message = e.message; }
                    if (stopped || ++inRow > 1) break;
                    continue;
                }
                const pc = parseCorrectionData(d.correction, d.content);
                const already = getAdjustedCorrections(pc.baseText, d.content || '', pc.items);
                const fresh = items.filter(x => !already.some(c => c.start < x.end && x.start < c.end && (c.comment || '').replace('【AI】', '') === x.comment));
                results.push({ draft: d, items: fresh });
            }
        } catch (e) { if (!stopped) message = e.message; }
        finally { aiStop.current = null; aiBusy.current = false; sleepOk(); setAiRun(null); }
        const found = results.filter(r => r.items.length > 0);
        if (failed.length && targets.length > 1) Swal.fire({
            title: '読めなかった作品があります', icon: 'warning', confirmButtonColor: '#b45309',
            text: `${failed.slice(0, 5).join('、')}${failed.length > 5 ? ` ほか${failed.length - 5}人` : ''}：${message}${inRow > 1 ? '　ここで止めたので、このあとの作品は読んでいません。' : ''}`
        });
        else if (message) showToast(message, 'error');
        else if (stopped) showMiniToast('AI添削をやめました', 'info');
        else if (found.length === 0) showToast('AI の提案はありませんでした', 'success');
        setAiQueue({ list: found, at: 0 });
    };

    const closeAi = async () => {
        const left = aiQueue.list.length - aiQueue.at;
        if (left > 1) {
            const answer = await Swal.fire({
                title: 'たしかめを終わりますか？',
                text: `まだ見ていない提案が ${left} 人分あります。閉じると消えます。もう一度 AI に読ませれば、また出せます。`,
                icon: 'question', showCancelButton: true, confirmButtonColor: '#b45309', cancelButtonColor: '#64748b', confirmButtonText: '終わる', cancelButtonText: 'つづける'
            });
            if (!answer.isConfirmed) return;
        }
        setAiQueue({ list: [], at: 0 });
    };
    const nextAi = () => setAiQueue(q => q.at + 1 < q.list.length ? { ...q, at: q.at + 1 } : { list: [], at: 0 });

    const applyAiItems = (entry, chosen) => {
        // たしかめている間に児童が書き直して出し直すことがあるので、いまの本文に合わせてからつける
        const d = db.find(x => x.id === entry.draft.id);
        if (!d) { showToast('この作品は見つかりませんでした', 'error'); nextAi(); return; }
        const before = entry.draft.content || '', currentContent = d.content || '';
        const pc = parseCorrectionData(d.correction, currentContent);
        const currentItems = getAdjustedCorrections(pc.baseText, currentContent, pc.items);
        const moved = getAdjustedCorrections(before, currentContent, chosen.map(x => ({ id: uuid(), start: x.start, end: x.end, comment: '【AI】' + x.comment.trim(), originalText: before.slice(x.start, x.end), status: 'active' })));
        // 書き直して、もう言葉が変わっているところには、つけない
        const added = moved.filter(c => c.end > c.start && currentContent.slice(c.start, c.end) === c.originalText);
        const note = moved.length > added.length ? `児童が書き直したところの${moved.length - added.length}件は、つけませんでした` : '';
        if (added.length === 0) { showToast(note, 'info'); nextAi(); return; }
        const updatedDraft = { ...d, correction: JSON.stringify({ baseText: currentContent, items: [...currentItems, ...added] }), updatedAt: new Date().toLocaleString('ja-JP'), updatedTimestamp: Date.now() };
        updateDraftInDB(updatedDraft);
        if (updatedDraft.peerId) sendToClient(updatedDraft.peerId, { type: 'return', data: updatedDraft });
        showToast(`${added.length}件のAI提案をつけました${note ? `（${note}）` : ''}`, 'success');
        nextAi();
    };

    const handleAiCorrection = () => { if (selectedDraft) runAi([selectedDraft]); };

    const handleBulkAiCorrection = async () => {
        if (checkedIds.size === 0) return showToast('一括添削する作品にチェックを入れてください', 'error');
        const targets = drafts.filter(d => checkedIds.has(d.id));
        const confirmResult = await Swal.fire({
            title: '一括AI添削の実行',
            text: `選択した ${targets.length} 件の作品を、AI が順番に読みます。読み終わったら、提案を1件ずつたしかめて、つけるものを選べます。`,
            icon: 'question',
            showCancelButton: true,
            confirmButtonColor: '#b45309',
            cancelButtonColor: '#64748b',
            confirmButtonText: '実行する',
            cancelButtonText: 'キャンセル'
        });
        if (confirmResult.isConfirmed) runAi(targets);
    };

    const handleBulkComplete = async () => {
        if (checkedIds.size === 0) return;

        const confirmResult = await Swal.fire({
            title: '一括完了',
            text: `選択した ${checkedIds.size} 件を「完了」にしますか？`,
            icon: 'question',
            showCancelButton: true,
            confirmButtonColor: '#10b981',
            cancelButtonColor: '#94a3b8',
            confirmButtonText: '完了にする',
            cancelButtonText: 'キャンセル'
        });
        if (!confirmResult.isConfirmed) return;

        Array.from(checkedIds).forEach(id => {
            const d = drafts.find(x => x.id === id);
            if (d) {
                const newD = { ...d, status: 'completed', updatedAt: new Date().toLocaleString('ja-JP'), updatedTimestamp: Date.now() };
                updateDraftInDB(newD);
                if (newD.peerId) sendToClient(newD.peerId, { type: 'return', data: newD });
            }
        });
        
        setCheckedIds(new Set());
        showMiniToast(`一括で完了にしました`, 'success');
    };

    const handleBulkPrint = () => {
        if (checkedIds.size === 0) return showToast('印刷する作品を選択してください', 'error');
        const printTargets = drafts.filter(d => checkedIds.has(d.id));
        setGlobalPrintDrafts(printTargets);
        setTimeout(() => window.print(), 500);
    };

    const handleExportIndividual = () => {
        if (!selectedDraft) return;
        const dataStr = JSON.stringify(selectedDraft, null, 2);
        const blob = new Blob([dataStr], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${selectedDraft.name || '無題'}_添削済.json`;
        a.click();
        URL.revokeObjectURL(url);
        showToast('児童に渡すファイルを保存しました', 'success');
    };

    const adjustedCorrections = useMemo(() => {
        if (!selectedDraft) return [];
        const parsed = parseCorrectionData(selectedDraft.correction, selectedDraft.content);
        return getAdjustedCorrections(parsed.baseText, selectedDraft.content, parsed.items);
    }, [selectedDraft?.correction, selectedDraft?.content]);

    return (
        <div className="flex-1 flex flex-col lg:flex-row bg-slate-100 no-print min-h-0 overflow-hidden relative">
            {/* 🌟 リスト領域（スマホ時はトグルで表示/非表示） */}
            <div className={`w-full lg:w-[340px] border-r border-slate-200 bg-white flex-col h-full overflow-hidden shadow-sm z-10 shrink-0 lg:shrink-0 ${isMobileListOpen ? 'flex' : 'hidden lg:flex'}`}>
                <div className="p-3 lg:p-4 border-b border-slate-100 bg-rose-50/50 text-rose-800 font-bold flex items-center justify-between shrink-0">
                    <div className="flex items-center gap-2"><i className="bi bi-person-gear text-[20px] lg:text-[22px] text-rose-600"></i> 管理画面</div>
                    <div className="flex items-center gap-1">
                        <button onClick={() => setIsShortcutModalOpen(true)} className="p-1 lg:p-1.5 hover:bg-rose-100 rounded-lg transition-all active:scale-90 text-rose-500" title="ショートカット" aria-label="ショートカットの一覧"><i className="bi bi-question-circle text-[16px] lg:text-[18px]"></i></button>
                    </div>
                </div>

                <div className="p-3 lg:p-4 border-b border-slate-100 bg-slate-50 shrink-0">
                    <div className="font-bold text-slate-700 mb-2 lg:mb-3 flex items-center justify-between text-sm lg:text-base">
                        <span className="flex items-center gap-2"><i className="bi bi-broadcast text-blue-500 text-base lg:text-lg"></i> リアルタイム授業</span>
                        {peerId && <span className="text-[10px] bg-emerald-100 text-emerald-700 px-2 lg:px-2.5 py-0.5 lg:py-1 rounded-full font-bold shadow-sm border border-emerald-200">{connections.length}人 接続中</span>}
                    </div>
                    {!peerId ? (
                        <button onClick={() => createRoom()} className="w-full py-2 lg:py-2.5 bg-white border-2 border-blue-500 text-blue-600 font-bold rounded-xl hover:bg-blue-50 hover:shadow-md transition-all active:scale-95 shadow-sm flex items-center justify-center gap-2 text-sm lg:text-base">
                            <i className="bi bi-play-circle-fill text-base lg:text-lg"></i> 通信ルームを開始
                        </button>
                    ) : (
                        <div className="bg-white p-3 lg:p-4 rounded-xl border border-blue-200 text-center shadow-sm">
                            <p className="text-[10px] lg:text-xs text-slate-500 mb-1 font-bold">児童に伝えてください</p>
                            <p className="text-[8px] lg:text-[10px] text-slate-400 mb-2">児童画面の「先生と接続」から入力</p>
                            <div className="text-xl lg:text-3xl font-mono font-bold tracking-[0.12em] text-blue-600 py-2 lg:py-3 bg-blue-50 rounded-lg border border-blue-100 shadow-inner break-all">
                                {formatRoomCode(roomCode)}
                            </div>
                            {/* 黒板に書き写す前提なので、読み違えやすい字は最初から使っていない */}
                            <p className="text-[8px] lg:text-[10px] text-slate-400 mt-2 leading-relaxed">
                                大文字・小文字はどちらでも通ります。「-」は無くてもかまいません。<br/>
                                授業が終わったらページを閉じてください（あいことばは毎回新しくなります）。
                            </p>
                        </div>
                    )}
                </div>

                <div className="p-2 lg:p-3 border-b border-slate-100 bg-slate-50 flex flex-col gap-2 shrink-0">
                    <div className="relative">
                        <i className="bi bi-search absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 text-xs lg:text-sm"></i>
                        <input type="text" placeholder="キーワード (名前・題名・本文)" value={searchQuery} onChange={(e)=>setSearchQuery(e.target.value)} className="w-full pl-7 lg:pl-8 pr-2 py-1 lg:py-1.5 border border-slate-200 rounded-lg text-xs lg:text-sm focus:outline-none focus:ring-2 focus:ring-rose-100 focus:border-rose-400 transition-all bg-white" />
                    </div>
                    <div className="flex flex-col gap-2">
                        <select value={filterStatus} onChange={(e)=>setFilterStatus(e.target.value)} aria-label="状態でしぼり込む" className="w-full border border-slate-200 rounded-lg text-xs lg:text-sm py-1 lg:py-1.5 px-2 focus:outline-none focus:ring-2 focus:ring-rose-100 focus:border-rose-400 bg-white transition-all text-slate-600 cursor-pointer">
                            <option value="active">完了以外</option>
                            <option value="all">すべて表示</option>
                            <option value="submitted">提出済</option>
                            <option value="rework">再提出</option>
                            <option value="completed">完了</option>
                        </select>
                        <div className="flex items-center gap-1">
                            <input type="date" value={filterStartDate} onChange={(e)=>setFilterStartDate(e.target.value)} aria-label="提出日の開始" className="flex-1 min-w-0 border border-slate-200 rounded-lg text-[11px] lg:text-xs py-1 lg:py-1.5 px-1.5 focus:outline-none focus:ring-2 focus:ring-rose-100 focus:border-rose-400 bg-white text-slate-600" />
                            <span className="text-slate-400 text-xs shrink-0">〜</span>
                            <input type="date" value={filterEndDate} onChange={(e)=>setFilterEndDate(e.target.value)} aria-label="提出日の終了" className="flex-1 min-w-0 border border-slate-200 rounded-lg text-[11px] lg:text-xs py-1 lg:py-1.5 px-1.5 focus:outline-none focus:ring-2 focus:ring-rose-100 focus:border-rose-400 bg-white text-slate-600" />
                            <button onClick={() => { setFilterStartDate(''); setFilterEndDate(''); setSearchQuery(''); setFilterStatus('active'); }} title="しぼり込みを解除" aria-label="しぼり込みを解除" className="shrink-0 p-1 lg:p-1.5 text-slate-400 hover:text-rose-500 hover:bg-rose-50 rounded transition-colors"><i className="bi bi-x-circle text-sm"></i></button>
                        </div>
                    </div>
                </div>

                <div className="p-2 border-b border-slate-100 bg-white flex items-center gap-2 text-xs lg:text-sm shrink-0">
                    <button onClick={toggleAll} className="p-1 hover:bg-slate-100 rounded text-slate-500 transition-colors" title="表示中の作品をすべて選択" aria-label="表示中の作品をすべて選択"><i className={`bi ${allVisibleChecked ? 'bi-check-square-fill text-rose-500' : 'bi-square'}`}></i></button>
                    <span className="text-slate-600 font-medium">一括操作:</span>
                    <button onClick={handleBulkAiCorrection} disabled={checkedIds.size===0} className="ml-auto p-1 lg:p-1.5 text-amber-600 hover:bg-amber-50 rounded disabled:opacity-50 transition-colors" title="一括AI添削 (Shift + A)" aria-label="一括AI添削"><i className="bi bi-magic text-sm lg:text-base"></i></button>
                    <button onClick={handleBulkComplete} disabled={checkedIds.size===0} className="p-1 lg:p-1.5 text-emerald-600 hover:bg-emerald-50 rounded disabled:opacity-50 transition-colors" title="完了にする" aria-label="選択した作品を完了にする"><i className="bi bi-check-circle-fill text-sm lg:text-base"></i></button>
                    <button onClick={handleBulkPrint} disabled={checkedIds.size===0} className="p-1 lg:p-1.5 text-slate-600 hover:bg-slate-100 rounded disabled:opacity-50 transition-colors" title="一括印刷 (Shift + P)" aria-label="一括印刷"><i className="bi bi-printer-fill text-sm lg:text-base"></i></button>
                </div>

                <div className="flex-1 overflow-auto hide-scrollbar relative bg-slate-50/30">
                    {filteredDrafts.length === 0 && <div className="p-5 text-center text-slate-400 text-xs lg:text-sm font-bold mt-4">該当する作品がありません</div>}
                    {filteredDrafts.map(d => (
                        <div key={d.id} onClick={() => { setSelectedId(d.id); setIsMobileListOpen(false); }} className={`p-3 lg:p-4 border-b border-slate-100 cursor-pointer transition-all active:scale-[0.99] flex gap-2 lg:gap-3 ${selectedId === d.id ? 'bg-rose-50 border-l-4 border-l-rose-500 shadow-inner' : 'bg-white hover:bg-slate-50 border-l-4 border-l-transparent'}`}>
                            <div className="pt-0.5" onClick={e => toggleCheck(e, d.id)}>
                                <i className={`bi text-[16px] lg:text-[18px] ${checkedIds.has(d.id) ? 'bi-check-square-fill text-rose-500' : 'bi-square text-slate-300 transition-colors'}`}></i>
                            </div>
                            <div className="flex-1 min-w-0">
                                <div className="flex justify-between items-center mb-1 lg:mb-1.5">
                                    <span className="font-bold text-sm lg:text-base text-slate-700 truncate">{d.name}</span>
                                    <span className={`text-[8px] lg:text-[10px] px-1.5 lg:px-2 py-0.5 rounded-full font-bold text-white shadow-sm shrink-0 ${d.status === 'completed' ? 'bg-emerald-500' : d.status === 'rework' ? 'bg-amber-500' : 'bg-blue-500'}`}>
                                        {d.status === 'completed' ? '完了' : d.status === 'rework' ? '再提出' : '提出済'}
                                    </span>
                                </div>
                                <div className="flex justify-between items-center text-[10px] lg:text-xs text-slate-500">
                                    <span className="truncate">{d.title}</span>
                                    {diffFlags[d.id] && (
                                        <i className="bi bi-file-diff text-blue-500 text-xs lg:text-sm" title="差分あり"></i>
                                    )}
                                </div>
                            </div>
                        </div>
                    ))}
                </div>
            </div>

            {/* 🌟 プレビュー領域（スマホ時はトグルで表示/非表示） */}
            <div className={`w-full lg:flex-1 flex-col bg-slate-100/50 min-w-0 h-full relative shrink-0 lg:shrink ${!isMobileListOpen ? 'flex' : 'hidden lg:flex'}`}>
                {selectedDraft ? (
                    <>
                        <div className="h-14 lg:h-16 bg-white border-b border-slate-200 px-2 lg:px-6 flex items-center justify-between shadow-sm z-10 shrink-0 overflow-x-auto hide-scrollbar">
                            <div className="flex items-center min-w-0 shrink mr-2 lg:mr-4">
                                {/* 📱 スマホ用戻るボタン */}
                                <button onClick={() => setIsMobileListOpen(true)} aria-label="名簿にもどる" className="lg:hidden mr-1 p-1.5 hover:bg-slate-100 rounded-lg text-slate-500 transition-colors shrink-0">
                                    <i className="bi bi-chevron-left text-[18px]"></i>
                                </button>
                                <div className="font-bold text-sm lg:text-base text-slate-800 flex items-center gap-1.5 lg:gap-2 truncate min-w-0">
                                    <span className="text-slate-400 font-normal shrink-0 hidden sm:inline">{selectedDraft.class}</span>
                                    <span className="shrink-0">{selectedDraft.name}</span>
                                    <span className="text-slate-300 shrink-0 hidden lg:inline">|</span>
                                    <span className="truncate hidden lg:inline">{selectedDraft.title}</span>
                                </div>
                            </div>
                            
                            <div className="flex items-center gap-1.5 lg:gap-2 shrink-0 ml-auto">
                                <div className="flex bg-slate-100 p-0.5 lg:p-1 rounded-lg lg:rounded-xl border border-slate-200 mr-1 lg:mr-2 shadow-inner">
                                    <button onClick={() => setPreviewMode('genko')} className={`px-2 lg:px-3 py-1 lg:py-1.5 text-xs lg:text-sm font-bold rounded-md lg:rounded-lg transition-all flex items-center gap-1 ${previewMode === 'genko' ? 'bg-white shadow-sm text-slate-800' : 'text-slate-500 hover:text-slate-700'}`} title="原稿用紙 (V)" aria-label="原稿用紙で表示">
                                        <i className="bi bi-grid-3x3 lg:hidden"></i> <span className="hidden lg:inline">原稿</span>
                                    </button>
                                    <button onClick={() => setPreviewMode('diff')} className={`px-2 lg:px-3 py-1 lg:py-1.5 text-xs lg:text-sm font-bold rounded-md lg:rounded-lg transition-all flex items-center gap-1 ${previewMode === 'diff' ? 'bg-white shadow-sm text-blue-600' : 'text-slate-500 hover:text-slate-700'}`} title="差分 (V)" aria-label="差分で表示">
                                        <i className="bi bi-file-diff"></i> <span className="hidden lg:inline">差分</span>
                                    </button>
                                </div>

                                <button onClick={handleExportIndividual} className="px-2 lg:px-3 py-1 lg:py-1.5 rounded-lg text-xs lg:text-sm font-bold bg-white border border-slate-200 shadow-sm text-slate-600 hover:bg-slate-50 transition-all active:scale-95 flex items-center gap-1" title="ファイルとしてダウンロード" aria-label="ファイルとしてダウンロード"><i className="bi bi-download"></i></button>
                                <div className="w-px h-4 lg:h-6 bg-slate-200 mx-0.5 lg:mx-1"></div>

                                <button onClick={handleAiCorrection} className="px-2 lg:px-3 py-1 lg:py-1.5 rounded-lg text-xs lg:text-sm font-bold bg-amber-100 text-amber-700 hover:bg-amber-200 hover:shadow-sm transition-all active:scale-95 flex items-center gap-1" title="AI添削 (A)" aria-label="AI添削"><i className="bi bi-magic"></i> <span className="hidden lg:inline">AI添削</span></button>
                                <div className="w-px h-4 lg:h-6 bg-slate-200 mx-0.5 lg:mx-1"></div>
                                <button onClick={() => updateStatus(selectedDraft.id, 'rework')} className="px-2 lg:px-4 py-1 lg:py-1.5 rounded-full text-xs lg:text-sm font-bold border border-rose-500 text-rose-500 hover:bg-rose-50 hover:shadow-sm transition-all active:scale-95 flex items-center gap-1" title="再提出にする (R)" aria-label="再提出にする">
                                    <i className="bi bi-arrow-return-left lg:hidden"></i> <span className="hidden lg:inline">再提出</span>
                                </button>
                                <button onClick={() => updateStatus(selectedDraft.id, 'completed')} className="px-2 lg:px-4 py-1 lg:py-1.5 rounded-full text-xs lg:text-sm font-bold bg-emerald-500 text-white hover:bg-emerald-600 hover:shadow-md transition-all active:scale-95 flex items-center gap-1" title="完了にする (C)" aria-label="完了にする">
                                    <i className="bi bi-check-circle text-[14px] lg:text-[16px]"></i> <span className="hidden lg:inline">完了</span>
                                </button>
                            </div>
                        </div>
                        
                        <div className="flex-1 relative min-h-0 bg-slate-100/30 rounded-b-2xl">
                            {previewMode === 'genko' && (
                                <div className="absolute top-2 left-2 sm:top-4 sm:left-4 z-20 bg-white/90 backdrop-blur px-3 py-1.5 sm:px-4 sm:py-2 rounded-xl shadow-sm border border-slate-200 text-xs sm:text-sm font-bold text-slate-500 flex items-center gap-1.5 sm:gap-2 pointer-events-none">
                                    <i className="bi bi-info-circle text-rose-500 text-[16px] sm:text-[18px]"></i> 文字をドラッグして添削
                                </div>
                            )}
                            <ScalableWrapper key={`${selectedDraft.id}-${previewMode}-${settings.charsPerLine}-${settings.kinsokuMode}`}>
                                {previewMode === 'genko' ? (
                                    <GenkoPaper draft={selectedDraft} settings={settings} corrections={adjustedCorrections} isTeacher={true} onCorrectionAdded={handleCorrectionAdded} onClickCorrection={(cor) => setDeleteConfirmInfo(cor)} />
                                ) : (
                                    <DiffViewer draft={selectedDraft} settings={settings} />
                                )}
                            </ScalableWrapper>
                        </div>
                    </>
                ) : (
                    <div className="flex-1 flex flex-col items-center justify-center relative">
                        {/* 📱 スマホ用に名簿を開くボタン（未選択状態でリロードされた時用） */}
                        <button onClick={() => setIsMobileListOpen(true)} className="lg:hidden absolute top-4 left-4 px-4 py-2 bg-white rounded-full shadow-sm border border-slate-200 text-blue-500 font-bold flex items-center gap-2 active:scale-95">
                            <i className="bi bi-list text-lg"></i> 名簿を開く
                        </button>
                        <div className="text-center animate-modal mt-12 lg:mt-0">
                            <div className="w-16 h-16 sm:w-20 sm:h-20 bg-white rounded-full flex items-center justify-center shadow-sm border border-slate-200 mx-auto mb-3 sm:mb-4">
                                <i className="bi bi-journal-text text-[30px] sm:text-[40px] text-slate-300"></i>
                            </div>
                            <div className="text-slate-500 font-bold text-base sm:text-lg">リストから作品を選択してください</div>
                        </div>
                    </div>
                )}
            </div>

            <Modal isOpen={correctionModal.isOpen} onClose={() => { setCorrectionModal({isOpen:false, text:'', start:null, end:null}); }} title="添削コメントの追加" maxWidth="max-w-md">
                <div className="space-y-4">
                    <textarea autoFocus value={correctionModal.text} onChange={e => setCorrectionModal(prev => ({...prev, text: e.target.value}))} placeholder="修正指示やアドバイスを入力..." className="w-full h-32 p-4 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:bg-white focus:border-rose-400 focus:ring-4 focus:ring-rose-100 resize-none text-slate-800 transition-all"></textarea>
                    <button onClick={handleSaveCorrection} disabled={!correctionModal.text.trim()} className="w-full py-3 bg-rose-500 text-white font-bold rounded-xl hover:bg-rose-600 hover:shadow-lg transition-all active:scale-95 shadow-md disabled:bg-slate-300 disabled:cursor-not-allowed disabled:hover:shadow-none">追加する</button>
                </div>
            </Modal>

            <Modal isOpen={!!deleteConfirmInfo} onClose={() => setDeleteConfirmInfo(null)} title="添削の確認" maxWidth="max-w-md">
                <div className="space-y-4">
                    <div className="p-4 bg-blue-50 border border-blue-200 rounded-xl text-slate-800 font-medium leading-relaxed">
                        {deleteConfirmInfo?.comment.replace('【AI】', '')}
                    </div>
                    <div className="flex gap-3 pt-4">
                        <button onClick={() => setDeleteConfirmInfo(null)} className="flex-1 py-3 bg-slate-200 text-slate-700 font-bold rounded-xl hover:bg-slate-300 transition-all active:scale-95">閉じる</button>
                        <button onClick={executeDeleteCorrection} className="flex-1 py-3 bg-rose-500 text-white font-bold rounded-xl hover:bg-rose-600 transition-all active:scale-95 shadow-sm">削除する</button>
                    </div>
                </div>
            </Modal>

            <Modal keepOpen isOpen={!!aiPrepareFor} onClose={() => setAiPrepareFor(null)} title={<><i className="bi bi-magic text-amber-600 mr-2"></i>AI添削の準備（はじめの1回だけ）</>} maxWidth="max-w-md">
                <AiPreparePanel showToast={showToast} onReady={() => { const targets = aiPrepareFor; setAiPrepareFor(null); showMiniToast('AI の準備ができました', 'success'); runAi(targets || []); }} />
            </Modal>

            <Modal keepOpen isOpen={!!aiRun} onClose={() => { if (aiStop.current) aiStop.current(); }} title={<><i className="bi bi-magic text-amber-600 mr-2"></i>AI が読んでいます</>} maxWidth="max-w-md">
                {aiRun && (
                    <div className="space-y-4">
                        <p className="font-bold text-slate-800 truncate">{aiRun.label}</p>
                        <AiProgress value={aiRun.value} text={aiRun.text} />
                        <button onClick={() => { if (aiStop.current) aiStop.current(); }} className="w-full min-h-[44px] bg-slate-200 text-slate-700 font-bold rounded-xl hover:bg-slate-300 transition-all active:scale-95">やめる</button>
                    </div>
                )}
            </Modal>

            {aiQueue.list[aiQueue.at] && <AiReviewModal key={aiQueue.list[aiQueue.at].draft.id} entry={aiQueue.list[aiQueue.at]} position={aiQueue.at + 1} total={aiQueue.list.length} onApply={(chosen) => applyAiItems(aiQueue.list[aiQueue.at], chosen)} onSkip={nextAi} onClose={closeAi} />}

            <Modal isOpen={isShortcutModalOpen} onClose={() => setIsShortcutModalOpen(false)} title={<><i className="bi bi-keyboard mr-2"></i>ショートカット一覧</>} maxWidth="max-w-xl">
                <div className="space-y-2">
                    <div className="flex justify-between items-center p-3 border-b border-slate-100"><span className="text-slate-600 font-bold">児童の切り替え</span><span className="bg-slate-100 px-2 py-1 rounded text-slate-600 font-mono text-sm border border-slate-200 shadow-sm">↑ / ↓</span></div>
                    <div className="flex justify-between items-center p-3 border-b border-slate-100"><span className="text-slate-600 font-bold">表示切り替え（原稿/差分）</span><span className="bg-slate-100 px-2 py-1 rounded text-slate-600 font-mono text-sm border border-slate-200 shadow-sm">V</span></div>
                    <div className="flex justify-between items-center p-3 border-b border-slate-100"><span className="text-slate-600 font-bold">一括選択 / 解除</span><span className="bg-slate-100 px-2 py-1 rounded text-slate-600 font-mono text-sm border border-slate-200 shadow-sm">S</span></div>
                    <div className="flex justify-between items-center p-3 border-b border-slate-100"><span className="text-slate-600 font-bold">AI添削</span><span className="bg-slate-100 px-2 py-1 rounded text-slate-600 font-mono text-sm border border-slate-200 shadow-sm">A</span></div>
                    <div className="flex justify-between items-center p-3 border-b border-slate-100"><span className="text-slate-600 font-bold">一括AI添削（チェックを入れた作品）</span><span className="bg-slate-100 px-2 py-1 rounded text-slate-600 font-mono text-sm border border-slate-200 shadow-sm">Shift + A</span></div>
                    <div className="flex justify-between items-center p-3 border-b border-slate-100"><span className="text-slate-600 font-bold">印刷（選択中の作品）</span><span className="bg-slate-100 px-2 py-1 rounded text-slate-600 font-mono text-sm border border-slate-200 shadow-sm">P</span></div>
                    <div className="flex justify-between items-center p-3 border-b border-slate-100"><span className="text-slate-600 font-bold">一括印刷（チェックを入れた作品）</span><span className="bg-slate-100 px-2 py-1 rounded text-slate-600 font-mono text-sm border border-slate-200 shadow-sm">Shift + P</span></div>
                    <div className="flex justify-between items-center p-3 border-b border-slate-100"><span className="text-emerald-600 font-bold">完了にする</span><span className="bg-slate-100 px-2 py-1 rounded text-slate-600 font-mono text-sm border border-slate-200 shadow-sm">C</span></div>
                    <div className="flex justify-between items-center p-3 border-b border-slate-100"><span className="text-rose-600 font-bold">再提出にする</span><span className="bg-slate-100 px-2 py-1 rounded text-slate-600 font-mono text-sm border border-slate-200 shadow-sm">R</span></div>
                    <div className="flex justify-between items-center p-3"><span className="text-slate-600 font-bold">ショートカット一覧の表示</span><span className="bg-slate-100 px-2 py-1 rounded text-slate-600 font-mono text-sm border border-slate-200 shadow-sm">?</span></div>
                </div>
            </Modal>
        </div>
    );
};

const TeacherSettingsModal = ({ isOpen, onClose, db, setDb, showLoading, hideLoading, showToast }) => {
    // 合言葉はハッシュしか持っていないので、元の文字は入れられない。
    // 「変えるときだけ入力する」欄にする。
    const [newPassword, setNewPassword] = useState('');
    const [passwordSet, setPasswordSet] = useState(hasTeacherPassword());

    // 開き直すたびに、いまの状態を読み直す
    useEffect(() => {
        if (!isOpen) return;
        setNewPassword('');
        setPasswordSet(hasTeacherPassword());
    }, [isOpen]);

    const handleSave = async () => {
        showLoading('システム設定を保存中...');
        try {
            if (newPassword) {
                localStorage.setItem(TEACHER_PASS_HASH_KEY, await sha256Hex(newPassword));
                setPasswordSet(true);
                setNewPassword('');
            }
            showToast('設定を保存しました。', 'success');
            hideLoading();
            onClose();
        } catch (e) {
            hideLoading();
            showToast(e.message || '設定を保存できませんでした。', 'error');
        }
    };

    const handleClearPassword = () => {
        localStorage.removeItem(TEACHER_PASS_HASH_KEY);
        setPasswordSet(false);
        setNewPassword('');
        showToast('パスワードをなくしました。だれでも先生用に入れます。', 'success');
    };

    const handleClearData = async () => {
        const confirmResult = await Swal.fire({
            title: '本当にデータを全て消去しますか？',
            text: 'ローカルに保存されている児童の提出データが全て消えます。この操作は元に戻せません。',
            icon: 'warning',
            showCancelButton: true,
            confirmButtonColor: '#ef4444',
            cancelButtonColor: '#94a3b8',
            confirmButtonText: '消去する',
            cancelButtonText: 'キャンセル'
        });
        if (confirmResult.isConfirmed) {
            setDb([]);
            localStorage.removeItem(TEACHER_DB_KEY);
            showToast('全ての提出データを消去しました', 'success');
        }
    };

    return (
        <Modal isOpen={isOpen} onClose={onClose} title={<><i className="bi bi-gear-fill text-rose-500 mr-2"></i>先生用設定</>} maxWidth="max-w-md">
            <div className="space-y-6">
                <div className="bg-rose-50 p-4 rounded-xl border border-rose-100 mb-4">
                    <p className="text-sm text-rose-800 font-bold">※ この設定画面は児童には表示されません。データはお使いのブラウザにのみ保存されます。</p>
                </div>
                <div>
                    <h4 className="font-bold text-slate-700 mb-2">
                        ログインパスワードの設定
                        <span className={`ml-2 text-xs px-2 py-0.5 rounded-full font-bold ${passwordSet ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-600'}`}>
                            {passwordSet ? '設定ずみ' : 'まだ未設定'}
                        </span>
                    </h4>
                    <input type="password" value={newPassword} onChange={e=>setNewPassword(e.target.value)} autoComplete="new-password" placeholder={passwordSet ? '変えるときだけ入力してください' : '（設定しなくても入れます）'} className="w-full min-h-[44px] px-4 py-2 placeholder:text-slate-500 border border-slate-200 rounded-lg outline-none focus:border-rose-400 focus:ring-2 focus:ring-rose-100 transition-all" />
                    <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                        パスワードそのものは保存しません（元に戻せない形にして保存します）。
                        忘れたときは下の「パスワードをなくす」で設定し直してください。
                    </p>
                    {passwordSet && (
                        <button onClick={handleClearPassword} className="min-h-[44px] mt-1 text-xs font-bold text-rose-600 hover:text-rose-700 underline">
                            パスワードをなくす
                        </button>
                    )}
                </div>
                <div>
                    <h4 className="font-bold text-slate-700 mb-2">AI添削の準備</h4>
                    <AiPreparePanel showToast={showToast} />
                </div>
                <div className="pt-4 border-t border-slate-100">
                    <h4 className="font-bold text-slate-700 mb-2">データの管理</h4>
                    <button onClick={handleClearData} disabled={db.length === 0} className="w-full min-h-[44px] py-2 border-2 border-rose-500 text-rose-600 font-bold rounded-lg hover:bg-rose-50 transition-colors disabled:opacity-50 disabled:cursor-not-allowed">全データを消去する</button>
                </div>
                <div className="flex justify-end pt-2 border-t border-slate-100 mt-6">
                    <button onClick={handleSave} className="min-h-[44px] px-6 py-2 rounded-xl bg-slate-800 text-white font-bold hover:bg-slate-700 transition-all active:scale-95 shadow-sm">保存して閉じる</button>
                </div>
            </div>
        </Modal>
    );
};

function App() {
  const [mode, setMode] = useState('student'); 
  const [syncStatus, setSyncStatus] = useState('offline'); 
  
  const loadDraftList = (key) => {
      const raw = safeParse(localStorage.getItem(key), []);
      return Array.isArray(raw) ? raw.map(normalizeDraft) : [];
  };

  const [db, setDb] = useState(() => loadDraftList(TEACHER_DB_KEY));
  const [studentDb, setStudentDb] = useState(() => loadDraftList(STUDENT_DB_KEY));

  const [clientId] = useState(() => {
      let id = localStorage.getItem(CLIENT_ID_KEY);
      if (!id) { id = uuid(); localStorage.setItem(CLIENT_ID_KEY, id); }
      return id;
  });

  const [activeDraft, setActiveDraft] = useState(() => {
    const saved = localStorage.getItem(AUTOSAVE_KEY);
    return saved ? normalizeDraft(safeParse(saved, null)) : createEmptyDraft();
  });
  const [teacherSelectedId, setTeacherSelectedId] = useState(null);
  const [globalPrintDrafts, setGlobalPrintDrafts] = useState([]); 
  
  const [loading, setLoading] = useState({ isVisible: false, text: '' });
  const [toast, setToast] = useState({ isVisible: false, message: '', type: 'success' });
  const [miniToast, setMiniToast] = useState({ isVisible: false, message: '', type: 'success' });
  
  const [isLoadModalOpen, setLoadModalOpen] = useState(false);
  const [isSettingsModalOpen, setSettingsModalOpen] = useState(false);
  const [isTeacherSettingsModalOpen, setIsTeacherSettingsModalOpen] = useState(false);
  const [isTeacherAuthModalOpen, setTeacherAuthModalOpen] = useState(false);
  const [isNewConfirmOpen, setIsNewConfirmOpen] = useState(false);
  const [isConnectModalOpen, setIsConnectModalOpen] = useState(false);
  
  const [readReceipts, setReadReceipts] = useState(() => {
      const raw = safeParse(localStorage.getItem(READ_RECEIPTS_KEY), {});
      return (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
  });
  const [isNotificationModalOpen, setNotificationModalOpen] = useState(false);

  const [settings, setSettings] = useState(() => normalizeSettings(safeParse(localStorage.getItem(SETTINGS_KEY), DEFAULT_SETTINGS)));

  // 保存領域が満杯・プライベートモード等でsetItemは例外を投げうる。落とさず警告する。
  const persist = useCallback((key, value) => {
      try { localStorage.setItem(key, JSON.stringify(value)); return true; }
      catch (e) { return false; }
  }, []);

  const [storageWarned, setStorageWarned] = useState(false);
  const persistOrWarn = useCallback((key, value) => {
      if (persist(key, value) || storageWarned) return;
      setStorageWarned(true);
      setToast({ isVisible: true, message: 'この端末に保存できませんでした（保存領域がいっぱいの可能性があります）', type: 'error' });
  }, [persist, storageWarned]);

  useEffect(() => { persistOrWarn(TEACHER_DB_KEY, db); }, [db]); // eslint-disable-line
  useEffect(() => { persistOrWarn(STUDENT_DB_KEY, studentDb); }, [studentDb]); // eslint-disable-line
  useEffect(() => { persist(SETTINGS_KEY, settings); }, [settings, persist]);
  useEffect(() => { persist(AUTOSAVE_KEY, activeDraft); }, [activeDraft, persist]);

  // 印刷用DOMは毎回描画するとキー入力のたびに全ページ再構築されて重いため、印刷直前にのみ構築する
  const modeRef = useRef(mode); modeRef.current = mode;
  const activeDraftRef = useRef(activeDraft); activeDraftRef.current = activeDraft;

  // Chromebook はメモリが足りなくなるとタブを黙って破棄する。
  // 通常の自動保存は入力のたびに走っているが、破棄の直前に一度だけ呼ばれる
  // pagehide でもう一度書き切っておき、「戻ったら作文が消えていた」を防ぐ。
  // beforeunload ではなく pagehide にするのは、iOS Safari が
  // beforeunload をほぼ発火させないため。
  useEffect(() => {
      const flush = () => { persist(AUTOSAVE_KEY, activeDraftRef.current); };
      window.addEventListener('pagehide', flush);
      return () => window.removeEventListener('pagehide', flush);
  }, [persist]);
  useEffect(() => {
      const handleBeforePrint = () => {
          if (modeRef.current === 'student') {
              ReactDOM.flushSync(() => setGlobalPrintDrafts([activeDraftRef.current]));
          }
      };
      window.addEventListener('beforeprint', handleBeforePrint);
      return () => window.removeEventListener('beforeprint', handleBeforePrint);
  }, []);

  // 前の版が平文で残した APIキー・合言葉を、起動のときに片づける。
  // すでに使っている先生の端末に、そのままの文字が残り続けるのを止めるため。
  useEffect(() => { migrateLegacySecrets(); }, []);

  useEffect(() => {
      if (syncStatus === 'saving') {
          const timer = setTimeout(() => setSyncStatus('saved'), 800);
          return () => clearTimeout(timer);
      }
  }, [syncStatus]);

  const showToast = useCallback((message, type = 'success') => setToast({ isVisible: true, message, type }), []);
  const showMiniToast = useCallback((message, type = 'success') => setMiniToast({ isVisible: true, message, type }), []);
  const showLoading = useCallback((text) => setLoading({ isVisible: true, text }), []);
  const hideLoading = useCallback(() => setLoading({ isVisible: false, text: '' }), []);

  const updateDraftInDB = useCallback((updatedDraft) => {
      setDb(prev => {
          const exists = prev.find(d => d.id === updatedDraft.id);
          if (exists) return prev.map(d => d.id === updatedDraft.id ? updatedDraft : d);
          return [updatedDraft, ...prev];
      });
  }, []);

  const updateStudentDb = useCallback((draft) => {
      setStudentDb(prev => {
          const exists = prev.find(d => d.id === draft.id);
          if (exists) return prev.map(d => d.id === draft.id ? draft : d);
          return [draft, ...prev];
      });
  }, []);

  const handleSyncRequest = useCallback((clientUUID, draftsInfo, conn) => {
      const myDrafts = db.filter(d => d.clientId === clientUUID);
      let syncCount = 0;
      myDrafts.forEach(md => {
          const clientTs = draftsInfo[md.id] || 0;
          if ((md.updatedTimestamp || 0) > clientTs && RETURNED_STATUSES.includes(md.status)) {
              try { conn.send({ type: 'return', data: md }); syncCount++; } catch (e) {}
          }
      });
      if (syncCount > 0) showMiniToast(`${syncCount}件の最新データを児童に自動返却しました`, 'success');
  }, [db, showMiniToast]);

  const handleReceiveReturn = useCallback((draft) => {
      updateStudentDb(draft);
      setActiveDraft(prev => (prev.id === draft.id ? draft : prev));
      showToast('せんせいから てんさくが へんきゃく されました！', 'success');
  }, [updateStudentDb, showToast]);

  const { peerId, roomCode, connections, hostConn, createRoom, connectToHost, sendToHost, sendToClient } = usePeerCommunication(
      updateDraftInDB, setSyncStatus, showToast, clientId, handleSyncRequest, handleReceiveReturn
  );

  const handleConnectWithCode = (code) => {
      const draftsInfo = studentDb.reduce((acc, d) => { acc[d.id] = d.updatedTimestamp || 0; return acc; }, {});
      connectToHost(code, draftsInfo);
  };

  // 返却済み一覧は端末に保存済みの作品から導出する。
  // 以前はstateに積むだけだったため、再読み込みすると通知が消えていた。
  const returnedDrafts = useMemo(
      () => studentDb.filter(d => RETURNED_STATUSES.includes(d.status))
                     .sort((a, b) => (b.updatedTimestamp || 0) - (a.updatedTimestamp || 0)),
      [studentDb]
  );

  const unreadCount = useMemo(() => returnedDrafts.filter(d => readReceipts[d.id] !== (d.updatedTimestamp || d.updatedAt)).length, [returnedDrafts, readReceipts]);

  const handleSwitchMode = async (newMode) => {
    if (newMode === 'teacher') {
      if (!hasTeacherPassword()) {
          setMode('teacher'); 
          showToast('先生モードに切り替えました。設定からパスワードを設定できます。', 'success');
      } else {
          setTeacherAuthModalOpen(true);
      }
    } else { setMode(newMode); }
  };

  // 保存してあるのはハッシュだけ。入力された文字を同じ手順でハッシュにして比べる。
  const handleTeacherAuth = async (pass) => {
    const savedHash = localStorage.getItem(TEACHER_PASS_HASH_KEY);
    try {
        if (savedHash && await sha256Hex(pass) === savedHash) {
            setTeacherAuthModalOpen(false); 
            setMode('teacher'); 
            showToast('ログインしました', 'success');
        } else {
            showToast('パスワードが間違っています', 'error');
        }
    } catch (e) {
        showToast(e.message || 'パスワードを確かめられませんでした', 'error');
    }
  };

  const handleSaveDraft = (isSubmit = false, isBackground = false, specificDraft = null) => {
    const targetDraft = specificDraft || activeDraft;

    // 名前のない提出は先生側で誰の作文か分からなくなるため、提出前に必ず確認する
    if (isSubmit && !(targetDraft.name || '').trim()) {
        showToast('なまえを かいてから ていしゅつ してください', 'error');
        return;
    }

    const now = new Date();
    const draftToSend = {
        ...targetDraft,
        status: isSubmit ? 'submitted' : targetDraft.status,
        updatedAt: now.toLocaleString('ja-JP'),
        updatedTimestamp: now.getTime(),
        clientId: clientId
    };

    const p2pSent = sendToHost({ type: 'submission', data: draftToSend });

    // 未接続のまま提出すると、送信されていないのに編集ロックされてしまうため保存前に中断する
    if (isSubmit && !p2pSent) {
        showToast('せんせいと せつぞく されていないため ていしゅつ できません', 'error');
        return;
    }

    updateStudentDb(draftToSend);
    if (!specificDraft || specificDraft.id === activeDraft.id) setActiveDraft(draftToSend);

    if (!isBackground) {
        if (isSubmit) {
            showToast('せんせいに ていしゅつ しました！', 'success');
        } else {
            showToast(p2pSent ? 'せんせいと どうきし、たんまつにも ほぞん しました' : 'たんまつに ほぞん しました', 'success');
        }
    }
  };

  const updateTeacherStatus = (id, newStatus) => {
    const targetDraft = db.find(d => d.id === id); if (!targetDraft) return;
    const dataToSave = { ...targetDraft, status: newStatus, updatedAt: new Date().toLocaleString('ja-JP'), updatedTimestamp: Date.now() };
    updateDraftInDB(dataToSave);
    showMiniToast(`ステータスを「${newStatus === 'completed' ? '完了' : '再提出'}」にしました`);
    if (dataToSave.peerId) sendToClient(dataToSave.peerId, { type: 'return', data: dataToSave });
  };

  const handleNewDraft = () => {
    if (activeDraft.content || activeDraft.title) setIsNewConfirmOpen(true);
    else executeNewDraft();
  };

  const executeNewDraft = () => {
    // 学年・クラス・名前は毎回入力し直す手間が大きいので引き継ぐ
    setActiveDraft({ ...createEmptyDraft(), class: activeDraft.class, name: activeDraft.name });
    setIsNewConfirmOpen(false);
  };

  const handleStudentPrint = () => {
      setGlobalPrintDrafts([activeDraft]);
      setTimeout(() => window.print(), 300);
  };

  const handleSettingsClick = () => {
      if (mode === 'teacher') setIsTeacherSettingsModalOpen(true);
      else setSettingsModalOpen(true);
  };

  const fileInputRef = useRef(null);
  const handleFileChange = (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onerror = () => showToast('ファイルの よみこみに しっぱい しました', 'error');
      reader.onload = (event) => {
          const data = safeParse(event.target.result, null);
          if (!data || typeof data !== 'object' || Array.isArray(data) || typeof data.content !== 'string') {
              showToast('ファイルの よみこみに しっぱい しました', 'error');
              return;
          }
          const newDraft = normalizeDraft(data);
          updateStudentDb(newDraft);
          setActiveDraft(newDraft);
          setLoadModalOpen(false);
          showToast('さくひんを よみこみました', 'success');
      };
      reader.readAsText(file);
      e.target.value = ''; 
  };

  const [loadSearchQuery, setLoadSearchQuery] = useState('');
  const filteredLoadData = useMemo(() => {
      return studentDb.filter(d => {
          if (loadSearchQuery) {
              const q = loadSearchQuery.toLowerCase();
              if (!(d.title?.toLowerCase().includes(q) || d.name?.toLowerCase().includes(q) || d.content?.toLowerCase().includes(q))) return false;
          }
          return true;
      });
  }, [studentDb, loadSearchQuery]);

  const SyncBadge = () => {
      if (mode === 'teacher') return null;

      const isConnected = !!hostConn;
      let icon = "bi-cloud-slash";
      let text = "オフライン";
      let colorClass = "text-slate-500 bg-slate-100 border-slate-200";

      if (syncStatus === 'connecting') {
          icon = "bi-arrow-repeat animate-spin"; text = <><Rb t="接続中" r="せつぞくちゅう"/>...</>; colorClass = "text-blue-600 bg-blue-50 border-blue-200";
      } else if (syncStatus === 'saving') {
          icon = isConnected ? "bi-cloud-arrow-up-fill animate-pulse" : "bi-hdd-fill animate-pulse";
          text = isConnected ? <><Rb t="保存" r="ほぞん"/>・<Rb t="同期中" r="どうきちゅう"/>...</> : <><Rb t="保存中" r="ほぞんちゅう"/>...</>;
          colorClass = "text-blue-600 bg-blue-50 border-blue-200";
      } else if (isConnected) {
          icon = "bi-cloud-check-fill"; text = <><Rb t="先生" r="せんせい"/>と<Rb t="同期済" r="どうきずみ"/></>; colorClass = "text-emerald-600 bg-emerald-50 border-emerald-200 shadow-sm";
      } else if (syncStatus === 'saved') {
          icon = "bi-hdd-fill"; text = <><Rb t="端末" r="たんまつ"/>に<Rb t="保存済" r="ほぞんずみ"/></>; colorClass = "text-slate-600 bg-slate-100 border-slate-200";
      }

      return (
          <div className={`flex items-center gap-1.5 px-2.5 sm:px-3 py-1 sm:py-1.5 rounded-full text-[10px] sm:text-xs font-bold border transition-all duration-300 ${colorClass}`}>
              <i className={`bi ${icon} text-xs sm:text-sm`}></i>
              <span className="hidden sm:inline">{text}</span>
          </div>
      );
  };

  return (
    <div className="h-full flex flex-col bg-slate-50 text-slate-800 font-sans selection:bg-blue-200 selection:text-blue-900">
      <style>{GLOBAL_STYLES}</style>
      <LoadingOverlay isVisible={loading.isVisible} text={loading.text} />
      <ToastMessage isVisible={toast.isVisible} message={toast.message} type={toast.type} onClose={() => setToast(prev => ({...prev, isVisible: false}))} />
      <MiniToast isVisible={miniToast.isVisible} message={miniToast.message} type={miniToast.type} onClose={() => setMiniToast(prev => ({...prev, isVisible: false}))} />
      <TeacherAuthModal isOpen={isTeacherAuthModalOpen} onClose={() => setTeacherAuthModalOpen(false)} onSubmit={handleTeacherAuth} />
      <TeacherSettingsModal isOpen={isTeacherSettingsModalOpen} onClose={() => setIsTeacherSettingsModalOpen(false)} db={db} setDb={setDb} showLoading={showLoading} hideLoading={hideLoading} showToast={showToast} />
      <ConnectModal isOpen={isConnectModalOpen} onClose={() => setIsConnectModalOpen(false)} onConnect={handleConnectWithCode} />
      <UpdateBanner />

      <nav className="flex-shrink-0 z-40 w-full bg-white border-b border-slate-200 shadow-sm transition-colors duration-300 no-print" style={{ borderBottomColor: mode === 'teacher' ? '#f43f5e' : '#3b82f6', borderBottomWidth: '3px' }}>
        <div className="px-3 py-1.5 sm:px-4 sm:py-2 flex flex-wrap items-center justify-between w-full gap-y-1">
          <button onClick={() => handleSwitchMode('student')} className="flex items-center gap-2 sm:gap-3 hover:opacity-80 transition-all active:scale-95 group">
            <div className={`p-1.5 sm:p-2 rounded-xl text-white shadow-sm transition-colors ${mode === 'teacher' ? 'bg-rose-500 group-hover:bg-rose-600' : 'bg-blue-500 group-hover:bg-blue-600'}`}>
              <i className="bi bi-pencil-square text-[20px] sm:text-[24px]"></i>
            </div>
            <div className="flex items-baseline gap-1 sm:gap-2">
              <span className={`font-bold text-lg sm:text-xl tracking-wide pt-1 sm:pt-2 leading-loose transition-colors ${mode === 'teacher' ? 'text-rose-600 group-hover:text-rose-700' : 'text-blue-600 group-hover:text-blue-700'}`}>
                <span className="hidden sm:inline">オンライン</span><Rb t="原稿用紙" r="げんこうようし"/>
              </span>
              <span className={`hidden sm:inline-block px-2 py-0.5 rounded-full text-[10px] sm:text-xs font-bold text-white shadow-sm transition-colors ${mode === 'teacher' ? 'bg-rose-500' : 'bg-blue-500'}`}>Pro</span>
            </div>
          </button>

          <div className="flex items-center gap-2 sm:gap-3 ml-auto">
              <SyncBadge />
              <InstallButton />
              {/* 表示条件は「接続していない」であって「syncStatus が offline」ではない。
                  以前は syncStatus === 'offline' で出していたため、接続する前に
                  1文字でも書くと状態が saving → saved に移り、このボタンが消えていた。
                  先に書き始めてから先生の合図で接続する、という授業では普通の順番で
                  接続できなくなり、児童は再読み込みするしか手がなかった。
                  接続を試している最中だけは、二重に開かないよう隠す。 */}
              {mode === 'student' && !hostConn && syncStatus !== 'connecting' && (
                  <button onClick={() => setIsConnectModalOpen(true)} className="flex items-center gap-1 sm:gap-1.5 text-white bg-blue-500 hover:bg-blue-600 hover:shadow-lg px-3 sm:px-4 py-1 sm:py-1.5 rounded-full text-xs sm:text-sm font-bold shadow-md transition-all active:scale-95">
                      <i className="bi bi-link-45deg text-base sm:text-lg -mt-0.5"></i> <Rb t="先生" r="せんせい"/>と<Rb t="接続" r="せつぞく"/>
                  </button>
              )}
              {mode === 'student' && returnedDrafts.length > 0 && (
                  <button onClick={() => setNotificationModalOpen(true)} className="relative p-1.5 sm:p-2 pt-2 sm:pt-3 text-amber-500 hover:bg-slate-100 rounded-full transition-all active:scale-95" title="通知" aria-label="先生からの返却通知">
                      <i className="bi bi-bell-fill text-[18px] sm:text-[22px]"></i>
                      {unreadCount > 0 && (
                          <span className="absolute top-0.5 right-0 sm:top-1 sm:right-1 w-3 h-3 sm:w-4 sm:h-4 bg-rose-500 text-white text-[8px] sm:text-[10px] font-bold flex items-center justify-center rounded-full border-2 border-white shadow-sm">
                              {unreadCount}
                          </span>
                      )}
                  </button>
              )}
              <button onClick={handleSettingsClick} className="p-1.5 sm:p-2 pt-2 sm:pt-3 text-slate-500 hover:bg-slate-100 rounded-full transition-all active:scale-95" title="設定" aria-label="設定">
                <i className="bi bi-gear text-[18px] sm:text-[22px]"></i>
              </button>
              <button onClick={() => handleSwitchMode('teacher')} className={`px-3 sm:px-4 pt-2 sm:pt-3 pb-1.5 sm:pb-2 rounded-full text-xs sm:text-sm font-bold flex items-center gap-1 sm:gap-2 border transition-all active:scale-95 ${mode === 'teacher' ? 'bg-rose-50 border-rose-200 text-rose-700 shadow-sm' : 'border-slate-200 text-slate-600 hover:bg-slate-50 hover:border-rose-200 hover:text-rose-600'}`}>
                <i className="bi bi-person-gear text-[16px] sm:text-[18px] -mt-1"></i> <span className="hidden sm:inline"><Rb t="先生用" r="せんせいよう"/></span>
              </button>
          </div>
        </div>
      </nav>

      <main className="flex-1 overflow-hidden flex flex-col no-print relative">
        {mode === 'student' && <StudentView draft={activeDraft} settings={settings} updateDraft={setActiveDraft} onSave={handleSaveDraft} onNew={handleNewDraft} onPrint={handleStudentPrint} setSyncStatus={setSyncStatus} setLoadModalOpen={setLoadModalOpen} showToast={showToast} />}
        {mode === 'teacher' && <TeacherView db={db} setDb={setDb} settings={settings} updateStatus={updateTeacherStatus} updateDraftInDB={updateDraftInDB} selectedId={teacherSelectedId} setSelectedId={setTeacherSelectedId} setGlobalPrintDrafts={setGlobalPrintDrafts} showLoading={showLoading} hideLoading={hideLoading} showToast={showToast} showMiniToast={showMiniToast} peerId={peerId} roomCode={roomCode} connections={connections} createRoom={createRoom} sendToClient={sendToClient} />}
      </main>

      {/* ⚠️ 1 行に収める。flex-nowrap と min-w-0 の 2 つが要る。nowrap だけだと、
          クレジットの文字列が縮まずに列を押し広げて横スクロールになる。
          狭い画面ではクレジットが … で切れる。ここが太ると、そのぶん
          原稿用紙のマス目が狭くなる。 */}
      <footer className="app-footer flex-shrink-0 w-full flex flex-nowrap items-center justify-center gap-1 bg-white border-t border-slate-200 py-1 text-center text-xs text-slate-500 font-bold no-print z-40 shadow-sm relative">
        <span className="min-w-0 truncate">©2026 オンライン原稿用紙 Pro <a href="https://giga-school.com" target="_blank" rel="noopener noreferrer" className="text-inherit no-underline hover:opacity-80 transition-opacity">GIGA山</a></span>
        {/* ⚠️ 行き先のリンクを手で書かないこと。中身は正本の部品
            standards/web/giga-app-links.js（配布物 web/giga-app-links.js）が
            この中に出す。文言も並びも行き先も、あちらで決まっている。

            ⚠️ ここにあった「使い方を読む」（紹介記事へのリンク）は外した。
               紹介記事は「なぜ作ったか」を、まだ使っていない先生に向けて
               書いたもので、いま画面の前で困っている人が求めるものではない。
               艦隊のほかのアプリでも既に外れている。

            ⚠️ <div> にしないこと。そこで改行が入ってフッターが 2 行になる。

            ⚠️ data-links を書かないこと（既定の 3 つを出す）。2026-09-01 に
               docs/manual/manual.md を書いたので「つかいかた」の行き先ができた。
               絞ると、画面の前で困っている人がいちばん先に要るものが消える。 */}
        <span data-giga-links />
      </footer>

      <div className="print-only">
         {globalPrintDrafts.map(d => (
             <div key={d.id}>
                <PrintGenkoView draft={d} settings={settings} />
             </div>
         ))}
      </div>

      <Modal isOpen={isNewConfirmOpen} onClose={() => setIsNewConfirmOpen(false)} title={<><Rb t="新規作成" r="しんきさくせい"/>の<Rb t="確認" r="かくにん"/></>} maxWidth="max-w-md">
          <div className="space-y-4">
              <p className="text-slate-700 font-bold leading-[2.5] pt-2">
                  <Rb t="現在" r="げんざい"/><Rb t="書" r="か"/>いている<Rb t="内容" r="ないよう"/>はクリアされます。<br/>
                  <span className="text-sm text-blue-500 leading-[2.5]">（<Rb t="保存" r="ほぞん"/>していない<Rb t="場合" r="ばあい"/>は<Rb t="消" r="き"/>えてしまいます）</span><br/><br/>
                  <Rb t="本当" r="ほんとう"/>に<Rb t="新" r="あたら"/>しく<Rb t="書" r="か"/>き<Rb t="始" r="はじ"/>めますか？
              </p>
              <div className="flex gap-3 pt-4 border-t border-slate-100">
                  <button onClick={() => setIsNewConfirmOpen(false)} className="flex-1 py-3 bg-slate-200 text-slate-700 font-bold rounded-xl hover:bg-slate-300 transition-all active:scale-95">キャンセル</button>
                  <button onClick={executeNewDraft} className="flex-1 py-3 bg-blue-500 text-white font-bold rounded-xl hover:bg-blue-600 transition-all active:scale-95 shadow-sm"><Rb t="新" r="あたら"/>しく<Rb t="書" r="か"/>く</button>
              </div>
          </div>
      </Modal>

      <Modal isOpen={isLoadModalOpen} onClose={() => setLoadModalOpen(false)} title={<><Rb t="保存" r="ほぞん"/>した<Rb t="作品" r="さくひん"/>を<Rb t="開" r="ひら"/>く</>} maxWidth="max-w-xl">
            <div className="space-y-4 flex flex-col h-full max-h-[60vh]">
              <div className="flex flex-col gap-2 bg-slate-50 p-3 rounded-xl border border-slate-200 shrink-0">
                <div className="relative">
                    <i className="bi bi-search absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-sm"></i>
                    <input type="text" placeholder="キーワードで探す" value={loadSearchQuery} onChange={(e)=>setLoadSearchQuery(e.target.value)} className="w-full pl-9 pr-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100 transition-all font-bold" />
                </div>
              </div>
              
              <div className="flex-1 space-y-2 overflow-y-auto pr-2 hide-scrollbar min-h-[200px]">
                  {filteredLoadData.length === 0 ? (
                      <div className="text-center text-slate-400 py-10 font-bold leading-loose"><Rb t="見" r="み"/>つかりませんでした</div>
                  ) : (
                      filteredLoadData.map(d => (
                        <div key={d.id} onClick={() => { setActiveDraft(d); setLoadModalOpen(false); }} className="flex items-center justify-between p-4 bg-white border border-slate-200 rounded-xl hover:border-blue-300 hover:shadow-md cursor-pointer transition-all active:scale-[0.98] group">
                          <div className="min-w-0">
                            <div className="font-bold text-slate-800 text-lg group-hover:text-blue-600 transition-colors pt-2 truncate">{d.title || <Rb t="無題" r="むだい"/>}</div>
                            <div className="text-sm text-slate-500 mt-1 truncate">{d.class} {d.name}</div>
                          </div>
                          <div className="flex flex-col items-end gap-1 shrink-0 ml-4">
                            <span className={`px-3 pt-2 pb-1 rounded-full text-xs font-bold text-white shadow-sm ${d.status==='submitted'?'bg-blue-500':d.status==='completed'?'bg-emerald-500':d.status==='rework'?'bg-amber-500':'bg-slate-400'}`}>
                              {d.status==='submitted'?<Rb t="提出済" r="ていしゅつずみ"/>:d.status==='completed'?<Rb t="完了" r="かんりょう"/>:d.status==='rework'?<Rb t="再提出" r="さいていしゅつ"/>:<><Rb t="下書" r="したが"/>き</>}
                            </span>
                            <span className="text-xs text-slate-400 font-bold">{d.updatedAt}</span>
                          </div>
                        </div>
                      ))
                  )}
              </div>

              <div className="pt-4 border-t border-slate-200 shrink-0">
                  <p className="text-xs text-slate-500 font-bold mb-3 mt-2 text-center leading-loose">または、<Rb t="先生" r="せんせい"/>からもらったファイルを<Rb t="開" r="ひら"/>く</p>
                  <input type="file" accept=".json" style={{display: 'none'}} ref={fileInputRef} onChange={handleFileChange} />
                  <button onClick={() => fileInputRef.current.click()} className="w-full py-3 bg-slate-100 text-slate-700 font-bold rounded-xl border border-slate-300 hover:bg-slate-200 transition-all active:scale-95 flex items-center justify-center gap-2 shadow-sm">
                      <i className="bi bi-file-earmark-arrow-up"></i> ファイルから<Rb t="読" r="よ"/>み<Rb t="込" r="こ"/>む
                  </button>
              </div>
            </div>
      </Modal>

      <Modal isOpen={isNotificationModalOpen} onClose={() => setNotificationModalOpen(false)} title={<><i className="bi bi-bell-fill text-amber-500 mr-2"></i><Rb t="先生" r="せんせい"/>からの<Rb t="返却" r="へんきゃく"/></>} maxWidth="max-w-xl">
          {returnedDrafts.length === 0 ? <div className="text-center text-slate-400 py-10 pt-12 font-bold leading-loose">まだ<Rb t="返却" r="へんきゃく"/>されたものはありません</div> : (
            <div className="space-y-2 max-h-[50vh] overflow-y-auto pr-2 hide-scrollbar">
              {returnedDrafts.map(d => {
                  const isUnread = readReceipts[d.id] !== (d.updatedTimestamp || d.updatedAt);
                  return (
                      <div key={d.id} className={`flex items-center justify-between p-4 rounded-xl border transition-all ${isUnread ? 'bg-amber-50 border-amber-200 shadow-sm' : 'bg-slate-50 border-slate-200'}`}>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                              <span className={`text-xs font-bold px-2 py-0.5 rounded shadow-sm text-white ${d.status === 'completed' ? 'bg-emerald-500' : 'bg-rose-500'}`}>
                                  {d.status === 'completed' ? <Rb t="完了" r="かんりょう"/> : <Rb t="再提出" r="さいていしゅつ"/>}
                              </span>
                              {isUnread && <span className="bg-rose-500 text-white text-[10px] font-bold px-1.5 py-0.5 rounded-sm animate-pulse shadow-sm">New</span>}
                          </div>
                          <div className="font-bold text-slate-800 text-lg pt-2 truncate mt-1">{d.title || <Rb t="無題" r="むだい"/>}</div>
                        </div>
                        <button onClick={() => {
                            const newReceipts = { ...readReceipts, [d.id]: (d.updatedTimestamp || d.updatedAt) };
                            setReadReceipts(newReceipts);
                            localStorage.setItem(READ_RECEIPTS_KEY, JSON.stringify(newReceipts));
                            setActiveDraft(d);
                            setNotificationModalOpen(false);
                        }} className={`shrink-0 ml-4 px-4 py-2 rounded-lg font-bold transition-all active:scale-95 ${isUnread ? 'bg-amber-500 text-white shadow-sm hover:bg-amber-600 hover:shadow-md' : 'bg-white border border-slate-300 text-slate-600 hover:bg-slate-50 shadow-sm'}`}>
                            <Rb t="確認" r="かくにん"/>する
                        </button>
                      </div>
                  );
              })}
            </div>
          )}
      </Modal>

      <Modal isOpen={isSettingsModalOpen} onClose={() => setSettingsModalOpen(false)} title={<><Rb t="設定" r="せってい"/></>} maxWidth="max-w-md">
        <div className="space-y-6">
          <div>
            <h4 className="font-bold text-slate-700 mb-3 pt-3 leading-loose"><Rb t="用紙" r="ようし"/>の<Rb t="文字数" r="もじすう"/></h4>
            <div className="space-y-3">
              <label className="flex items-center gap-3 cursor-pointer p-2 rounded hover:bg-blue-50/50 transition-colors active:scale-[0.98]">
                <input type="radio" name="chars" checked={settings.charsPerLine === 20} onChange={() => setSettings({...settings, charsPerLine: 20})} className="w-4 h-4 text-blue-500 focus:ring-blue-500" />
                <span className="font-bold text-slate-700 pt-2 leading-[2.5]">20<Rb t="文字" r="もじ"/> × 20<Rb t="行" r="ぎょう"/> (<Rb t="高学年" r="こうがくねん"/>)</span>
              </label>
              <label className="flex items-center gap-3 cursor-pointer p-2 rounded hover:bg-blue-50/50 transition-colors active:scale-[0.98]">
                <input type="radio" name="chars" checked={settings.charsPerLine === 15} onChange={() => setSettings({...settings, charsPerLine: 15})} className="w-4 h-4 text-blue-500 focus:ring-blue-500" />
                <span className="font-bold text-slate-700 pt-2 leading-[2.5]">15<Rb t="文字" r="もじ"/> × 16<Rb t="行" r="ぎょう"/> (<Rb t="低学年" r="ていがくねん"/>)</span>
              </label>
            </div>
          </div>
          <div>
            <h4 className="font-bold text-slate-700 mb-3 pt-3 leading-loose"><Rb t="禁則処理" r="きんそくしょり"/></h4>
            <div className="space-y-3">
              <label className="flex items-center gap-3 cursor-pointer p-2 rounded hover:bg-blue-50/50 transition-colors active:scale-[0.98]">
                <input type="radio" name="kinsoku" checked={settings.kinsokuMode === 'oidashi'} onChange={() => setSettings({...settings, kinsokuMode: 'oidashi'})} className="w-4 h-4 text-blue-500 focus:ring-blue-500" />
                <span className="font-bold text-slate-700 pt-2 leading-[2.5]"><Rb t="追" r="お"/>い<Rb t="出" r="だ"/>し（<Rb t="前行末" r="ぜんぎょうまつ"/>の<Rb t="文字" r="もじ"/>を<Rb t="次行" r="じぎょう"/>に<Rb t="送" r="おく"/>る）</span>
              </label>
              <label className="flex items-center gap-3 cursor-pointer p-2 rounded hover:bg-blue-50/50 transition-colors active:scale-[0.98]">
                <input type="radio" name="kinsoku" checked={settings.kinsokuMode === 'burasagari'} onChange={() => setSettings({...settings, kinsokuMode: 'burasagari'})} className="w-4 h-4 text-blue-500 focus:ring-blue-500" />
                <span className="font-bold text-slate-700 pt-2 leading-[2.5]">ぶら<Rb t="下" r="さ"/>がり（マス<Rb t="外" r="そと"/>に<Rb t="小" r="ちい"/>さく<Rb t="表示" r="ひょうじ"/>）</span>
              </label>
            </div>
          </div>
          <div className="flex justify-end pt-4 border-t border-slate-100 mt-2">
            <button onClick={() => setSettingsModalOpen(false)} className="px-6 pt-4 pb-3 rounded-xl bg-slate-800 text-white font-bold hover:bg-slate-700 hover:shadow-lg transition-all active:scale-95 shadow-md"><Rb t="保存" r="ほぞん"/>して<Rb t="閉" r="と"/>じる</button>
          </div>
        </div>
      </Modal>

    </div>
  );
}

const root = ReactDOM.createRoot(document.getElementById('root'));
root.render(<App />);
