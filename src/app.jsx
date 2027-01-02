// ==========================================================================
// app.jsx — アプリの骨組み（どちらの画面を出すか・お知らせ・印刷）と、始まりのところ。
//
// 画面の原本は src/ の中に、役割ごとに分けて置いてある。どれも tools/build.mjs が
// 1 つにつないで js/app.js を作る（つなぐ順番も、あちらに書いてある）。
//   画面を持たないもの（tests/ から確かめられる）
//     store.js   端末にしまうものの形      room.js     あいことば
//     text.js    原稿用紙の組み方          sync.js     先生と児童の食いちがいの合わせ方
//     shelf.js   作品の一覧のしまい方（2 つのタブで開いていても、消えないように）
//     check.js   自分で見なおす手がかり    words.js    ことばの引き出し
//     samples.js おためし用の作品          peer.js     つなぐ・つなぎ直す
//   画面
//     parts.jsx  どこでも使う部品          paper.jsx   原稿用紙と印刷
//     ai.jsx     AI添削の窓口              link.jsx    つなぐ画面
//     student.jsx / teacher.jsx  それぞれの画面
//
// 以前は index.html の <script type="text/babel"> に直接書いてあり、
// ブラウザが開くたびに @babel/standalone（約3MB）で翻訳し直していた。
// いまは npm run build がビルド時に 1 回だけ翻訳する。
//
// ⚠️ 生成物（js/app.js）を直さないこと。次のビルドで消える。
// ==========================================================================
/** このタブで先生用の画面を開いていたか。開き直したときに、もう一度パスワードを打たなくてよいように（3 時間まで） */
const wasTeacher = () => Date.now() - Number(tabGet(MODE_KEY) || 0) < 3 * 3600000;
/** 画面が動かなくなったときに、端末にしまってある作品を、ファイルにする（児童の画面でも、先生の画面でも、読みこめる形）。書きかけの控えは、もとの作品と 1 つにする */
const rescue = (kind, name, ...keys) => {
    const all = new Map();
    for (const d of keys.flatMap(k => load(k, null) || []).filter(x => x && typeof x === 'object').map(normalizeDraft)) all.set(d.id, all.has(d.id) ? joinCopies(all.get(d.id), d) : d);
    downloadText(`${name}_${today()}.json`, JSON.stringify({ app: 'genko-pro', kind, v: 1, at: Date.now(), drafts: [...all.values()] }));
};

function App() {
    const [linkCode, setLinkCode] = useState(takeRoomFromLink);
    const [mode, setMode] = useState(() => (!linkCode && wasTeacher() ? 'teacher' : 'student'));
    // 先生用の画面は、いちど開いたら、児童の画面を見ているあいだも動かしておく（部屋が閉じないように）
    const [teacherOn, setTeacherOn] = useState(mode === 'teacher' || !!tabGet(ROOM_KEY));
    const [auth, setAuth] = useState(false), [toastNow, setToast] = useState(null), [job, setJob] = useState(null);
    const [settings, setSettings] = useState(() => normalizeSettings(load(SETTINGS_KEY, DEFAULT_SETTINGS)));
    const [clientId] = useState(() => {
        let id = null;
        try { id = localStorage.getItem(CLIENT_ID_KEY); if (!id) { id = uuid(); localStorage.setItem(CLIENT_ID_KEY, id); } } catch (e) { id = id || uuid(); }
        return id;
    });
    const toastId = useRef(0), printTarget = useRef({}), printing = useRef(false), asked = useRef(false), modeNow = useRef(mode); modeNow.current = mode;

    const toast = useCallback((message, type = 'success', act) => setToast({ id: ++toastId.current, message, type, act }), []);
    useEffect(() => { save(SETTINGS_KEY, settings); }, [settings]);

    // 前の版が平文で残した APIキー・合言葉を、起動のときに片づける。
    // すでに使っている先生の端末に、そのままの文字が残り続けるのを止めるため。
    useEffect(() => { migrateLegacySecrets(); }, []);
    useEffect(() => {
        const on = () => { const code = takeRoomFromLink(); if (code) { setMode('student'); setLinkCode(code); } };
        window.addEventListener('hashchange', on);
        return () => window.removeEventListener('hashchange', on);
    }, []);

    /* ---- 児童の画面と、先生の画面 ---- */
    const enter = () => { setTeacherOn(true); setMode('teacher'); setAuth(false); tabSet(MODE_KEY, String(Date.now())); };
    const goTeacher = () => { if (hasTeacherPassword()) setAuth(true); else enter(); };
    const goStudent = () => { setMode('student'); tabSet(MODE_KEY, null); };
    // 保存してあるのはハッシュだけ。入力された文字を同じ手順でハッシュにして比べる。
    const login = async (pass) => {
        try { if (await sha256Hex(pass) !== localStorage.getItem(TEACHER_PASS_HASH_KEY)) return false; enter(); return true; }
        catch (e) { toast(e.message || 'パスワードをたしかめられませんでした', 'error'); return true; }
    };
    useEffect(() => {
        const on = () => { if (modeNow.current === 'teacher') tabSet(MODE_KEY, String(Date.now())); };
        window.addEventListener('pagehide', on); document.addEventListener('visibilitychange', on);
        return () => { window.removeEventListener('pagehide', on); document.removeEventListener('visibilitychange', on); };
    }, []);

    /* ---- 印刷。印刷用の紙は、印刷のときにだけ作る（いつも作ると、1 字打つたびに全ページを作り直して重い） ---- */
    const print = useCallback(async (next) => {
        if (!next || printing.current) return;
        printing.current = true;
        ReactDOM.flushSync(() => setJob(next));
        // 書体は、使う字のぶんだけあとから届く。そろう前に印刷すると、紙だけ別の書体になる
        const text = next.drafts.map(d => d.title + d.class + d.name + d.content).join('').slice(0, 20000);
        asked.current = true;
        try { await Promise.race([Promise.all([document.fonts.load('16px "Shippori Mincho"', text), document.fonts.load('16px "Zen Maru Gothic"', text)]), new Promise(r => setTimeout(r, 3000))]); } catch (e) { /* 控えの書体で印刷する */ }
        window.print();
        setTimeout(() => { printing.current = false; }, 500);
    }, []);
    useEffect(() => {
        // メニューや Ctrl + P から印刷したときは、いま開いている作品を刷る。
        // iPad の Safari は、print() からもどったあとで印刷の用意（beforeprint）を始めることがある。
        // こちらで用意した紙を、そこで作り直さないように、つぎに画面をさわるまで覚えておく
        const on = () => { if (asked.current) return; const make = printTarget.current[modeNow.current]; ReactDOM.flushSync(() => setJob(make ? make() : null)); };
        const touched = () => { if (!printing.current) asked.current = false; }, TOUCH = ['pointerdown', 'pointermove', 'keydown'];
        window.addEventListener('beforeprint', on);
        for (const e of TOUCH) window.addEventListener(e, touched, true);
        return () => { window.removeEventListener('beforeprint', on); for (const e of TOUCH) window.removeEventListener(e, touched, true); };
    }, []);

    const shared = { settings, setSettings, toast, print, printTarget };
    return (
        <div className="h-full flex flex-col bg-slate-100 text-slate-800 font-sans">
            <UpdateBanner />
            <Guard instead={mode === 'student' && <Broken kid keep={() => rescue('work', 'わたしの作品', STUDENT_DB_KEY, AUTOSAVE_KEY)} />}><StudentApp {...shared} hidden={mode !== 'student'} goTeacher={goTeacher} clientId={clientId} linkCode={linkCode} onLinkUsed={() => setLinkCode('')} /></Guard>
            {teacherOn && <Guard instead={mode === 'teacher' && <Broken keep={() => rescue('backup', '原稿用紙Pro_控え', TEACHER_DB_KEY)} />}><TeacherApp {...shared} hidden={mode !== 'teacher'} goStudent={goStudent} /></Guard>}

            {/* ⚠️ 1 行に収める。flex-nowrap と min-w-0 の 2 つが要る。nowrap だけだと、
                クレジットの文字列が縮まずに列を押し広げて横スクロールになる。
                狭い画面ではクレジットが … で切れる。ここが太ると、そのぶん
                原稿用紙のマス目が狭くなる。 */}
            <footer className="app-footer kb-hide shrink-0 w-full flex flex-nowrap items-center justify-center gap-1 bg-white border-t border-slate-200 py-1 text-center text-xs text-slate-600 font-bold no-print">
                <span className="min-w-0 truncate">©2026 オンライン原稿用紙 Pro <a href="https://giga-school.com" target="_blank" rel="noopener noreferrer" className="text-inherit no-underline hover:opacity-80">GIGA山</a></span>
                {/* ⚠️ 行き先のリンクを手で書かないこと。中身は正本の部品
                    standards/web/giga-app-links.js（配布物 web/giga-app-links.js）が
                    この中に出す。文言も並びも行き先も、あちらで決まっている。
                    ⚠️ <div> にしないこと。そこで改行が入ってフッターが 2 行になる。
                    ⚠️ data-links を書かないこと（既定の 3 つを出す）。絞ると、
                       画面の前で困っている人がいちばん先に要る「つかいかた」が消える。 */}
                <span data-giga-links />
            </footer>

            <TeacherAuthModal isOpen={auth} onClose={() => setAuth(false)} onSubmit={login} />
            <AskHost />
            <Toast toast={toastNow} onClose={() => setToast(null)} />
            <PrintArea job={job} />
        </div>
    );
}

const root = ReactDOM.createRoot(document.getElementById('root'));
root.render(<App />);
