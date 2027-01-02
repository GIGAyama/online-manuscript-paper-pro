/* teacher.jsx — 先生の画面 */
const TeacherAuthModal = ({ isOpen, onClose, onSubmit }) => {
    const [password, setPassword] = useState(''), [wrong, setWrong] = useState(false);
    useEffect(() => { if (isOpen) { setPassword(''); setWrong(false); } }, [isOpen]);
    return (
        <Modal isOpen={isOpen} onClose={onClose} title={<><i className="bi bi-shield-lock mr-2 text-rose-700" aria-hidden="true"></i>先生用の画面を開く</>} maxWidth="max-w-sm">
            <form className="space-y-4" onSubmit={async e => { e.preventDefault(); setWrong(!(await onSubmit(password))); }}>
                <label className="block font-bold text-slate-800">パスワード
                    <input data-first type="password" value={password} onChange={e => { setPassword(e.target.value); setWrong(false); }} autoComplete="current-password" aria-invalid={wrong} className="field mt-1 text-xl" />
                </label>
                {wrong && <p role="alert" className="font-bold text-rose-800">パスワードがちがいます</p>}
                <Btn tone="red" type="submit" disabled={!password} className="w-full">開く</Btn>
            </form>
        </Modal>
    );
};

/* ---- 赤ペンを書く ---- */
const KINDS = [['fix', 'なおす', 'bi-pencil'], ['ask', '問いかけ', 'bi-question-lg'], ['good', 'よいところ', 'bi-star-fill']];
/** pen: { work（どの作品のものか）, id（直すとき）, start, end, kind, text } */
const MarkEditor = ({ pen, onChange, content, phrases, onKeepPhrase, onSave, onCancel, onDelete, wide }) => {
    const box = useRef(null);
    // 指で使う端末では、ソフトキーボードがいきなり出て用紙がかくれないように、欄をおすまで待つ
    const focus = () => { if (box.current && window.matchMedia('(pointer: fine)').matches) box.current.focus({ preventScroll: true }); };
    useEffect(focus, [pen.id, pen.start, pen.end, pen.kind]);
    const own = phrases[pen.kind] || NONE, text = pen.text.trim();
    // 1 字ずつ動かす。絵文字や「𠮟」の途中では止まらない
    const next = (p) => Math.min(content.length, p + ((content.codePointAt(p) || 0) > 0xffff ? 2 : 1));
    const back = (p) => Math.max(0, p - (p > 1 && (content.codePointAt(p - 2) || 0) > 0xffff ? 2 : 1));
    const whole = () => { const x = sentencesOf(content).find(v => pen.start >= v.start && pen.start < v.end); if (x) onChange({ start: x.start, end: Math.max(x.end, pen.end) }); };
    const add = (w) => { onChange({ text: text ? `${text}${/[。！？!?]$/.test(text) ? '' : '。'}${w}` : w }); focus(); };
    return (
        <form aria-label="赤ペンを書く" className="space-y-2 p-3 rounded-2xl border-2 border-rose-700 bg-white shadow-lg" onSubmit={e => { e.preventDefault(); if (text) onSave(); }}>
            <Tabs label="赤ペンの種類" tone="rose" value={pen.kind} onChange={kind => onChange({ kind })} items={KINDS.map(([v, t, icon]) => [v, <span className="text-sm whitespace-nowrap"><i className={`bi ${icon} mr-1`} aria-hidden="true"></i>{t}</span>, t])} className="[&>button]:!px-1" />
            <p className="text-sm text-slate-700 leading-relaxed"><Snippet text={content} start={pen.start} end={pen.end} around={8} /></p>
            <div className="flex gap-1 text-sm kb-hide" role="group" aria-label="えらんだところを直す">
                <Btn label="はじめを1字前へ" onClick={() => onChange({ start: back(pen.start) })} className="!px-2"><i className="bi bi-chevron-bar-left" aria-hidden="true"></i></Btn>
                <Btn label="はじめを1字後ろへ" disabled={next(pen.start) >= pen.end} onClick={() => onChange({ start: next(pen.start) })} className="!px-2"><i className="bi bi-chevron-right" aria-hidden="true"></i></Btn>
                <Btn onClick={whole} className="flex-1 !px-1 whitespace-nowrap">一文ぜんぶ</Btn>
                <Btn label="おわりを1字前へ" disabled={back(pen.end) <= pen.start} onClick={() => onChange({ end: back(pen.end) })} className="!px-2"><i className="bi bi-chevron-left" aria-hidden="true"></i></Btn>
                <Btn label="おわりを1字後ろへ" onClick={() => onChange({ end: next(pen.end) })} className="!px-2"><i className="bi bi-chevron-bar-right" aria-hidden="true"></i></Btn>
            </div>
            <textarea ref={box} rows={2} maxLength={WORDS_MAX} value={pen.text} onChange={e => onChange({ text: e.target.value })} aria-label="児童に見せるコメント" placeholder={pen.kind === 'good' ? '例：ようすが、よく伝わってくるよ！' : pen.kind === 'ask' ? '例：そのとき、どんな気持ちだった？' : '例：漢字で書けるかな？'}
                onKeyDown={e => { if (e.nativeEvent.isComposing) return; if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && text) { e.preventDefault(); onSave(); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel(); } }} className="field leading-relaxed resize-y" />
            <details className="group kb-hide" open={wide && !pen.id}>
                <summary className="min-h-[44px] flex items-center gap-1 cursor-pointer text-sm font-bold text-slate-700"><i className="bi bi-chevron-right transition-transform group-open:rotate-90" aria-hidden="true"></i>いつもの言葉から選ぶ</summary>
                <div className={`flex flex-wrap gap-1.5 overflow-y-auto ${wide ? 'max-h-[9.5rem]' : 'max-h-[6.6rem]'}`}>
                    {[...own, ...PHRASES[pen.kind]].map(w => <Btn key={w} onClick={() => add(w)} className="!px-2.5 !font-medium text-sm !text-left">{w}</Btn>)}
                </div>
                {text && !own.includes(text) && !PHRASES[pen.kind].includes(text) && <Btn tone="ghost" icon="bi-star" onClick={() => { onKeepPhrase(pen.kind, text); focus(); }} className="text-sm">「{text.slice(0, 12)}{text.length > 12 ? '…' : ''}」をいつもの言葉に加える</Btn>}
            </details>
            <div className="sticky bottom-0 flex gap-2 -mx-3 -mb-3 p-3 pt-2 rounded-b-2xl bg-white">
                {pen.id && <Btn tone="danger" icon="bi-trash3" label="この赤ペンを消す" onClick={onDelete} />}
                <Btn onClick={onCancel} className="flex-1">やめる</Btn>
                <Btn tone="red" type="submit" disabled={!text} className="flex-[2]">{pen.id ? '直す' : '入れる'}</Btn>
            </div>
        </form>
    );
};

/** 赤ペンの一覧・ひとこと・スタンプ・返すボタン */
const MarksPanel = ({ draft, marks, on, onPickMark, onEdit, onNote, onStamp, onGive, editor, sent, className = '' }) => {
    const [note, setNote] = useState(draft.note), [more, setMore] = useState(false);
    const timer = useRef(0), text = useRef(draft.note), saveNote = useRef(onNote); saveNote.current = onNote;
    const flush = () => { clearTimeout(timer.current); if (text.current !== draft.note) saveNote.current(text.current); }, last = useRef(flush); last.current = flush;
    // 打ってすぐタブを閉じても、消えないように
    useEffect(() => { const on = () => last.current(); window.addEventListener('pagehide', on); document.addEventListener('visibilitychange', on); return () => { window.removeEventListener('pagehide', on); document.removeEventListener('visibilitychange', on); }; }, []);
    useEffect(() => { setNote(draft.note); text.current = draft.note; }, [draft.note]);
    useEffect(() => () => { clearTimeout(timer.current); saveNote.current(text.current); }, []);
    const typeNote = (v) => { setNote(v); text.current = v; clearTimeout(timer.current); timer.current = setTimeout(() => saveNote.current(v), 800); };
    const list = useRef(null);
    useEffect(() => { const el = on && list.current && list.current.querySelector('[aria-current="true"]'); if (el) el.scrollIntoView({ block: 'nearest' }); }, [on]);
    return (
        <section aria-label="赤ペン" className={`give flex flex-col min-h-0 bg-white ${className}`}>
            <div ref={list} className="give-list flex-1 min-h-0 overflow-y-auto p-3 space-y-3">
                {editor || <p className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-sm text-rose-950 leading-relaxed"><i className="bi bi-hand-index mr-1" aria-hidden="true"></i>原稿用紙の字を、マウスや指でなぞると、赤ペンを入れられます。</p>}
                {marks.length > 0 && <ol className="space-y-1.5">
                    {marks.map(m => (
                        <li key={m.id} aria-current={m.id === on} className={`flex rounded-xl border ${m.id === on ? 'border-rose-700 bg-rose-50' : 'border-slate-300'}`}>
                            <button type="button" onClick={() => onPickMark(m)} className="flex-1 min-w-0 flex gap-2 p-2 text-left rounded-xl hover:bg-slate-50">
                                <b className={`no-badge mt-0.5 bg-${m.status === 'resolved' ? 'done' : m.kind}`}>{m.no}</b>
                                <span className="min-w-0 flex-1">
                                    <span className="block text-sm text-slate-600 truncate">「{draft.content.slice(m.start, m.end).replace(/\n/g, ' ')}」{m.status === 'resolved' && <b className="ml-1 text-emerald-800">なおした</b>}</span>
                                    <span className="block text-slate-900 leading-relaxed whitespace-pre-line">{cleanComment(m.comment)}</span>
                                </span>
                            </button>
                            <Btn tone="ghost" icon="bi-pencil" label={`${m.no}番の赤ペンを直す`} onClick={() => onEdit(m)} />
                        </li>
                    ))}
                </ol>}
            </div>
            {!editor && <div className="shrink-0 border-t border-slate-300 bg-slate-50 p-3 space-y-2">
                <div className="flex items-end gap-2">
                    <label className="flex-1 min-w-0 text-sm font-bold text-slate-800">ひとこと
                        <textarea rows={2} maxLength={WORDS_MAX} value={note} onChange={e => typeNote(e.target.value)} onBlur={flush} placeholder="作品ぜんたいへの言葉（返すと、児童に見えます）" className="field mt-1 leading-relaxed resize-y !font-normal block" />
                    </label>
                    <Btn aria-expanded={more} label="ひとことの例を出す" icon="bi-chat-quote" onClick={() => setMore(v => !v)} />
                </div>
                {more && <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">{NOTES.map(w => <Btn key={w} onClick={() => { typeNote(note.trim() ? `${note.trim()}\n${w}` : w); setMore(false); }} className="!px-2.5 !font-medium text-sm !text-left">{w}</Btn>)}</div>}
                <div className="flex items-center gap-1" role="group" aria-label="スタンプ">
                    {STAMPS.map(id => <button key={id} type="button" aria-pressed={draft.stamp === id} aria-label={`スタンプ「${STAMP_NAMES[id]}」${draft.stamp === id ? 'をはずす' : 'をおす'}`} title={STAMP_NAMES[id]} onClick={() => onStamp(draft.stamp === id ? '' : id)}
                        className={`flex-1 h-[52px] flex items-center justify-center rounded-xl border-2 ${draft.stamp === id ? 'border-rose-700 bg-rose-50' : 'border-transparent hover:bg-white'}`}><Stamp id={id} size={44} /></button>)}
                </div>
                {sent && <p className="text-sm text-slate-700 leading-snug" role="status">{sent}</p>}
                <div className="flex gap-2">
                    <Btn tone="danger" icon="bi-arrow-return-left" onClick={() => { flush(); onGive('rework'); }} className="flex-1 !px-2 whitespace-nowrap">再提出で返す</Btn>
                    <Btn tone="good" icon="bi-check-lg" onClick={() => { flush(); onGive('completed'); }} className="flex-1 !px-2 whitespace-nowrap">完了にする</Btn>
                </div>
            </div>}
        </section>
    );
};

/** 作品を、教室のスクリーンに大きく映す。はじめは名前を出さない */
const ShowBoard = ({ draft, settings, marks, onClose, onMove, hasPrev, hasNext }) => {
    const [name, setName] = useState(false), [red, setRed] = useState(false), root = useRef(null), small = !useMedia('(min-width: 640px)');
    useEffect(() => { if (root.current) root.current.focus(); }, []);
    useEffect(() => {
        const k = (e) => { if (e.key === 'Escape') onClose(); else if (e.key === 'ArrowRight' && hasPrev) onMove(-1); else if (e.key === 'ArrowLeft' && hasNext) onMove(1); };
        window.addEventListener('keydown', k);
        return () => window.removeEventListener('keydown', k);
    }, [onClose, onMove, hasPrev, hasNext]);
    return (
        <div ref={root} role="dialog" aria-modal="true" aria-label="作品を大きく映す" tabIndex={-1} className="fixed inset-0 z-[90] bg-white flex flex-col no-print outline-none">
            <div className="shrink-0 flex items-center gap-2 px-3 py-2 border-b border-slate-300">
                <p className="flex-1 min-w-0 truncate text-xl font-bold text-slate-900">{draft.title || '無題'}{name && <span className="ml-4 text-base">{draft.class} {draft.name}</span>}</p>
                <Btn aria-pressed={name} icon="bi-person-fill" label="名前を出す" onClick={() => setName(v => !v)}>{small ? null : '名前'}</Btn>
                <Btn aria-pressed={red} icon="bi-pencil-fill" label="赤ペンを出す" onClick={() => setRed(v => !v)}>{small ? null : '赤ペン'}</Btn>
                <Btn icon="bi-chevron-left" label="つぎの作品" disabled={!hasNext} onClick={() => onMove(1)} />
                <Btn icon="bi-chevron-right" label="前の作品" disabled={!hasPrev} onClick={() => onMove(-1)} />
                <Btn icon="bi-x-lg" label="閉じる" onClick={onClose} />
            </div>
            <PaperPane draft={draft} settings={settings} hideName={!name} marks={red ? marks : NONE} showDone label={`「${draft.title}」の原稿用紙`} className="flex-1" />
        </div>
    );
};

const SHORTCUTS = [['前の作品・次の作品', '↑ ↓'], ['原稿用紙・くらべる を切りかえる', 'V'], ['ぜんぶ選ぶ・やめる', 'S'], ['AI添削', 'A'], ['選んだ作品をまとめて AI添削', 'Shift + A'], ['印刷', 'P'], ['選んだ作品をまとめて印刷', 'Shift + P'], ['完了にする', 'C'], ['再提出で返す', 'R'], ['赤ペンを入れる（書いているとき）', 'Ctrl + Enter'], ['この一覧', '?']];
const SORTS = { new: ['新しい順', (a, b) => (b.updatedTimestamp || 0) - (a.updatedTimestamp || 0)], old: ['古い順', (a, b) => (a.updatedTimestamp || 0) - (b.updatedTimestamp || 0)], name: ['学級・名前の順', (a, b) => `${a.class} ${a.name}`.localeCompare(`${b.class} ${b.name}`, 'ja', { numeric: true })], long: ['字数の多い順', (a, b) => b.content.length - a.content.length] };
const LISTS = [['submitted', '提出', 'まだ提出はありません'], ['rework', '再提出', '再提出で返した作品はありません'], ['completed', '完了', '完了にした作品はありません'], ['draft', '書いている', 'いま書いている作品はありません。つながった児童の作品は、書いている途中から見られます。'], ['all', 'すべて', 'まだ作品はありません']];
const listOf = (d) => (d.status === 'returned' ? 'rework' : d.status);
const aiKind = (x) => (x.kind === 'ask' ? 'ask' : 'fix');

const TeacherApp = ({ hidden, settings, setSettings, toast, print, printTarget, goStudent }) => {
    const [shelf] = useState(() => new Shelf(TEACHER_DB_KEY, withTeacherTime));
    // full … この端末がいっぱいで、しまえていない
    const [s, put, now] = useBox(() => ({ db: shelf.load().filter(d => d.status !== 'draft' || hasWriting(d)), full: false }));
    const { db } = s;
    const [klass, setKlass] = useState(() => normalizeClassInfo(load(CLASS_KEY, null)));
    const [phrases, setPhrases] = useState(() => { const p = load(PHRASES_KEY, {}); return { fix: [], ask: [], good: [], ...(p && typeof p === 'object' ? p : {}) }; });
    const [sel, setSel] = useState(null), [checked, setChecked] = useState(() => new Set());
    const [tab, setTab] = useState('submitted'), [q, setQ] = useState(''), [more, setMore] = useState(false);
    const [only, setOnly] = useState({ klass: '', sort: 'new', from: '', to: '' });
    const [view, setView] = useState('paper'), [side, setSide] = useState('paper'), [detail, setDetail] = useState(false);
    const [penBox, setPen] = useState(null), [on, setOn] = useState(null);
    // 書いている赤ペンは、その作品を開いているあいだだけ出す（ほかの子の作品に、入ってしまわないように）
    const pen = penBox && penBox.work === sel ? penBox : null, penNow = useRef(null);
    const [open, setOpen] = useState(null);                         // 開いている窓：board | class | show | settings | keys
    const [aiRun, setAiRun] = useState(null);                       // 読んでいるときの進みぐあい
    const [aiPrepareFor, setAiPrepareFor] = useState(null);         // 準備がすんだら読む作品
    const [aiQueue, setAiQueue] = useState({ list: [], at: 0 });    // たしかめを待っている提案
    const [, tick] = useState(0);
    const wide = useMedia('(min-width: 1180px)'), mid = useMedia('(min-width: 768px)'), low = useMedia('(max-height: 560px)');
    const aiStop = useRef(null), aiBusy = useRef(false);            // aiBusy … 二度押しで、同じ作品を 2 回読まないように
    const keepTimer = useRef(0), dirty = useRef(false), inbox = useRef([]), inTimer = useRef(0), files = useRef(null);

    /* ---- しまう ---- */
    /** → しまえたか。しまえなかったら、しまえるまで知らせを出しつづけ（FullBar）、つぎの機会にもう一度ためす */
    const keepNow = () => {
        clearTimeout(keepTimer.current); keepTimer.current = 0;
        if (!dirty.current) return true;
        const r = shelf.save(now.current.db);
        dirty.current = !r.ok;
        if (r.list !== now.current.db) put({ db: r.list });         // べつのタブで変わったぶんが、入っている
        if (now.current.full !== !r.ok) put({ full: !r.ok });
        return r.ok;
    };
    /** soon … 書いている途中の作品が次々に届くときは、1.5 秒ごとにまとめてしまう */
    const setDb = (list, soon) => { put({ db: list }); dirty.current = true; if (!soon) return keepNow(); if (!keepTimer.current) keepTimer.current = setTimeout(keepNow, 1500); return true; };
    useOtherTabs(TEACHER_DB_KEY, () => { const list = shelf.pull(now.current.db); if (!list) return; put({ db: list }); if (shelf.owed) { dirty.current = true; keepNow(); } });
    const setOne = (d) => setDb(upsert(now.current.db, d));
    const get = (id) => now.current.db.find(d => d.id === id);

    /* ---- 児童とのやりとり ---- */
    /** 届いた作品を、一覧に入れる → しまえたか */
    const takeIn = (drafts, soon) => {
        let list = now.current.db;
        const came = [];
        for (const x of drafts) {
            const d = claim(list, x), mine = list.find(y => y.id === d.id);
            if (!mine && d.status === 'draft' && !hasWriting(d) && !d.name) continue;
            const next = fromStudent(mine, d);
            if (next.status === 'submitted' && (!mine || mine.status !== 'submitted')) came.push(next);
            list = upsert(list, next);
        }
        const ok = setDb(list, soon);
        if (came.length) toast(`${came[0].name || '名前なし'}さんの「${came[0].title || '無題'}」が届きました${ok ? '' : 'が、この端末にしまえていません'}`, ok ? 'success' : 'error', hidden ? undefined : { label: '見る', run: () => choose(came[0].id) });
        return ok;
    };
    const drain = () => { clearTimeout(inTimer.current); inTimer.current = 0; const list = inbox.current; inbox.current = []; if (list.length) takeIn(list, true); };
    /** 児童の端末 key へ送る。前の版の端末は、届いた作品で手もとの文を置きかえてしまうので、書いている途中のものには、返すとき（force）まで送らない */
    const tellTo = (key, d, force) => {
        const old = host.versionOf(key) < 2, x = forStudent(d);
        if (!force && old && d.status !== 'submitted') return false;
        if (!host.send(key, { type: 'return', data: old ? { ...x, updatedTimestamp: Math.max(d.updatedTimestamp || 0, d.teacherAt || 0) } : x })) return false;
        const { works } = host.guests.get(key), w = works && works.get(x.id);
        if (w) w.at = teacherTime(d);
        return true;
    };
    /** 作品を届ける端末（sync.js の devicesOf）。はじめの 1 つは、書いた端末 */
    const online = () => Array.from(host.guests.values()).filter(g => g.conn.open), away = (key) => host.away(key);
    const near = (d) => devicesOf(d, now.current.db, online(), away);
    /** → どれかの端末に届いたか */
    const tell = (d, force) => near(d).map(key => tellTo(key, d, force)).some(Boolean);
    const arrived = (n) => { if (n) toast(`返した作品 ${n}件を、つながった児童に届けました`, 'info'); };
    const { room, guests, host, open: openRoom, close: closeRoom } = useRoom({
        hello: () => ({ type: 'room', v: LINK_VERSION, hi: true, ...klass }),
        onBeat: () => arrived(owing(now.current.db, online(), away).filter(([key, d]) => tellTo(key, d, true)).length),
        onRoom: (r) => {
            if (r.state === 'open' && r.changed) toast(`前と同じあいことばが使えなかったので、新しくなりました：${formatRoomCode(r.code)}`, 'info');
            else if (r.state === 'off' && r.why === 'browser') { setOpen(o => (o === 'board' ? null : o)); toast('このブラウザでは、部屋を開けません。Chrome・Edge・Safari で開いてください。', 'error'); }
            else if (r.state === 'opening' && r.why && open !== 'board') toast('部屋を開けていません。つなぐためのサーバーに届きません。インターネットにつながっているか、たしかめてください。つづけてためしています。', 'error');
        },
        onMessage: (m, g) => {
            if (m.type === 'submission' && m.data && str(m.data.id)) {
                const d = { ...admitWork(m.data), clientId: g.key };
                if (d.status !== 'submitted') { inbox.current.push(d); if (!inTimer.current) inTimer.current = setTimeout(drain, 250); return; }
                drain();
                // しまい終わってから「受けとった」と返す。しまえていないのに返すと、児童の画面では提出ずみなのに、このタブを閉じたら消えてしまう
                host.send(g.key, takeIn([d]) ? { type: 'ack', id: d.id, at: d.updatedTimestamp || 0 } : { type: 'full', id: d.id });
            } else if (m.type === 'sync_request') {
                const v2 = m.teacherInfo && typeof m.teacherInfo === 'object', info = m.draftsInfo || {};
                g.works = m.works ? worksOf(m.works) : undefined; host.tell();        // 前の版の児童の端末は、知らせてこない（書いた端末のほかには、送らない）
                let n = 0;
                for (const d of now.current.db) if (near(d).includes(g.key)) {
                    const mineAt = teacherTime(d), id = d.sourceId || d.id;
                    const need = v2 ? mineAt > (m.teacherInfo[id] || 0) : isReturned(d) && Math.max(d.updatedTimestamp || 0, mineAt) > (info[id] || 0);
                    if (need && tellTo(g.key, d, isReturned(d)) && isReturned(d)) n++;
                }
                arrived(n);
            } else if (m.type === 'got') { const d = now.current.db.find(x => (x.sourceId || x.id) === m.id && near(x).includes(g.key)); if (d) setDb(upsert(now.current.db, { ...d, gotAt: Date.now() }), true); }
        },
    });
    const live = useMemo(() => new Set(db.filter(d => near(d).some(key => host.has(key))).map(d => d.id)), [db, guests]); // eslint-disable-line
    const giveClass = (info) => { setKlass(info); save(CLASS_KEY, info); const n = host.all({ type: 'room', v: LINK_VERSION, ...info }); toast(!info.theme && !info.goal && !info.paper ? '配るのをやめました' : n ? `${n}人に配りました` : 'つながった児童に、これから配ります'); };

    /* ---- 一覧 ---- */
    const counts = useMemo(() => { const c = { all: db.length, submitted: 0, rework: 0, completed: 0, draft: 0 }; for (const d of db) c[listOf(d)]++; return c; }, [db]);
    const classes = useMemo(() => Array.from(new Set(db.map(d => d.class.trim()).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'ja', { numeric: true })), [db]);
    const day = (v, end) => { const t = v ? new Date(`${v}T${end ? '23:59:59.999' : '00:00:00'}`).getTime() : NaN; return Number.isNaN(t) ? null : t; };
    const rows = useMemo(() => {
        const word = q.trim().toLowerCase(), from = day(only.from), to = day(only.to, true);
        return db.filter(d => (tab === 'all' || listOf(d) === tab) && (!only.klass || d.class.trim() === only.klass)
            && (from === null || (d.updatedTimestamp || 0) >= from) && (to === null || (d.updatedTimestamp || Infinity) <= to)
            && (!word || `${d.name}\n${d.class}\n${d.title}\n${d.content}`.toLowerCase().includes(word))).sort(SORTS[only.sort][1]);
    }, [db, tab, q, only]);
    const filtered = !!(only.klass || only.from || only.to);
    // 選んだ作品。見えている順（印刷や文集も、この順になる）
    const picked = [...rows, ...db.filter(d => !rows.includes(d))].filter(d => checked.has(d.id));
    // くらべる印（返したあとで、本文が変わったか）
    const rewritten = (d) => { const b = d.correction || d.returnedText ? lastSeenText(d) : ''; return !!b && b !== d.content; };
    const changed = useMemo(() => Object.fromEntries(db.map(d => [d.id, rewritten(d)])), [db]);

    const cur = db.find(d => d.id === sel) || null;
    const marks = useMemo(() => (cur ? marksOf(cur) : NONE), [cur && cur.correction, cur && cur.content]);
    const choose = (id) => { const d = get(id); closePen(); setSel(id); setOn(null); setSide('paper'); setDetail(true); if (d) setView(listOf(d) === 'submitted' && rewritten(d) && d.returnedAt ? 'diff' : 'paper'); };
    const move = (step) => { const i = rows.findIndex(d => d.id === sel), next = rows[i < 0 ? 0 : i + step]; if (next) choose(next.id); };
    // 広い画面では、はじめの 1 つを開いておく
    useEffect(() => { if (!hidden && mid && !cur && rows.length) { setSel(rows[0].id); setView(changed[rows[0].id] && rows[0].returnedAt ? 'diff' : 'paper'); } }, [hidden, mid, rows, cur]); // eslint-disable-line
    useEffect(() => { if (hidden) return undefined; const t = setInterval(() => tick(n => n + 1), 30000); return () => clearInterval(t); }, [hidden]);

    /* ---- 赤ペン ---- */
    const setMarks = (id, change) => { const d = get(id); if (!d) return; const next = editMarks(d, marksOf(d), change); setOne(next); tell(next); };
    // 書いているあいだに児童の文が変わっても、えらんだ言葉からずれないようにする。その言葉が消えていたら、すぐとなりの 1 字を指す
    useLayoutEffect(() => {
        if (!pen || !cur || pen.base === cur.content) return;
        const text = cur.content, [x] = getAdjustedCorrections(pen.base, text, [{ start: pen.start, end: pen.end }]), start = Math.min(x.start, Math.max(0, text.length - 1));
        setPen({ ...pen, start, end: Math.max(x.end, Math.min(text.length, start + 1)), base: text });
    }, [pen, cur && cur.content]); // eslint-disable-line
    // 知らせの「見る」「つぎの作品」をおしたときに動くのは、知らせが出たときの関数。いま書いている赤ペンは、かならずここから読む
    penNow.current = { pen, marks };
    /** 赤ペンを書く欄を閉じる。書きかけの言葉があったら、もどせるようにする */
    const closePen = () => {
        const { pen: back, marks: all } = penNow.current;
        if (!back) return;
        const text = back.text.trim(), old = all.find(m => m.id === back.id);
        setPen(null); penNow.current = { pen: null, marks: all };
        if (text && !(old && cleanComment(old.comment).trim() === text)) toast('書きかけの赤ペンを閉じました', 'info', { label: 'もどす', run: () => { if (!get(back.work)) return; closePen(); setSel(back.work); setView('paper'); setSide('paper'); setDetail(true); setPen(back); } });
    };
    const savePen = () => {
        const c = pen.text.trim();
        if (!cur || !c) return;
        if (marks.some(m => m.id === pen.id)) setMarks(cur.id, items => items.map(x => (x.id === pen.id ? { ...x, start: pen.start, end: pen.end, kind: pen.kind, comment: c, originalText: cur.content.slice(pen.start, pen.end), status: 'active' } : x)));
        else { const id = uuid(); setMarks(cur.id, items => [...items, { id, start: pen.start, end: pen.end, kind: pen.kind, comment: c, originalText: cur.content.slice(pen.start, pen.end), status: 'active' }]); setOn(id); }
        setPen(null);
    };
    const deletePen = () => {
        const id = cur.id, gone = marks.find(m => m.id === pen.id);
        setMarks(id, items => items.filter(x => x.id !== pen.id)); setPen(null); setOn(null);
        toast('赤ペンを消しました', 'success', { label: 'もどす', run: () => setMarks(id, items => [...items, gone]) });
    };
    const editPen = (m) => { closePen(); setOn(m.id); setView('paper'); setSide('paper'); setPen({ work: cur.id, id: m.id, start: m.start, end: m.end, kind: m.kind, text: cleanComment(m.comment), base: cur.content }); };
    const changePen = (v) => setPen(p => ({ ...p, ...v }));
    const keepPhrase = (kind, w) => { const n = { ...phrases, [kind]: [w, ...phrases[kind]].slice(0, 40) }; setPhrases(n); save(PHRASES_KEY, n); toast('いつもの言葉に加えました'); };
    const touch = (id, patch) => { const d = get(id); if (d) setOne({ ...d, ...patch, teacherAt: timeAfter(d.teacherAt) }); };

    /* ---- 返す ---- */
    const give = (ids, status) => {
        let near = 0;
        const list = now.current.db.map(d => (ids.includes(d.id) ? giveBack(d, status, marksOf(d)) : d));
        const ok = setDb(list);
        for (const d of list) if (ids.includes(d.id) && tell(d, true)) near++;
        const what = status === 'completed' ? '「完了」にしました' : '「再提出」で返しました', far = ids.length - near;
        const next = ids.length === 1 && rows.filter(d => d.id !== ids[0])[Math.min(Math.max(0, rows.findIndex(d => d.id === ids[0])), rows.length - 2)];
        toast(`${ids.length > 1 ? `${ids.length}件を` : ''}${what}${far ? `。${ids.length > 1 ? `${far}件は、` : ''}児童がつながったときに届きます` : ''}${ok ? '' : '。ただし、この端末にはしまえていません'}`, ok ? 'success' : 'error', next ? { label: 'つぎの作品', run: () => choose(next.id) } : undefined);
    };
    const giveMany = async (status) => {
        const name = status === 'completed' ? '完了' : '再提出';
        if (await ask({ title: `まとめて「${name}」にしますか？`, text: `選んだ ${picked.length}件を「${name}」にして、児童に返します。`, yes: `「${name}」にする`, no: 'やめる', tone: status === 'completed' ? 'good' : 'red' })) { give(picked.map(d => d.id), status); setChecked(new Set()); }
    };
    const remove = async (list) => {
        if (!list.length || !await ask({ title: list.length > 1 ? `${list.length}件の作品を消しますか？` : 'この作品を消しますか？', text: `この端末の一覧から消します。児童の端末にある作品は消えません。${list.length > 1 ? '' : `\n「${list[0].title || '無題'}」${list[0].name}`}`, yes: '消す', no: 'やめる', tone: 'red' })) return;
        const ids = new Set(list.map(d => d.id));
        setDb(now.current.db.filter(d => !ids.has(d.id)));
        setChecked(new Set()); if (ids.has(sel)) { setPen(null); setSel(null); setDetail(false); }
        toast(`${list.length}件を消しました`, 'success', { label: 'もどす', run: () => setDb([...list, ...now.current.db.filter(d => !ids.has(d.id))]) });
    };

    /* ---- ファイル ---- */
    const exportWork = (d) => { downloadText(`${d.name || '名前なし'}_${d.title || '作文'}_赤ペン.json`, JSON.stringify(forStudent(d), null, 2)); toast('児童に渡すファイルを保存しました。児童は「作品」の「ファイルを開く」で読みこめます。'); };
    const backup = (list) => { downloadText(`原稿用紙Pro_控え_${today()}.json`, JSON.stringify({ app: 'genko-pro', kind: 'backup', v: 1, at: Date.now(), drafts: list, phrases, klass })); toast(`${list.length}件の作品を、ファイルに保存しました`); };
    const takeFiles = (list) => {
        const isWork = (d) => d && typeof d === 'object' && !Array.isArray(d) && typeof d.content === 'string';
        let all = now.current.db, added = 0, renewed = 0, bad = 0, same = 0, first = null;
        const works = [];
        for (const { data } of list) {
            if (data && Array.isArray(data.drafts)) {
                // 児童の端末で、作品をぜんぶファイルにしたもの（kind が work）なら、1 つずつ、だれの作品かを確かめて足す。ごみ箱のものは入れない
                const kid = data.kind === 'work', r = mergeLists(all, data.drafts.filter(d => isWork(d) && !(kid && d.deletedAt)).map(kid ? admitWork : admitDraft), kid ? claim : undefined);
                all = r.list; added += r.added; renewed += r.renewed;
                if (data.phrases && typeof data.phrases === 'object') { const n = {}; for (const [k] of KINDS) n[k] = Array.from(new Set([...phrases[k], ...(Array.isArray(data.phrases[k]) ? data.phrases[k].filter(x => typeof x === 'string') : [])])); setPhrases(n); save(PHRASES_KEY, n); }
            } else if (isWork(data)) works.push(admitWork(data)); else bad++;
        }
        for (const w of works) {
            const d = claim(all, w), mine = all.find(x => x.id === d.id), next = fromFile(mine, d);
            first = first || next.id;
            if (next === mine) { same++; continue; }
            all = upsert(all, next); if (mine) renewed++; else added++;
        }
        if (added + renewed) setDb(all);
        const notes = [same && `${same}件は、この端末にあるもののほうが新しいか同じなので、そのままにしました`, bad && `${bad}個のファイルは読めませんでした`].filter(Boolean).join('。');
        toast(added + renewed ? `${added}件を加え、${renewed}件を新しくしました${notes ? `（${notes}）` : ''}` : notes || '読みこめる作品がありませんでした', added + renewed ? 'success' : same ? 'info' : 'error');
        if (works.length === 1) choose(first);
    };
    const addSamples = () => { setDb([...sampleDrafts(), ...now.current.db.filter(d => !d.sample)]); setTab('submitted'); setOpen(null); choose('sample-1'); toast('おためし用の作品を 3つ入れました。赤ペンや AI添削をためせます。'); };

    /* ---- 印刷 ---- */
    const sheet = { ...settings, ...(klass.paper || {}) };      // 用紙を決めていない作品（おためし用・前の版のもの）は、画面と同じく、クラスに配っている用紙で
    const printWorks = (list, opt = {}) => { if (list.length) print({ drafts: list, settings: sheet, opt }); };
    printTarget.current.teacher = () => (cur ? { drafts: [cur], settings: sheet, opt: {} } : null);

    /* ---- AI添削の流れ： 準備がまだなら準備 → 1 作品ずつ読む → 先生がたしかめて選ぶ → 児童へ届く ---- */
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
                const already = marksOf(d);
                results.push({ draft: d, items: items.filter(x => !already.some(c => c.start < x.end && x.start < c.end && cleanComment(c.comment) === x.comment)) });
            }
        } catch (e) { if (!stopped) message = e.message; }
        finally { aiStop.current = null; aiBusy.current = false; sleepOk(); setAiRun(null); }
        const found = results.filter(r => r.items.length > 0);
        if (failed.length && targets.length > 1) ask({ title: '読めなかった作品があります', no: null, yes: '分かりました', text: `${failed.slice(0, 5).join('、')}${failed.length > 5 ? ` ほか${failed.length - 5}人` : ''}：${message}${inRow > 1 ? '\nここで止めたので、このあとの作品は読んでいません。' : ''}` });
        else if (message) toast(message, 'error');
        else if (stopped) toast('AI添削をやめました', 'info');
        else if (found.length === 0) toast('AI の提案はありませんでした');
        setAiQueue({ list: found, at: 0 });
    };
    const closeAi = async () => {
        const left = aiQueue.list.length - aiQueue.at;
        if (left > 1 && !await ask({ title: 'たしかめを終わりますか？', text: `まだ見ていない提案が ${left}人分あります。閉じると消えます。もう一度 AI に読ませれば、また出せます。`, yes: '終わる', no: 'つづける' })) return;
        setAiQueue({ list: [], at: 0 });
    };
    const nextAi = () => setAiQueue(x => (x.at + 1 < x.list.length ? { ...x, at: x.at + 1 } : { list: [], at: 0 }));
    const applyAi = (entry, chosen) => {
        // たしかめている間に児童が書き直して出し直すことがあるので、いまの本文に合わせてからつける
        const d = get(entry.draft.id);
        if (!d) { toast('この作品は見つかりませんでした', 'error'); nextAi(); return; }
        const before = entry.draft.content, text = d.content;
        const moved = getAdjustedCorrections(before, text, chosen.map(x => ({ id: uuid(), start: x.start, end: x.end, kind: aiKind(x), comment: '【AI】' + x.comment.trim(), originalText: before.slice(x.start, x.end), status: 'active' })));
        // 書き直して、もう言葉が変わっているところには、つけない
        const added = moved.filter(c => c.end > c.start && text.slice(c.start, c.end) === c.originalText);
        const note = moved.length > added.length ? `児童が書き直したところの${moved.length - added.length}件は、つけませんでした` : '';
        if (added.length) setMarks(d.id, items => [...items, ...added]);
        toast(added.length ? `${added.length}件のAI提案をつけました${note ? `（${note}）` : ''}` : note, added.length ? 'success' : 'info');
        nextAi();
    };
    const aiMany = async () => { if (picked.length && await ask({ title: 'まとめて AI添削', text: `選んだ ${picked.length}件を、AI が順番に読みます。読み終わったら、提案を 1人ずつたしかめて、つけるものを選べます。`, yes: '始める', no: 'やめる' })) runAi(picked); };
    useEffect(() => () => { if (aiStop.current) aiStop.current(); }, []);

    /* ---- キーボード ---- */
    const allPicked = rows.length > 0 && rows.every(d => checked.has(d.id));
    const pickAll = () => setChecked(c => { const n = new Set(c); for (const d of rows) if (allPicked) n.delete(d.id); else n.add(d.id); return n; });
    const keys = useRef(null);
    keys.current = (e) => {
        if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName) || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
        if (modalStack.length || open === 'board' || open === 'show' || document.querySelector('[role="menu"]')) return;       // うしろの作品が動かないように
        if (pen && e.key !== 'Escape') return;      // 赤ペンを書いている途中（欄の外を選んでいても）。「r」を打ったつもりが、作品を返してしまわないように
        const k = e.key === '?' ? '?' : e.key.toLowerCase(), S = e.shiftKey, does = {
            '?': () => setOpen('keys'), s: () => !S && pickAll(), arrowup: () => move(-1), arrowdown: () => move(1), escape: () => { closePen(); setOn(null); },
            p: () => (S ? printWorks(picked) : cur && printWorks([cur])), a: () => (S ? aiMany() : cur && runAi([cur])),
            c: () => !S && cur && give([cur.id], 'completed'), r: () => !S && cur && give([cur.id], 'rework'), v: () => setView(v => (v === 'paper' ? 'diff' : 'paper')),
        };
        if (does[k]) { e.preventDefault(); does[k](); }
    };
    useEffect(() => {
        if (hidden) return undefined;
        const on1 = (e) => keys.current(e);
        window.addEventListener('keydown', on1);
        return () => window.removeEventListener('keydown', on1);
    }, [hidden]);
    const flush = useRef(null); flush.current = () => { drain(); keepNow(); };
    useEffect(() => {
        const bye = () => flush.current(), away = () => { if (document.visibilityState === 'hidden') flush.current(); };
        window.addEventListener('pagehide', bye); document.addEventListener('visibilitychange', away);
        return () => { window.removeEventListener('pagehide', bye); document.removeEventListener('visibilitychange', away); };
    }, []);
    if (hidden) return null;

    const paper = { ...sheet, ...((cur && cur.paper) || {}) };
    const editor = pen && cur && <MarkEditor wide={wide} pen={pen} onChange={changePen} content={cur.content} phrases={phrases} onKeepPhrase={keepPhrase} onSave={savePen} onCancel={closePen} onDelete={deletePen} />;
    const size = cur && sheetsOf(parseGenkoPaper(cur.title, cur.class, cur.name, cur.content, paper).used, linesPerPageOf(paper.charsPerLine));
    const sent = !cur ? null : isReturned(cur)
        ? <><i className={`bi ${cur.gotAt ? 'bi-check-circle-fill text-emerald-700' : 'bi-send'} mr-1`} aria-hidden="true"></i>{ago(cur.returnedAt || cur.updatedTimestamp)}に返しました{cur.gotAt ? '（児童に届いています）' : live.has(cur.id) ? '' : '（つながったときに届きます）'}</>
        : listOf(cur) === 'draft' ? <><i className="bi bi-pencil mr-1" aria-hidden="true"></i>児童が書いている途中です（{ago(cur.updatedTimestamp)}）</> : null;
    const roomItems = [
        { icon: 'bi-fullscreen', text: '大きく映す', run: () => setOpen('board') },
        { icon: 'bi-link-45deg', text: 'つなぐためのリンクをコピー', run: async () => toast(await copyText(roomLink(room.code)) ? 'リンクをコピーしました。クラスルームなどに貼れます' : 'コピーできませんでした') },
        { icon: 'bi-megaphone', text: 'クラスへ配る（お題・めあて・用紙）', run: () => setOpen('class') },
        { icon: 'bi-x-circle', text: '部屋を閉じる', tone: 'danger', run: async () => { if (await ask({ title: '部屋を閉じますか？', text: '児童とのつながりが切れます。届いた作品は、この端末に残ります。', yes: '閉じる', no: 'やめる', tone: 'red' })) closeRoom(); } },
    ];
    const startRoom = () => { openRoom(); setOpen('board'); }, stopRoom = () => { closeRoom(); setOpen(null); };
    const openingItems = [{ icon: 'bi-fullscreen', text: '大きく映す', run: () => setOpen('board') }, { icon: 'bi-x-circle', text: '開くのをやめる', tone: 'danger', run: stopRoom }];
    const workItems = cur && [
        { icon: 'bi-printer', text: '印刷（作文だけ）', run: () => printWorks([cur]) },
        { icon: 'bi-printer-fill', text: '印刷（赤ペンとコメントもつける）', run: () => printWorks([cur], { marks: true }) },
        { icon: 'bi-easel', text: '大きく映す（名前なし）', run: () => setOpen('show') },
        { icon: 'bi-download', text: '児童に渡すファイルにする', run: () => exportWork(cur) },
        { icon: 'bi-copy', text: '文をコピーする', run: async () => toast(await copyText(`${cur.title}\n${cur.content}`) ? '文をコピーしました' : 'コピーできませんでした') },
        { icon: 'bi-trash3', text: '一覧から消す', tone: 'danger', run: () => remove([cur]) },
    ];
    const guide = (
        <div className="m-auto max-w-lg text-center">
            <h2 className="text-xl font-bold text-slate-900">はじめての方へ</h2>
            <ol className="mt-4 space-y-2 text-left text-slate-800 leading-relaxed list-decimal pl-6">
                <li>「部屋を開く」を押すと、<b>あいことば</b>が出ます。</li>
                <li>児童は「先生と つなぐ」を押して、あいことばを入れます。</li>
                <li>児童が「提出する」を押すと、ここに作品がならびます。原稿用紙の字をなぞると、赤ペンを入れられます。</li>
            </ol>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
                {room.state === 'off' && <Btn tone="red" icon="bi-broadcast" onClick={startRoom}>部屋を開く</Btn>}
                <Btn icon="bi-journal-text" onClick={addSamples}>おためし用の作品でためす</Btn>
                <Btn icon="bi-file-earmark-arrow-up" onClick={() => files.current.click()}>児童のファイルを読みこむ</Btn>
            </div>
        </div>
    );
    const showList = mid || !detail || !cur, showWork = mid || (detail && cur);

    return (
        <div className="teacher flex-1 min-h-0 flex flex-col">
            <header className="shrink-0 flex items-center gap-1.5 sm:gap-2 px-2 sm:px-3 h-14 bg-white border-b-[3px] border-rose-700 kb-hide">
                <h1 className="flex items-center gap-2 min-w-0 font-bold text-rose-800 mr-auto">
                    <span className="shrink-0 w-9 h-9 rounded-xl bg-rose-700 text-white text-xl flex items-center justify-center"><i className="bi bi-person-gear" aria-hidden="true"></i></span>
                    <span className="truncate text-lg max-sm:sr-only">先生用<span className="max-lg:hidden">　オンライン原稿用紙</span></span>
                </h1>
                {room.state === 'off' ? <Btn tone="red" icon="bi-broadcast" onClick={startRoom}>部屋を開く</Btn>
                    : room.state === 'opening' ? <Menu label={room.why ? '部屋を開けていません' : '部屋を開いています'} icon={room.why ? 'bi-exclamation-triangle-fill' : 'bi-arrow-repeat animate-spin'} items={openingItems}>{room.why ? '開けていません' : '開いています…'}</Menu>
                    : <Menu label={`開いている部屋。あいことば ${formatRoomCode(room.code)}、${guests.length}人`} icon="bi-broadcast" items={roomItems}><span className="font-mono text-lg tracking-wide whitespace-nowrap">{formatRoomCode(room.code)}</span><span className="ml-2 whitespace-nowrap text-emerald-800"><i className="bi bi-people-fill" aria-hidden="true"></i> {guests.length}人</span></Menu>}
                {mid ? <>
                    <Btn tone="ghost" icon="bi-gear" onClick={() => setOpen('settings')}>設定</Btn>
                    <Btn icon="bi-pencil-square" onClick={goStudent}>児童の画面へ</Btn>
                </> : <Menu label="メニュー" icon="bi-list" tone="ghost" className="text-2xl !px-0" items={[{ icon: 'bi-gear', text: '設定', run: () => setOpen('settings') }, { icon: 'bi-pencil-square', text: '児童の画面へ', run: goStudent }]} />}
            </header>
            {s.full && <FullBar text="この端末にしまえていません。閉じる前に控えをとって、作品をへらしてください。">
                <Btn tone="red" icon="bi-download" onClick={() => backup(now.current.db)}>控えをとる</Btn>
                {counts.completed > 0 && <Btn icon="bi-check2-square" className="max-sm:!hidden" onClick={() => { setTab('completed'); setDetail(false); setChecked(new Set(db.filter(d => d.status === 'completed').map(d => d.id))); }}>完了した作品を選ぶ</Btn>}
            </FullBar>}

            <main className="flex-1 min-h-0 flex">
                {showList && (
                    <section aria-label="作品の一覧" className={`flex flex-col min-h-0 bg-white ${mid ? 'w-[300px] shrink-0 border-r border-slate-300' : 'flex-1'}`}>
                        {/* 低い画面や、せまい画面でしぼりこみを開いたときは、さがす欄も一覧といっしょに流す（一覧が見えなくならないように） */}
                        <div className={`flex-1 min-h-0 ${low || (more && !mid) ? 'overflow-y-auto' : 'flex flex-col'}`}>
                        <div className="shrink-0 p-2 space-y-2 border-b border-slate-300 bg-slate-50">
                            <div role="tablist" aria-label="作品の状態" className="flex flex-wrap gap-1">
                                {LISTS.map(([v, t]) => <button key={v} type="button" role="tab" aria-selected={tab === v} onClick={() => setTab(v)} className={`min-h-[44px] px-2.5 rounded-xl border text-sm font-bold whitespace-nowrap ${tab === v ? 'bg-rose-700 border-rose-700 text-white' : 'bg-white border-slate-300 text-slate-700 hover:bg-rose-50'}`}>{t} {counts[v]}</button>)}
                            </div>
                            <div className="flex gap-1.5">
                                <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="名前・題名・本文" aria-label="作品をさがす" className="field flex-1 min-w-0" />
                                <Btn icon="bi-funnel" label="ならべ方・しぼりこみ" aria-expanded={more} onClick={() => setMore(v => !v)} className={filtered ? '!border-rose-700 !text-rose-800' : ''} />
                            </div>
                            {more && (
                                <div className="grid gap-1.5 min-[560px]:max-md:grid-cols-2 min-[560px]:max-md:gap-x-4 text-sm font-bold text-slate-800">
                                    <label className="flex items-center gap-2"><span className="w-20 shrink-0">ならべ方</span><select value={only.sort} onChange={e => setOnly({ ...only, sort: e.target.value })} className="field flex-1 min-w-0">{Object.entries(SORTS).map(([v, [t]]) => <option key={v} value={v}>{t}</option>)}</select></label>
                                    {classes.length > 0 && <label className="flex items-center gap-2"><span className="w-20 shrink-0">学級</span><select value={only.klass} onChange={e => setOnly({ ...only, klass: e.target.value })} className="field flex-1 min-w-0"><option value="">すべての学級</option>{classes.map(c => <option key={c} value={c}>{c}</option>)}</select></label>}
                                    <label className="flex items-center gap-2"><span className="w-20 shrink-0">この日から</span><input type="date" value={only.from} onChange={e => setOnly({ ...only, from: e.target.value })} className="field flex-1 min-w-0" /></label>
                                    <label className="flex items-center gap-2"><span className="w-20 shrink-0">この日まで</span><input type="date" value={only.to} onChange={e => setOnly({ ...only, to: e.target.value })} className="field flex-1 min-w-0" /></label>
                                    {filtered && <Btn onClick={() => setOnly({ klass: '', sort: only.sort, from: '', to: '' })} className="min-[560px]:max-md:col-span-2">しぼりこみをやめる</Btn>}
                                </div>
                            )}
                        </div>
                        <ul className={low || (more && !mid) ? '' : 'flex-1 min-h-0 overflow-y-auto'}>
                            {rows.length === 0 && <li className="p-5 text-center text-slate-700 leading-relaxed">{!mid && !db.length ? guide : q || filtered ? '見つかりませんでした' : LISTS.find(x => x[0] === tab)[2]}</li>}
                            {rows.map(d => (
                                <li key={d.id} aria-current={sel === d.id} className={`flex items-stretch border-b border-slate-200 border-l-4 ${sel === d.id && mid ? 'bg-rose-50 border-l-rose-700' : 'border-l-transparent'}`}>
                                    <label className="shrink-0 w-11 flex items-center justify-center cursor-pointer"><input type="checkbox" checked={checked.has(d.id)} onChange={() => setChecked(c => { const n = new Set(c); if (!n.delete(d.id)) n.add(d.id); return n; })} aria-label={`${d.name || '名前なし'}の作品を選ぶ`} className="w-5 h-5 accent-rose-700 cursor-pointer" /></label>
                                    <button type="button" onClick={() => choose(d.id)} className="flex-1 min-w-0 py-2 pr-2 text-left hover:bg-rose-50/60">
                                        <span className="flex items-center gap-1.5">
                                            {live.has(d.id) && <i className="shrink-0 w-2.5 h-2.5 rounded-full bg-emerald-600" role="img" aria-label="つながっています"></i>}
                                            <b className="min-w-0 truncate text-slate-900">{d.name || '名前なし'}</b><span className="shrink-0 max-w-[6rem] truncate text-sm text-slate-600">{d.class}</span>
                                            <span className="ml-auto shrink-0">{tab === 'all' ? <StatusChip draft={d} plain /> : <span className="text-xs text-slate-600">{ago(d.updatedTimestamp)}</span>}</span>
                                        </span>
                                        <span className="flex items-center gap-2 text-sm text-slate-700">
                                            <span className="min-w-0 truncate flex-1">{d.title || '（無題）'}</span>
                                            {changed[d.id] && <span className="shrink-0 text-blue-800 font-bold text-xs"><i className="bi bi-file-diff" aria-hidden="true"></i> 書き直し</span>}
                                            <span className="shrink-0 text-xs text-slate-600">{countChars(d.content)}字</span>
                                        </span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                        </div>
                        {rows.length > 0 && (
                            <div className="shrink-0 p-2 border-t border-slate-300 bg-slate-50 flex flex-wrap items-center gap-1.5">
                                <label className="flex items-center gap-2 min-h-[44px] pl-2 pr-1 text-sm font-bold text-slate-800 cursor-pointer"><input type="checkbox" checked={allPicked} onChange={pickAll} className="w-5 h-5 accent-rose-700" />{picked.length ? `${picked.length}件` : 'ぜんぶ選ぶ'}</label>
                                {picked.length > 0 && <>
                                    <Btn tone="ai" icon="bi-magic" onClick={aiMany} className="ml-auto text-sm">AI添削</Btn>
                                    <Menu label="選んだ作品をまとめて" items={[
                                        { icon: 'bi-check-lg', text: 'まとめて「完了」にする', run: () => giveMany('completed') },
                                        { icon: 'bi-arrow-return-left', text: 'まとめて「再提出」で返す', run: () => giveMany('rework') },
                                        { icon: 'bi-printer', text: '印刷（作文だけ）', run: () => printWorks(picked) },
                                        { icon: 'bi-printer-fill', text: '印刷（赤ペンとコメントもつける）', run: () => printWorks(picked, { marks: true }) },
                                        { icon: 'bi-book', text: '文集にして印刷（もくじつき）', run: () => printWorks(picked, { index: true }) },
                                        { icon: 'bi-download', text: 'ファイルに保存する', run: () => backup(picked) },
                                        { icon: 'bi-trash3', text: '一覧から消す', tone: 'danger', run: () => remove(picked) },
                                    ]} />
                                </>}
                            </div>
                        )}
                    </section>
                )}

                {showWork && (cur ? (
                    <section aria-label="選んだ作品" className="flex-1 min-w-0 min-h-0 flex flex-col">
                        {/* 低い画面では、赤ペンを書くあいだ、上の 2 段をたたんで、書くところを広くする */}
                        {!(low && !wide && editor) && <div className="shrink-0 flex items-center gap-1.5 sm:gap-2 px-2 sm:px-3 py-1.5 bg-white border-b border-slate-300 kb-hide">
                            {!mid && <Btn tone="ghost" icon="bi-chevron-left" label="一覧にもどる" onClick={() => setDetail(false)} className="!px-0 text-xl" />}
                            <div className="flex-1 min-w-0">
                                <h2 className="font-bold text-slate-900 truncate">{cur.name || '名前なし'}<span className="ml-2 text-sm font-normal text-slate-600">{cur.class}</span></h2>
                                <p className="text-sm text-slate-700 truncate">「{cur.title || '無題'}」　{countChars(cur.content)}字・{size.sheets > 0 && `${size.sheets}枚と`}{size.rows}行</p>
                            </div>
                            <StatusChip draft={cur} plain />
                            {wide && <Tabs label="見せ方" tone="rose" value={view} onChange={v => { closePen(); setView(v); }} items={[['paper', '原稿用紙'], ['diff', 'くらべる']]} className="text-sm" />}
                            <Btn tone="ai" icon="bi-magic" label="AI添削" onClick={() => runAi([cur])}>{mid ? 'AI添削' : 'AI'}</Btn>
                            <Menu label="この作品の ほかの操作" items={workItems} />
                        </div>}
                        {!wide && !(low && editor) && <Tabs label="見せ方" tone="rose" value={side === 'marks' ? 'marks' : view} onChange={v => { closePen(); if (v === 'marks') setSide('marks'); else { setSide('paper'); setView(v); } }} items={[['paper', '原稿用紙'], ['diff', 'くらべる'], ['marks', `返す・赤ペン ${marks.length}`]]} className="shrink-0 m-1.5 text-sm whitespace-nowrap [&>button]:!px-1.5 kb-hide" />}
                        <div className="flex-1 min-h-0 flex">
                            {(wide || side === 'paper') && (view === 'paper' ? (
                                <PaperPane draft={cur} settings={paper} marks={marks} showDone on={pen ? pen.id : on} look={pen ? pen.start : (marks.find(m => m.id === on) || { start: null }).start} pick={pen ? [pen.start, pen.end] : null} label={`${cur.name}さんの原稿用紙`}
                                    onPick={(start, end) => { const p = pen && !pen.id ? pen : null; if (!p) closePen(); setOn(null); setPen({ work: cur.id, kind: pen ? pen.kind : 'fix', text: p ? p.text : '', start, end, base: cur.content }); }}
                                    onMark={pen && !pen.id && pen.text.trim() ? undefined : m => { if (!wide) { editPen(m); return; } closePen(); setOn(m.id); }} className="flex-1">
                                    {!wide && editor && <div className="absolute inset-x-0 bottom-0 z-20 p-1.5 max-h-full overflow-y-auto">{editor}</div>}
                                </PaperPane>
                            ) : <div className="relative flex-1 min-w-0">{lastSeenText(cur) ? <DiffViewer key={cur.id} before={lastSeenText(cur)} now={cur.content} /> : <p className="p-8 text-center text-slate-700 leading-relaxed">まだ返していないので、くらべるもとの文がありません。<br />返したあとで児童が書き直すと、どこが変わったかを見られます。</p>}</div>)}
                            {(wide || side === 'marks') && <MarksPanel key={cur.id} draft={cur} marks={marks} on={pen ? pen.id : on} onPickMark={m => { closePen(); setOn(m.id); setView('paper'); if (!wide) setSide('paper'); }} onEdit={editPen} editor={wide && editor} sent={sent}
                                onNote={note => { const d = get(cur.id); if (d && d.note !== note) touch(cur.id, { note }); }} onStamp={stamp => touch(cur.id, { stamp })} onGive={status => give([cur.id], status)} className={wide ? 'w-[340px] shrink-0 border-l border-slate-300' : 'flex-1'} />}
                        </div>
                    </section>
                ) : (
                    <section className="flex-1 min-w-0 overflow-auto p-4 flex">{db.length ? <p className="m-auto text-slate-800">一覧から作品を選んでください</p> : guide}</section>
                ))}
            </main>
            <input ref={files} type="file" accept=".json,application/json" multiple hidden onChange={async e => { const list = await readFiles(e.target.files); e.target.value = ''; takeFiles(list); }} />

            {open === 'board' && room.state !== 'off' && <RoomBoard code={room.code} opening={room.state === 'opening'} stuck={!!room.why} count={guests.length} theme={klass.theme} onStop={stopRoom} onClose={() => setOpen(null)} toast={toast} />}
            {open === 'show' && cur && <ShowBoard draft={cur} settings={paper} marks={marks} onClose={() => setOpen(null)} onMove={move} hasPrev={rows.findIndex(d => d.id === sel) > 0} hasNext={rows.findIndex(d => d.id === sel) < rows.length - 1} />}
            <ClassModal isOpen={open === 'class'} onClose={() => setOpen(null)} info={klass} settings={settings} count={guests.length} onSend={giveClass} />
            <TeacherSettingsModal isOpen={open === 'settings'} onClose={() => setOpen(null)} settings={settings} setSettings={setSettings} toast={toast} db={db} phrases={phrases} onPhrases={n => { setPhrases(n); save(PHRASES_KEY, n); }}
                onBackup={() => backup(now.current.db)} onFiles={() => files.current.click()} onSamples={addSamples} onWipe={() => { setDb([]); setSel(null); setDetail(false); setChecked(new Set()); }} />
            <Modal isOpen={open === 'keys'} onClose={() => setOpen(null)} title={<><i className="bi bi-keyboard mr-2" aria-hidden="true"></i>キーボードでの操作</>} maxWidth="max-w-md">
                <dl className="divide-y divide-slate-200">{SHORTCUTS.map(([t, k]) => <div key={t} className="flex items-center justify-between gap-3 py-2"><dt className="text-slate-800">{t}</dt><dd className="shrink-0 px-2 py-1 rounded-lg bg-slate-100 border border-slate-300 font-mono text-sm">{k}</dd></div>)}</dl>
            </Modal>

            <Modal keepOpen isOpen={!!aiPrepareFor} onClose={() => setAiPrepareFor(null)} title={<><i className="bi bi-magic text-amber-700 mr-2" aria-hidden="true"></i>AI添削の準備（はじめの1回だけ）</>} maxWidth="max-w-md">
                <AiPreparePanel showToast={toast} onReady={() => { const targets = aiPrepareFor; setAiPrepareFor(null); toast('AI の準備ができました'); runAi(targets || []); }} />
            </Modal>
            <Modal keepOpen isOpen={!!aiRun} onClose={() => { if (aiStop.current) aiStop.current(); }} title={<><i className="bi bi-magic text-amber-700 mr-2" aria-hidden="true"></i>AI が読んでいます</>} maxWidth="max-w-md">
                {aiRun && (
                    <div className="space-y-4">
                        <p className="font-bold text-slate-800 truncate">{aiRun.label}</p>
                        <AiProgress value={aiRun.value} text={aiRun.text} />
                        <Btn onClick={() => { if (aiStop.current) aiStop.current(); }} className="w-full">やめる</Btn>
                    </div>
                )}
            </Modal>
            {aiQueue.list[aiQueue.at] && <AiReviewModal key={aiQueue.list[aiQueue.at].draft.id} entry={aiQueue.list[aiQueue.at]} position={aiQueue.at + 1} total={aiQueue.list.length} onApply={chosen => applyAi(aiQueue.list[aiQueue.at], chosen)} onSkip={nextAi} onClose={closeAi} />}
        </div>
    );
};

const TeacherSettingsModal = ({ isOpen, onClose, settings, setSettings, toast, db, phrases, onPhrases, onBackup, onFiles, onSamples, onWipe }) => {
    // 合言葉はハッシュしか持っていないので、元の文字は入れられない。「変えるときだけ入力する」欄にする
    const [password, setPassword] = useState(''), [has, setHas] = useState(hasTeacherPassword());
    useEffect(() => { if (isOpen) { setPassword(''); setHas(hasTeacherPassword()); } }, [isOpen]);
    const savePassword = async () => {
        try { localStorage.setItem(TEACHER_PASS_HASH_KEY, await sha256Hex(password)); setHas(true); setPassword(''); toast('パスワードを決めました'); }
        catch (e) { toast(e.message || 'パスワードを保存できませんでした', 'error'); }
    };
    const wipe = async () => { if (await ask({ title: '届いた作品を、ぜんぶ消しますか？', text: `この端末にある ${db.length}件の作品と赤ペンが消えます。もとにはもどせません。\n先に「控えをファイルにとる」をしておくと安心です。`, yes: 'ぜんぶ消す', no: 'やめる', tone: 'red' })) { onWipe(); toast('ぜんぶ消しました'); } };
    const used = isOpen ? JSON.stringify(db).length : 0, percent = Math.min(100, Math.round((used * 2) / (10 * 1048576) * 100));     // localStorage は、だいたい 5MB（1 文字 2 バイトで 10MB）まで
    const own = KINDS.flatMap(([k, t]) => phrases[k].map(w => [k, t, w]));
    const H = ({ children }) => <h3 className="font-bold text-slate-900 mb-2">{children}</h3>;
    return (
        <Modal isOpen={isOpen} onClose={onClose} title={<><i className="bi bi-gear-fill text-rose-700 mr-2" aria-hidden="true"></i>先生用の設定</>} maxWidth="max-w-lg" foot={<Btn onClick={onClose} className="flex-1">閉じる</Btn>}>
            <div className="space-y-7">
                <section>
                    <H>この画面のパスワード<span className={`inline-block whitespace-nowrap ml-2 text-xs px-2 py-1 rounded-full ${has ? 'bg-emerald-100 text-emerald-900' : 'bg-slate-200 text-slate-800'}`}>{has ? '決めてあります' : 'まだ決めていません'}</span></H>
                    <form className="flex gap-2" onSubmit={e => { e.preventDefault(); if (password) savePassword(); }}>
                        <input type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete="new-password" aria-label="新しいパスワード" placeholder={has ? '変えるときだけ入れる' : '新しいパスワード'} className="field flex-1 min-w-0" />
                        <Btn tone="dark" type="submit" disabled={!password}>決める</Btn>
                    </form>
                    <p className="mt-1 text-sm text-slate-700 leading-relaxed">児童と同じ端末を使うときに決めておくと、児童が先生用の画面を開けません。もとの文字は、どこにも保存しません。</p>
                    {has && <button type="button" onClick={() => { localStorage.removeItem(TEACHER_PASS_HASH_KEY); setHas(false); toast('パスワードをなくしました。だれでも先生用の画面を開けます。'); }} className="min-h-[44px] text-sm font-bold text-rose-800 underline">パスワードをなくす</button>}
                </section>
                <section><H>AI添削の準備</H><AiPreparePanel showToast={toast} /></section>
                <section>
                    <H>用紙</H>
                    <PaperChoice value={settings} onChange={v => setSettings({ ...settings, ...v })} plain />
                    <p className="mt-2 text-sm text-slate-700 leading-relaxed">児童がつながって書いた作品は、児童の画面と同じ用紙で出ます。クラスの用紙をそろえるには「クラスへ配る」を使います。</p>
                </section>
                {own.length > 0 && <section>
                    <H>加えた「いつもの言葉」</H>
                    <ul className="space-y-1">{own.map(([k, t, w]) => <li key={k + w} className="flex items-center gap-2 pl-3 rounded-xl border border-slate-300"><span className="flex-1 min-w-0"><span className="text-xs text-slate-600 mr-2">{t}</span>{w}</span><Btn tone="ghost" icon="bi-trash3" label={`「${w}」を消す`} onClick={() => onPhrases({ ...phrases, [k]: phrases[k].filter(x => x !== w) })} /></li>)}</ul>
                </section>}
                <section>
                    <H>作品のデータ</H>
                    <p className="mb-2 text-sm text-slate-700 leading-relaxed">作品は、この端末のブラウザの中だけにあります（{db.length}件・入る量の約{percent}%）。ブラウザのデータを消すと、いっしょに消えます。学期の終わりなどに、控えをとってください。</p>
                    <div className="grid gap-2 sm:grid-cols-2">
                        <Btn icon="bi-download" disabled={!db.length} onClick={onBackup}>控えをファイルにとる</Btn>
                        <Btn icon="bi-file-earmark-arrow-up" onClick={onFiles}>控え・児童のファイルを読みこむ</Btn>
                        <Btn icon="bi-journal-text" onClick={onSamples}>おためし用の作品を入れる</Btn>
                        <Btn tone="danger" icon="bi-trash3" disabled={!db.length} onClick={wipe}>ぜんぶ消す</Btn>
                    </div>
                </section>
            </div>
        </Modal>
    );
};
