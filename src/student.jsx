/* student.jsx — 児童の画面。
 * 書いているものは、1 文字ごとに端末へしまう（AUTOSAVE_KEY）。少し手が止まったら、一覧に入れて、つながっていれば先生へも送る。 */

const TRASH_DAYS = 30;
const isLocked = (d) => d.status === 'submitted' || d.status === 'completed';
/** 前の版で返してもらった作品には、返された時刻が無い。入れておかないと、書き直すたびに「新しく返ってきた」に見える */
const withReturnTime = (d) => (isReturned(d) && !d.returnedAt ? { ...d, returnedAt: d.updatedTimestamp || 1 } : d);
/** 見なおしのきまり（AI添削と同じもの）。はじめて使うときに読む。端末にしまってあるので、オフラインでも動く */
let checker = null;
const loadChecker = () => checker || (checker = Promise.all([import(new URL('./ai/rules.js', document.baseURI).href), fetch('./ai/words.json').then(r => r.json())])
    .then(([rules, words]) => ({ rules, words })).catch(e => { checker = null; throw e; }));

/* ---- 道具のならび ---- */
const Tool = ({ icon, text, on, badge, onClick }) => (
    <button type="button" aria-pressed={on} onClick={onClick} className="tool">
        <i className={`bi ${icon}`} aria-hidden="true"></i><span>{furi(text)}</span>{badge > 0 && <b className="tool-no">{badge}</b>}
    </button>
);
/** 道具の中身。ふだんは書くところの上に、低い画面（beside）では原稿用紙の場所に出す */
const Panel = ({ label, onClose, beside, bare, children }) => (
    <section aria-label={plainText(label)} className={`min-h-0 flex flex-col bg-slate-50 animate-modal ${beside ? 'flex-1 min-w-0 rounded-2xl border border-slate-300 overflow-hidden' : 'shrink max-h-[52%] max-md:max-h-[58%] border-b border-slate-200'}`}>
        {/* bare … 小さい画面で、中身に自分の見出しがあるとき。閉じるのは、上の道具をもう一度おす */}
        {!bare && <div className="shrink-0 flex items-center pl-3 pr-1 pt-1">
            <h2 className="flex-1 font-bold text-slate-800">{furi(label)}</h2>
            <Btn tone="ghost" icon={beside ? 'bi-x-lg' : 'bi-chevron-up'} onClick={onClose} className="text-sm">とじる</Btn>
        </div>}
        <div className={`min-h-0 overflow-y-auto px-3 pb-3 ${bare ? 'pt-2' : ''}`}>{children}</div>
    </section>
);

// note は、ひとことと、スタンプ。赤ペンより先に、1 まい目として見せる
const KIND_WORDS = { note: ['ひとこと', null], fix: ['{直|なお}そう', 'なおした'], ask: ['{先生|せんせい}からの{問|と}いかけ', '{書|か}きたした'], good: ['ここが すてき！', null], hint: ['もう一度 {読|よ}んでみよう', 'これで いい'] };
/** 赤ペンや、見なおしの手がかりを、1 つずつ見る */
const MarkCard = ({ marks, at, onAt, text, onDone, onGo, locked }) => {
    const m = marks[Math.min(at, marks.length - 1)], i = marks.indexOf(m), [name, done] = KIND_WORDS[m.kind], note = m.kind === 'note';
    return (
        <div className="rounded-xl border border-slate-300 bg-white">
            <div className="flex items-center gap-2 pl-3 border-b border-slate-200">
                {note ? <i className="bi bi-chat-heart-fill text-rose-700" aria-hidden="true"></i> : <b className={`no-badge bg-${m.kind}`}>{m.no}</b>}
                <span className="flex-1 min-w-0 font-bold text-sm">{furi(name)}</span>
                <span className="text-sm text-slate-700 whitespace-nowrap">{i + 1} / {marks.length}</span>
                <Btn tone="ghost" icon="bi-chevron-left" label="前のコメント" disabled={i <= 0} onClick={() => onAt(i - 1)} className="!px-0" />
                <Btn tone="ghost" icon="bi-chevron-right" label="次のコメント" disabled={i >= marks.length - 1} onClick={() => onAt(i + 1)} className="!px-0" />
            </div>
            {note ? <div className="flex items-center gap-3 px-3 py-2" aria-live="polite">
                {m.stamp && <Stamp id={m.stamp} size={64} />}{m.text && <p className="font-bold text-slate-900 leading-relaxed whitespace-pre-line">{m.text}</p>}
            </div> : <div className="px-3 py-2 space-y-1" aria-live="polite">
                <p className="text-sm text-slate-700 leading-relaxed"><Snippet text={text} start={m.start} end={m.end} /></p>
                <p className="font-bold text-slate-900 leading-relaxed whitespace-pre-line">{cleanComment(m.comment)}</p>
            </div>}
            {!locked && !note && (
                <div className="flex gap-2 px-3 pb-2">
                    {m.kind !== 'good' && <Btn icon="bi-pencil" onClick={() => onGo(m)} className="flex-1">{furi('ここを {直|なお}す')}</Btn>}
                    {done && <Btn tone={m.kind === 'hint' ? 'plain' : 'good'} icon="bi-check-lg" onClick={() => onDone(m)} className="flex-1">{furi(done)}</Btn>}
                </div>
            )}
        </div>
    );
};

/** 組み立てメモ（はじめ・中・終わり） */
const PlanPanel = ({ memo, onChange, onInsert, locked }) => (
    <div className="space-y-2">
        <p className="text-sm text-slate-700 leading-loose">{furi('{書|か}く前に、かんたんに メモしよう。ここは 作文には 入りません。')}</p>
        {PLAN_PARTS.map(([k, name, hint]) => (
            <div key={k} className="flex gap-2 items-start">
                <label className="flex-1 min-w-0 font-bold text-slate-800">{furi(name)}
                    <textarea rows={2} readOnly={locked} value={memo[k]} onChange={e => onChange({ ...memo, [k]: e.target.value })} placeholder={plainText(hint)} className="field block leading-relaxed resize-y" />
                </label>
                {!locked && memo[k].trim() && <Btn tone="soft" icon="bi-arrow-down" label={`「${plainText(name)}」のメモを、作文に入れる`} onClick={() => onInsert(memo[k].trim())} className="mt-7" />}
            </div>
        ))}
    </div>
);

/** ことばの引き出し。おすと、いま書いているところに入る */
const WordPanel = ({ onInsert, locked }) => {
    const [tab, setTab] = useState(WORD_BOX[0].id), box = WORD_BOX.find(b => b.id === tab);
    return (
        <div>
            <Tabs label="ことばの種類" value={tab} onChange={setTab} items={WORD_BOX.map(b => [b.id, <span className="text-xs min-[360px]:text-sm whitespace-nowrap">{furi(b.name)}</span>, plainText(b.name)])} className="[&>button]:!px-0 !gap-0.5" />
            {box.groups.map(([name, words]) => (
                <div key={name} className="mt-2">
                    <h3 className="text-sm font-bold text-slate-700">{furi(name)}</h3>
                    <div className="flex flex-wrap gap-1.5 mt-1">
                        {words.map(w => <Btn key={w} disabled={locked} onClick={() => onInsert(plainText(w))} className="!px-3 !font-medium">{furi(w)}</Btn>)}
                    </div>
                </div>
            ))}
        </div>
    );
};

/** 自分で見なおす。たしかめることに印をつけながら、手がかりを 1 つずつ見る */
const CheckPanel = ({ draft, hints, state, at, onAt, onGo, onSkip, onCheck, band, locked }) => (
    <div className="space-y-3">
        {state === 'fail' ? <p role="alert" className="font-bold text-rose-800">{furi('{調|しら}べる{部品|ぶひん}を {読|よ}みこめませんでした。ネットに つないで、もう一度 ためしてください。')}</p>
            : state !== 'ready' ? <p className="text-slate-700">{furi('{調|しら}べています…')}</p>
            : !draft.content.trim() ? <p className="text-slate-700 leading-loose">{furi('作文を {書|か}いてから、つかってね。')}</p>
            : hints.length ? <MarkCard marks={hints} at={at} onAt={onAt} text={draft.content} onGo={onGo} onDone={onSkip} locked={locked} />
            : <p className="p-3 rounded-xl bg-emerald-50 border border-emerald-300 font-bold text-emerald-900 leading-loose"><i className="bi bi-check-circle-fill mr-2" aria-hidden="true"></i>{furi('{気|き}になるところは 見つかりませんでした。下の たしかめも やってみよう。')}</p>}
        <fieldset>
            <legend className="font-bold text-slate-800">{furi('{自分|じぶん}で たしかめよう')}</legend>
            {CHECKLIST[band].map(([id, text]) => (
                <label key={id} className="flex items-center gap-3 min-h-[44px] cursor-pointer text-slate-800">
                    <input type="checkbox" checked={draft.checks.includes(id)} onChange={e => onCheck(id, e.target.checked)} className="w-6 h-6 accent-emerald-700 shrink-0" />
                    <span className="leading-loose">{furi(text)}</span>
                </label>
            ))}
        </fieldset>
    </div>
);

/** 読み上げの声。外のサーバーで読む声（localService が false）は、作文が端末の外へ出るので使わない */
const localVoice = () => {
    const all = window.speechSynthesis ? window.speechSynthesis.getVoices().filter(v => v.localService && /^ja/i.test(v.lang)) : [];
    return all.find(v => v.default) || all[0] || null;
};
/** 作文を 1 文ずつ読む。声の入っていない端末でも、読んでいる文に色がつくので、自分で声に出して読み返せる */
const ReadPanel = ({ content, tapped, rate, onRate, onSpot }) => {
    const sents = useMemo(() => sentencesOf(content), [content]);
    const [voice, setVoice] = useState(localVoice), [i, setI] = useState(0), [playing, setPlaying] = useState(false);
    const now = sents[Math.min(i, sents.length - 1)] || null, talk = useRef(null), first = useRef(true);
    useEffect(() => {
        const s = window.speechSynthesis;
        if (!s || !s.addEventListener) return undefined;
        const on = () => setVoice(localVoice());
        s.addEventListener('voiceschanged', on);
        return () => s.removeEventListener('voiceschanged', on);
    }, []);
    // 原稿用紙をおしたら、その文から読む
    useEffect(() => { if (first.current) { first.current = false; return; } const k = sents.findIndex(x => tapped < x.end); if (tapped !== null && k >= 0) setI(k); }, [tapped]); // eslint-disable-line
    useEffect(() => { onSpot(now ? [now.start, now.end] : null); }, [now && now.start, now && now.end]); // eslint-disable-line
    useEffect(() => () => onSpot(null), []); // eslint-disable-line
    useEffect(() => { setPlaying(false); }, [content]);
    useEffect(() => {
        if (!playing || !voice || !now) return undefined;
        const s = window.speechSynthesis, u = talk.current = new SpeechSynthesisUtterance(content.slice(now.start, now.end));
        let alive = true;
        u.lang = voice.lang; u.voice = voice; u.rate = rate;
        u.onend = () => { if (alive) { if (i + 1 < sents.length) setI(i + 1); else { setPlaying(false); setI(0); } } };
        u.onerror = () => { if (alive) setPlaying(false); };
        s.cancel(); s.speak(u);
        return () => { alive = false; s.cancel(); };
    }, [playing, i, rate, voice]); // eslint-disable-line
    if (!now) return <p className="text-slate-700 leading-loose">{furi('作文を {書|か}いてから、つかってね。')}</p>;
    return (
        <div className="space-y-2">
            {!voice && <p className="text-sm text-slate-700 leading-loose">{furi('この{端末|たんまつ}には、{読|よ}み上げの{声|こえ}が 入っていません。色のついた文を、{自分|じぶん}で {声|こえ}に出して {読|よ}んでみよう。')}</p>}
            <p className="p-3 rounded-xl bg-white border border-slate-300 font-bold leading-loose" aria-live="off">{content.slice(now.start, now.end)}</p>
            <div className="flex flex-wrap items-center gap-2">
                <Btn icon="bi-chevron-left" label="前の文" disabled={i <= 0} onClick={() => setI(i - 1)} />
                {voice && <Btn tone="main" icon={playing ? 'bi-stop-fill' : 'bi-play-fill'} onClick={() => setPlaying(p => !p)} className="flex-1 min-w-[7rem]">{playing ? 'とめる' : furi('{読|よ}む')}</Btn>}
                <Btn icon="bi-chevron-right" label="次の文" disabled={i >= sents.length - 1} onClick={() => setI(i + 1)} className={voice ? '' : 'flex-1'}>{voice ? null : furi('つぎの文')}</Btn>
                <span className="text-sm text-slate-700">{Math.min(i, sents.length - 1) + 1} / {sents.length}</span>
                {voice && <Btn aria-pressed={rate < 1} onClick={() => onRate(rate < 1 ? 1 : 0.7)}>ゆっくり</Btn>}
            </div>
        </div>
    );
};

/* ---- 作品の一覧 ---- */
const WorksModal = ({ isOpen, onClose, list, currentId, isNew, onOpen, onNew, onCopy, onExport, onTrash, onRestore, onEmpty, onFiles }) => {
    const [pick, setTab] = useState('works'), [q, setQ] = useState(''), file = useRef(null);
    useEffect(() => { if (isOpen) { setTab('works'); setQ(''); } }, [isOpen]);
    const alive = list.filter(d => !d.deletedAt), trash = list.filter(d => d.deletedAt), tab = trash.length ? pick : 'works';     // ごみ箱が空になったら、作品の一覧にもどる
    const word = q.trim().toLowerCase();
    const rows = (tab === 'works' ? alive : trash).filter(d => !word || `${d.title}\n${d.content}`.toLowerCase().includes(word))
        .sort((a, b) => (tab === 'works' ? (b.updatedTimestamp || 0) - (a.updatedTimestamp || 0) : b.deletedAt - a.deletedAt));
    return (
        <Modal isOpen={isOpen} onClose={onClose} title={furi('わたしの {作品|さくひん}')} maxWidth="max-w-xl" foot={<>
            <input ref={file} type="file" accept=".json,application/json" multiple hidden onChange={async e => { const files = await readFiles(e.target.files); e.target.value = ''; onFiles(files); }} />
            <Btn icon="bi-file-earmark-arrow-up" onClick={() => file.current.click()} className="flex-1 !px-2">{furi('ファイルを {開|ひら}く')}</Btn>
            <Btn tone="main" icon="bi-plus-lg" onClick={onNew} className="flex-1 !px-2">{furi('{新|あたら}しく {書|か}く')}</Btn>
        </>}>
            {trash.length > 0 && <Tabs label="作品とごみ箱" value={tab} onChange={setTab} items={[['works', <span>{furi(`{作品|さくひん}（${alive.length}）`)}</span>], ['trash', <span>{furi(`ごみ{箱|ばこ}（${trash.length}）`)}</span>]]} className="mb-3" />}
            {alive.length > 5 && tab === 'works' && <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="題名や、中の言葉でさがす" aria-label="作品をさがす" className="field mb-3" />}
            {rows.length === 0 && <p className="py-8 text-center text-slate-700 leading-loose">{word ? furi('見つかりませんでした') : tab === 'works' ? furi('まだ {作品|さくひん}が ありません。{書|か}いたものは、ここに ならびます。') : furi('ごみ{箱|ばこ}は からっぽです')}</p>}
            <ul className="space-y-2">
                {rows.map(d => (
                    <li key={d.id} className={`flex items-center gap-1 rounded-xl border pr-1 ${d.id === currentId ? 'border-blue-700 bg-blue-50' : 'border-slate-300'}`}>
                        <button type="button" disabled={tab === 'trash'} onClick={() => onOpen(d)} className="flex-1 min-w-0 px-3 py-2 text-left rounded-xl enabled:hover:bg-blue-50">
                            <span className="flex items-center gap-2 flex-wrap">
                                <b className="text-slate-900 text-lg break-all">{d.title || 'だいめい なし'}</b><StatusChip draft={d} />
                                {isNew(d) && <b className="px-2 py-0.5 rounded-full bg-rose-700 text-white text-xs">NEW</b>}
                            </span>
                            <span className="block text-sm text-slate-700 truncate">{countChars(d.content)}字　{d.content.trim().slice(0, 30)}</span>
                            <span className="block text-sm text-slate-600">{tab === 'trash' ? `あと${Math.max(1, TRASH_DAYS - Math.floor((Date.now() - d.deletedAt) / 86400000))}日で消えます` : ago(d.updatedTimestamp)}</span>
                        </button>
                        {tab === 'trash' ? <Btn onClick={() => onRestore(d)}>もどす</Btn> : <Menu label={`「${d.title || 'だいめい なし'}」の ほかの操作`} tone="ghost" items={[
                            { icon: 'bi-files', text: 'コピーして {新|あたら}しく {書|か}く', run: () => onCopy(d) },
                            { icon: 'bi-download', text: 'ファイルに する', run: () => onExport(d) },
                            { icon: 'bi-trash3', text: 'ごみ{箱|ばこ}に 入れる', tone: 'danger', run: () => onTrash(d) },
                        ]} />}
                    </li>
                ))}
            </ul>
            {tab === 'trash' && trash.length > 0 && <Btn tone="danger" icon="bi-trash3" onClick={onEmpty} className="w-full mt-3">{furi('ごみ{箱|ばこ}を からに する')}</Btn>}
        </Modal>
    );
};

/** 前の文にもどす。まとめて消したとき・3 分ごと・提出するときに、控えがとってある */
const HistoryModal = ({ isOpen, onClose, items, onPick }) => (
    <Modal isOpen={isOpen} onClose={onClose} title={furi('{前|まえ}の文に もどす')} maxWidth="max-w-lg">
        {items.length === 0 ? <p className="py-6 text-center text-slate-700 leading-loose">{furi('まだ {控|ひか}えが ありません。{書|か}いていると、ときどき じどうで とっておきます。')}</p> : <>
            <p className="mb-3 text-slate-700 leading-loose">{furi('えらぶと、作文が そのときの文に もどります。いまの文も、ここに のこります。')}</p>
            <ul className="space-y-2">
                {items.map((x, i) => (
                    <li key={i}><button type="button" onClick={() => onPick(x)} className="w-full min-h-[44px] px-3 py-2 text-left rounded-xl border border-slate-300 hover:bg-blue-50">
                        <b>{ago(x.at)}</b><span className="ml-2 text-sm">{countChars(x.text)}字</span>
                        <span className="block text-sm text-slate-700 line-clamp-2">…{x.text.trim().slice(-70)}</span>
                    </button></li>
                ))}
            </ul>
        </>}
    </Modal>
);

const StudentSettings = ({ isOpen, onClose, settings, onChange, byTeacher, install }) => (
    <Modal isOpen={isOpen} onClose={onClose} title={<><i className="bi bi-gear mr-2 text-slate-600" aria-hidden="true"></i>{furi('{設定|せってい}')}</>} maxWidth="max-w-lg" foot={<Btn tone="main" onClick={onClose} className="flex-1">{furi('とじる')}</Btn>}>
        <div className="space-y-6">
            <fieldset>
                <legend className="font-bold text-slate-800 mb-1">{furi('{書|か}くところの 字の大きさ')}</legend>
                <div className="flex gap-2">{[['m', 'ふつう', 'text-lg'], ['l', '大きい', 'text-2xl'], ['xl', 'とても大きい', 'text-3xl']].map(([v, t, c]) => <Btn key={v} aria-pressed={settings.textSize === v} onClick={() => onChange({ textSize: v })} className="flex-1 !px-1"><span className="block h-9 flex items-center justify-center" aria-hidden="true"><span className={c}>あ</span></span><span className="block text-xs whitespace-nowrap">{t}</span></Btn>)}</div>
            </fieldset>
            {byTeacher ? <p className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-blue-900 font-bold leading-loose">{furi('いまは、{先生|せんせい}が えらんだ {用紙|ようし}を {使|つか}っています。')}</p>
                : <PaperChoice value={settings} onChange={onChange} />}
            <fieldset>
                <legend className="font-bold text-slate-800 mb-1">{furi('めあての{字数|じすう}')}</legend>
                <GoalPicker value={settings.goal} onChange={goal => onChange({ goal })} />
            </fieldset>
            {install && <div>
                <p className="font-bold text-slate-800 mb-1">{furi('ホーム{画面|がめん}に {置|お}く')}</p>
                <Btn tone="soft" icon="bi-download" onClick={install.add} className="w-full">{furi('アプリとして {入|い}れる')}</Btn>
            </div>}
        </div>
    </Modal>
);

const LINK_LOOK = {
    off: ['main', 'bi-link-45deg', '{先生|せんせい}と つなぐ'], calling: ['soft', 'bi-arrow-repeat animate-spin', 'つないでいます'],
    on: ['on', 'bi-check-circle-fill', 'つながっています'], again: ['ai', 'bi-arrow-repeat animate-spin', 'つなぎ{直|なお}しています'],
};

const StudentApp = ({ hidden, settings, setSettings, toast, print, printTarget, goTeacher, clientId, linkCode, onLinkUsed }) => {
    const [s, put, now] = useBox(() => {
        const saved = load(AUTOSAVE_KEY, null);
        const list = loadDrafts(STUDENT_DB_KEY).filter(d => !d.deletedAt || Date.now() - d.deletedAt < TRASH_DAYS * 86400000).map(withReturnTime);
        // saved: false … 一覧に入れる前に閉じてしまったもの。開いてすぐ、一覧にも入れる
        const draft = saved ? withReturnTime(normalizeDraft(saved)) : createEmptyDraft();
        return { list, draft, saved: !hasWriting(draft) };
    });
    const { draft, list } = s;
    const [klass, setKlass] = useState(() => normalizeClassInfo(null));
    const [open, setOpen] = useState(null);         // 開いている窓：works | history | settings | connect
    const [panel, setPanel] = useState(null);       // 開いている道具：marks | plan | words | check | read
    const [tab, setTab] = useState('write');        // せまい画面で、書くところ（write）と原稿用紙（paper）のどちらを見ているか
    const [caret, setCaret] = useState(null), [tapped, setTapped] = useState(null), [at, setAt] = useState(0), [spot, setSpot] = useState(null);
    const [forSubmit, setForSubmit] = useState(false), [sending, setSending] = useState(false), [who, setWho] = useState(false);
    const [receipts, setReceipts] = useState(() => { const r = load(READ_RECEIPTS_KEY, {}); return r && typeof r === 'object' && !Array.isArray(r) ? r : {}; });
    const [rules, setRules] = useState({ state: 'none' }), [skipped, setSkipped] = useState([]);
    // wide … 書くところと原稿用紙を、横にならべる   flat … 横に長くて低い画面（スマホの横向き、大きく拡大した Chromebook）
    const roomy = useMedia('(min-width: 768px)'), flat = useMedia('(min-width: 560px) and (max-height: 560px)'), short = useMedia('(max-height: 720px)'), wide = roomy || flat, install = useInstall();
    const area = useRef(null), nameBox = useRef(null), titleBox = useRef(null), goTo = useRef(null);
    const sel = useRef([draft.content.length, draft.content.length]);      // 言葉を入れる場所。まだ本文にさわっていないときは、文の終わり
    const timer = useRef(0), dirtyAt = useRef(0), waiting = useRef(null), warned = useRef(false);
    const past = useRef({ back: [], fwd: [], at: 0 });

    const paper = useMemo(() => ({ ...settings, ...(klass.paper || {}) }), [settings, klass]);
    const locked = isLocked(draft) || sending, goal = klass.goal || settings.goal;
    const isNew = (d) => isReturned(d) && !d.deletedAt && receipts[d.id] !== d.returnedAt;
    const news = list.filter(isNew);

    /* ---- しまう・送る ---- */
    const keep = (key, value) => {
        if (save(key, value) || warned.current) return;
        warned.current = true;
        toast('この{端末|たんまつ}に しまえませんでした。いらない{作品|さくひん}を へらすか、ファイルに してください。', 'error');
    };
    const store = () => { keep(AUTOSAVE_KEY, now.current.draft); keep(STUDENT_DB_KEY, now.current.list); };
    const remember = (text) => { const d = now.current.draft; save(HISTORY_KEY, addHistory(load(HISTORY_KEY, []), { id: d.id, at: Date.now(), text })); };
    /** いまの作品を、一覧に入れて、先生へも送る */
    const commit = () => {
        clearTimeout(timer.current); dirtyAt.current = 0;
        if (now.current.saved) return;
        const d = { ...now.current.draft, ...stampTime(), clientId, paper: paperOf(paper) };
        put({ draft: d, list: hasWriting(d) || now.current.list.some(x => x.id === d.id) ? upsert(now.current.list, d) : now.current.list, saved: true });
        store();
        const last = load(HISTORY_KEY, []).find(x => x.id === d.id);
        if (d.content.length > 20 && (!last || (Date.now() - last.at > 180000 && last.text !== d.content))) remember(d.content);
        guest.send({ type: 'submission', data: d });
    };
    const edit = (patch) => {
        const d = now.current.draft;
        if (isLocked(d) || sending) return;
        put({ draft: { ...d, ...patch }, saved: false });
        keep(AUTOSAVE_KEY, now.current.draft);
        dirtyAt.current = dirtyAt.current || Date.now();
        clearTimeout(timer.current);
        timer.current = setTimeout(commit, Math.min(600, Math.max(0, dirtyAt.current + 4000 - Date.now())));   // 打ちつづけていても、4 秒に 1 回は送る
    };
    const write = (content) => {
        const before = now.current.draft.content, p = past.current, t = Date.now(), last = p.back[p.back.length - 1];
        // もどす の 1 歩分。1 字ずつではなく、手が止まったところか、20 字くらいまとめて
        if (last === undefined || t - p.at > 1200 || Math.abs(before.length - last.length) >= 20 || before.length - content.length >= 10) { if (last !== before) p.back.push(before); if (p.back.length > 200) p.back.shift(); }
        p.at = t; p.fwd = [];
        if (before.length - content.length >= 30) remember(before);
        edit({ content });
    };
    /** もどす（from が back）・やり直す（from が fwd） */
    const step = (from, to) => {
        const p = past.current, text = p[from].pop();
        if (text === undefined || isLocked(now.current.draft)) return;
        const cur = now.current.draft.content;
        p[to].push(cur); p.at = 0;
        let z = 0;
        while (z < Math.min(text.length, cur.length) && text[text.length - 1 - z] === cur[cur.length - 1 - z]) z++;
        moveCaret(text.length - z);
        edit({ content: text });
    };
    const moveCaret = (a, z = a, focus = false) => { sel.current = [a, z]; setCaret(a); goTo.current = { a, z, focus }; };
    // 本文を書きかえたあとで、カーソルを置き直す（React が値を入れると、おわりへ飛んでしまうため）
    useLayoutEffect(() => {
        const g = goTo.current, el = area.current;
        if (!g || !el) return;
        goTo.current = null;
        const has = document.activeElement === el;
        if (g.focus && !has) el.focus({ preventScroll: true });
        if (g.focus || has) el.setSelectionRange(g.a, g.z);
        // 見えるところまで動かす（行の数は、はじめからそこまでの文の割合で見つもる）
        if (g.focus) el.scrollTop = Math.max(0, el.scrollHeight * (g.a / Math.max(1, el.value.length)) - el.clientHeight / 2);
    });
    /** いま書いているところに、言葉を入れる。「　　」のある書き方は、そこを選んでおく */
    const insert = (word) => {
        const text = now.current.draft.content, [a, z] = [Math.min(sel.current[0], text.length), Math.min(sel.current[1], text.length)];
        const blank = word.indexOf('　　');
        moveCaret(a + (blank < 0 ? word.length : blank), a + (blank < 0 ? word.length : blank + 2), wide && window.matchMedia('(pointer: fine)').matches);
        write(text.slice(0, a) + word + text.slice(z));
    };

    /* ---- 作品の出し入れ ---- */
    const show = (d, keepPanel) => {
        commit();
        past.current = { back: [], fwd: [], at: 0 };
        put({ draft: d, saved: true }); keep(AUTOSAVE_KEY, d);
        setCaret(null); sel.current = [d.content.length, d.content.length]; setAt(0); setSkipped([]); setOpen(null); setTab('write');
        if (!keepPanel) setPanel(isReturned(d) ? 'marks' : null);
    };
    const read = (d) => { if (!isReturned(d) || receipts[d.id] === d.returnedAt) return; setReceipts(r => { const n = { ...r, [d.id]: d.returnedAt }; save(READ_RECEIPTS_KEY, n); return n; }); };
    const openWork = (d) => { show(d); read(d); };
    const startNew = () => {
        const from = now.current.draft;
        if (!hasWriting(from)) { setOpen(null); setTab('write'); setTimeout(() => titleBox.current && titleBox.current.focus(), 50); return; }
        show({ ...createEmptyDraft(), class: from.class, name: from.name });      // 学年・組・名前は、毎回打つと手間なので引きつぐ
        toast('{新|あたら}しい {用紙|ようし}です。さっきの {作品|さくひん}は「{作品|さくひん}」に あります。', 'success', { label: 'もどる', run: () => { const d = now.current.list.find(x => x.id === from.id); if (d) openWork(d); } });
        setTimeout(() => titleBox.current && titleBox.current.focus(), 50);
    };
    const copy = (d) => {
        const c = normalizeDraft({ id: uuid(), title: d.title, class: d.class, name: d.name, content: d.content, memo: d.memo });
        show(c); put({ saved: false }); commit();
        toast('コピーしました。{新|あたら}しい {作品|さくひん}として {書|か}けます。');
    };
    const setList = (id, patch) => { put({ list: now.current.list.map(x => (x.id === id ? { ...x, ...patch } : x)) }); store(); };
    const trash = (d) => {
        commit();
        setList(d.id, { deletedAt: Date.now() });
        if (now.current.draft.id === d.id) { const o = open; show({ ...createEmptyDraft(), class: d.class, name: d.name }); setOpen(o); }
        toast(`「${d.title || 'だいめい なし'}」を ごみ{箱|ばこ}に 入れました`, 'success', { label: 'もどす', run: () => setList(d.id, { deletedAt: undefined }) });
    };
    const emptyTrash = async () => {
        if (!await ask({ title: 'ごみ{箱|ばこ}を からに しますか？', text: '{中|なか}の {作品|さくひん}は、もう もどせません。', yes: 'からに する', tone: 'red' })) return;
        put({ list: now.current.list.filter(d => !d.deletedAt) }); store();
    };
    const exportWork = (d) => { downloadText(`${d.name || 'なまえなし'}_${d.title || '作文'}.json`, JSON.stringify(d, null, 2)); toast('ファイルに しました。ダウンロードの フォルダーに あります。'); };
    const takeFiles = (files) => {
        const works = files.flatMap(f => (f.data && Array.isArray(f.data.drafts) ? f.data.drafts : [f.data])).filter(d => d && typeof d === 'object' && typeof d.content === 'string').map(d => withReturnTime(normalizeDraft(d)));
        if (!works.length) { toast('この ファイルは {開|ひら}けませんでした', 'error'); return; }
        commit();
        // 同じ作品がこの端末にあるときは、書いた文はそのままにして、先生の赤ペンだけを受けとる
        const merged = works.map(d => { const mine = now.current.list.find(x => x.id === d.id); return { ...fromTeacher(mine, d), deletedAt: undefined }; });
        put({ list: merged.reduce(upsert, now.current.list) }); store();
        openWork(merged[0]);
        toast(works.length > 1 ? `${works.length}こ {読|よ}みこみました` : '{読|よ}みこみました');
    };

    /* ---- 先生とのやりとり ---- */
    const takeReturn = (raw) => {
        const theirs = withReturnTime(normalizeDraft(raw)), mine = now.current.draft.id === theirs.id ? now.current.draft : now.current.list.find(x => x.id === theirs.id);
        const active = now.current.draft.id === theirs.id, d = fromTeacher(mine, theirs);
        const back = isReturned(d) && d.returnedAt !== (mine && mine.returnedAt);
        if (back) d.deletedAt = undefined;
        const more = parseCorrectionData(d.correction, '').items.length > parseCorrectionData(mine && mine.correction, '').items.length;
        put({ list: upsert(now.current.list, d), ...(active ? { draft: d } : {}) }); store();
        if (d.returnedAt) guest.send({ type: 'got', id: d.id, at: theirs.returnedAt || 0 });
        if (back && active) { setPanel('marks'); setAt(0); read(d); toast(d.status === 'completed' ? '{先生|せんせい}が 見おわりました。「{完了|かんりょう}」です！' : '{先生|せんせい}から {返|かえ}ってきました。赤ペンを 見てみよう。', 'info'); }
        else if (back) toast(`「${d.title || 'だいめい なし'}」が {先生|せんせい}から {返|かえ}ってきました`, 'info', { label: '見る', run: () => { const x = now.current.list.find(y => y.id === d.id); if (x) openWork(x); } });
        else if (active && more && panel !== 'marks') toast('{先生|せんせい}が 赤ペンを {入|い}れました', 'info', { label: '見る', run: () => setPanel('marks') });
    };
    const { host, guest } = useGuest(clientId, {
        greet: () => {
            commit();
            const info = {}, teacherInfo = {}, d = now.current.draft;
            for (const x of now.current.list) { info[x.id] = x.updatedTimestamp || 0; teacherInfo[x.id] = x.teacherAt || x.returnedAt || 0; }
            return [{ type: 'sync_request', clientId, draftsInfo: info, teacherInfo }, ...(hasWriting(d) || d.name ? [{ type: 'submission', data: { ...d, clientId, paper: paperOf(paper), updatedTimestamp: d.updatedTimestamp || Date.now() } }] : [])];
        },
        onMessage: (m) => {
            if (m.type === 'return') takeReturn(m.data);
            else if (m.type === 'room') setKlass(normalizeClassInfo(m));
            else if (m.type === 'ack' && waiting.current && waiting.current.id === m.id) waiting.current.done(true);
        },
        onHost: (h, before) => {
            if (h.state === 'on') {
                if (forSubmit) { setForSubmit(false); setOpen(null); sendWork(); } else if (before.state === 'calling') { setOpen(null); toast('{先生|せんせい}と つながりました！'); }
            } else if (h.state === 'again' && before.state === 'on') toast('つながりが {切|き}れました。つなぎ{直|なお}しています。そのまま {書|か}いていて だいじょうぶです。', 'info');
            else if (h.state === 'off' && h.why && open !== 'connect') toast(WHY[h.why] || WHY.lost, h.why === 'closed' ? 'info' : 'error');
        },
    });
    /** 提出したものを送って、先生の端末の返事を待つ */
    const deliver = async (d) => {
        const m = { type: 'submission', data: d };
        // つないだばかりなら、先生の端末が返事をする版かどうか（room が届くか）を、少し待つ
        if (guest.v < 2) await new Promise(r => setTimeout(r, Math.max(0, 1500 - (Date.now() - guest.since))));
        if (!guest.send(m)) return false;
        if (guest.v < 2) return true;               // 前の版の先生の端末は、返事をしない
        return new Promise(done => {
            const again = setTimeout(() => guest.send(m), 4000), end = setTimeout(() => finish(false), 10000);
            const finish = (ok) => { clearTimeout(again); clearTimeout(end); waiting.current = null; done(ok); };
            waiting.current = { id: d.id, done: finish };
        });
    };
    const sendWork = async () => {
        commit();
        const d = { ...now.current.draft, status: 'submitted', ...stampTime(), clientId, paper: paperOf(paper) };
        setSending(true); setPanel(null);
        const ok = await deliver(d);
        setSending(false);
        if (!ok) { guest.nudge(); toast('{先生|せんせい}から {返事|へんじ}が ありません。少し まってから、もう一度「{提出|ていしゅつ}する」を おしてください。', 'error'); return; }
        put({ draft: now.current.draft.id === d.id ? { ...now.current.draft, status: 'submitted', updatedAt: d.updatedAt, updatedTimestamp: d.updatedTimestamp } : now.current.draft, list: upsert(now.current.list, d) }); store(); remember(d.content);
        toast('{先生|せんせい}に とどきました！');
    };
    const submit = async () => {
        commit();
        const d = now.current.draft;
        if (!d.name.trim()) { setWho(true); setTab('write'); setTimeout(() => nameBox.current && nameBox.current.focus(), 50); toast('{名前|なまえ}を {書|か}いてから {提出|ていしゅつ}しよう', 'error'); return; }
        if (!d.content.trim()) { toast('作文が まだ {書|か}かれていません', 'error'); return; }
        const rest = marksOf(d).filter(m => m.status !== 'resolved' && m.kind === 'fix').length;
        if (!await ask({ title: '{提出|ていしゅつ}しますか？', text: `${rest ? `「なおした」を おしていない 赤ペンが ${rest}こ あります。\n` : ''}{先生|せんせい}が 見おわるまで、{直|なお}せなくなります。\n（「{取|と}り{消|け}す」を おせば、また {直|なお}せます）`, yes: '{提出|ていしゅつ}する', no: 'まだ' })) return;
        if (guest.state === 'on') sendWork(); else { setForSubmit(true); setOpen('connect'); }
    };
    const takeBack = async () => {
        if (!await ask({ title: '{提出|ていしゅつ}を {取|と}り{消|け}しますか？', text: 'また {書|か}き{直|なお}せるように なります。{直|なお}したら、もう一度 {提出|ていしゅつ}しましょう。', yes: '{取|と}り{消|け}す', no: 'そのまま' })) return;
        const d = now.current.draft;
        if (d.status !== 'submitted') return;
        put({ draft: { ...d, status: d.returnedAt ? 'rework' : 'draft' }, saved: false }); commit();
        toast('{直|なお}せるように なりました');
    };

    /* ---- 赤ペン・見なおし ---- */
    const shown = useDeferredValue(draft), shownCaret = useDeferredValue(caret);
    const marks = useMemo(() => marksOf(shown), [shown.correction, shown.content]);
    const cards = useMemo(() => marks.filter(m => m.status !== 'resolved'), [marks]);
    const checking = panel === 'check' && rules.state === 'ready';
    const hints = useMemo(() => (checking && shown.content.trim() ? selfCheck({ klass: shown.class, content: shown.content }, rules.rules, rules.words) : [])
        .filter(h => !skipped.includes(h.comment + shown.content.slice(h.start, h.end))).map((h, i) => ({ ...h, no: i + 1 })), [checking, shown.content, shown.class, skipped]);
    const band = rules.state === 'ready' ? rules.rules.bandOf(rules.rules.gradeOf(draft.class)) : '中';
    useEffect(() => {
        if (panel !== 'check' || rules.state === 'ready') return;
        setRules({ state: 'load' });
        loadChecker().then(r => setRules({ state: 'ready', ...r }), () => setRules({ state: 'fail' }));
    }, [panel]); // eslint-disable-line
    const deck = useMemo(() => (isReturned(shown) && (shown.note || shown.stamp) ? [{ id: 'note', kind: 'note', text: shown.note, stamp: shown.stamp }, ...cards] : cards), [cards, shown.note, shown.stamp, shown.status]);
    const seen = panel === 'check' ? hints : deck, card = panel === 'check' || panel === 'marks' ? seen[Math.min(at, seen.length - 1)] : null;
    const lit = card && card.kind !== 'note' ? card : null;       // 原稿用紙の上で、色をつけて見せるもの
    const fixMark = (m) => {
        const mark = (done) => { const d = now.current.draft, pc = parseCorrectionData(d.correction, d.content); edit({ correction: JSON.stringify({ baseText: pc.baseText, items: pc.items.map(x => (x.id === m.id ? { ...x, status: done ? 'resolved' : 'active' } : x)) }) }); };
        mark(true);
        toast(cards.length > 1 ? '「なおした」に しました' : 'ぜんぶ 見ました！ もう一度 {提出|ていしゅつ}しましょう。', 'success', { label: 'もどす', run: () => mark(false) });
    };
    const goMark = (m) => { setTab('write'); moveCaret(m.start, m.end, true); };
    const choose = (p) => { setPanel(panel === p ? null : p); setAt(0); };

    /* ---- 端末のできごと ---- */
    const latest = useRef({}); latest.current = { commit, step };
    useEffect(() => {
        if (!now.current.saved) latest.current.commit();
        const flush = () => latest.current.commit(), away = () => { if (document.visibilityState === 'hidden') latest.current.commit(); };
        window.addEventListener('pagehide', flush); document.addEventListener('visibilitychange', away);
        return () => { window.removeEventListener('pagehide', flush); document.removeEventListener('visibilitychange', away); };
    }, []); // eslint-disable-line
    useEffect(() => { if (hidden) commit(); }, [hidden]); // eslint-disable-line
    useEffect(() => { if (linkCode) setOpen('connect'); }, [linkCode]);
    printTarget.current.student = () => ({ drafts: [now.current.draft], settings: paper, opt: {} });

    const keys = (e) => {
        if (e.nativeEvent.isComposing || !(e.ctrlKey || e.metaKey) || e.altKey) return;
        const k = e.key.toLowerCase();
        if (k === 'z' || k === 'y') { e.preventDefault(); if (k === 'y' || e.shiftKey) step('fwd', 'back'); else step('back', 'fwd'); }
    };
    useEffect(() => {
        if (hidden) return undefined;
        const on = (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); latest.current.commit(); toast('ほぞんしました（{書|か}いたものは、いつも じどうで ほぞんされます）'); } };
        window.addEventListener('keydown', on);
        return () => window.removeEventListener('keydown', on);
    }, [hidden]); // eslint-disable-line

    const count = useMemo(() => countChars(shown.content), [shown.content]);
    const size = useMemo(() => sheetsOf(parseGenkoPaper(shown.title, shown.class, shown.name, shown.content, paper).used, linesPerPageOf(paper.charsPerLine)), [shown.title, shown.class, shown.name, shown.content, paper]);
    const paperPane = useMemo(() => (
        <PaperPane draft={shown} settings={paper} marks={panel === 'check' ? hints : cards} on={lit ? lit.id : null} pick={spot} look={lit ? lit.start : spot ? spot[0] : null}
            caret={isLocked(shown) ? null : shownCaret} label={`原稿用紙。題名「${shown.title}」`}
            onMark={m => { const p = panel === 'check' ? 'check' : 'marks'; setPanel(p); setAt(seen.findIndex(x => x.id === m.id)); }}
            onTap={p => { if (p === 'title') { if (titleBox.current) titleBox.current.focus(); return; } setTapped(p); moveCaret(p, p, wide && panel !== 'read'); }}
            tools={<Btn icon="bi-printer" label="印刷する" onClick={() => print(printTarget.current.student())} className="shadow-md" />}
            className={wide ? 'flex-1 rounded-2xl border border-slate-300' : 'flex-1'} />
    ), [shown, paper, seen, lit, spot, shownCaret, panel, wide]); // eslint-disable-line
    if (hidden) return null;

    const [linkTone, linkIcon, linkText] = LINK_LOOK[host.state];
    const more = [
        { icon: 'bi-printer', text: '{印刷|いんさつ}する', run: () => print(printTarget.current.student()) },
        { icon: 'bi-download', text: 'ファイルに する', run: () => { commit(); exportWork(now.current.draft); } },
        { icon: 'bi-copy', text: '文を コピーする', off: !draft.content, run: async () => toast(await copyText(`${draft.title}\n${draft.content}`) ? '文を コピーしました' : 'コピーできませんでした') },
        { icon: 'bi-files', text: 'コピーして {新|あたら}しく {書|か}く', off: !hasWriting(draft), run: () => { commit(); copy(now.current.draft); } },
        !locked && { icon: 'bi-clock-history', text: '{前|まえ}の文に もどす', run: () => { commit(); setOpen('history'); } },
        { icon: 'bi-trash3', text: 'ごみ{箱|ばこ}に 入れる', tone: 'danger', off: !hasWriting(draft), run: () => { commit(); trash(now.current.draft); } },
    ];
    // small … 道具を開いているあいだ、せまい画面では、題名の行をたたむ   fold … 学年・組と名前を、ボタン 1 つにまとめる
    const writing = wide || tab === 'write', small = !!panel && (!wide || short), fold = !wide || flat;
    const tools = {
        marks: () => <Panel beside={flat} bare={small && !flat && deck.length > 0} label="{先生|せんせい}から" onClose={() => setPanel(null)}>
            <div className="space-y-2">
                {deck.length > 0 && <MarkCard marks={deck} at={at} onAt={setAt} text={shown.content} onDone={fixMark} onGo={goMark} locked={locked} />}
                {!cards.length && <p className="px-3 py-1 rounded-xl bg-emerald-50 border border-emerald-300 font-bold text-emerald-900 leading-loose">{furi(marks.length ? '赤ペンは ぜんぶ 見ました！' : '赤ペンは ありません')}</p>}
            </div>
        </Panel>,
        plan: () => <Panel beside={flat} label="{組|く}み{立|た}てメモ" onClose={() => setPanel(null)}><PlanPanel memo={draft.memo || { a: '', b: '', c: '' }} onChange={memo => edit({ memo })} onInsert={insert} locked={locked} /></Panel>,
        words: () => <Panel beside={flat} label="ことばを さがす" onClose={() => setPanel(null)}><WordPanel onInsert={insert} locked={locked} /></Panel>,
        check: () => <Panel beside={flat} label="{自分|じぶん}で 見なおす" onClose={() => setPanel(null)}><CheckPanel draft={shown} hints={hints} state={rules.state} at={at} onAt={setAt} onGo={goMark} band={band} locked={locked}
            onSkip={m => setSkipped(x => [...x, m.comment + shown.content.slice(m.start, m.end)])} onCheck={(id, on) => edit({ checks: on ? [...draft.checks, id] : draft.checks.filter(x => x !== id) })} /></Panel>,
        read: () => <Panel beside={flat} label="{読|よ}みかえす" onClose={() => setPanel(null)}><ReadPanel content={shown.content} tapped={tapped} rate={settings.voiceRate} onRate={voiceRate => setSettings({ ...settings, voiceRate })} onSpot={setSpot} /></Panel>,
    };
    const tool = panel && <React.Fragment key={panel}>{tools[panel]()}</React.Fragment>;
    return (
        <div className="flex-1 min-h-0 flex flex-col">
            <header className="shrink-0 flex items-center gap-1.5 sm:gap-2 px-2 sm:px-3 h-14 bg-white border-b-[3px] border-blue-700 kb-hide">
                <h1 className="flex items-center gap-2 min-w-0 font-bold text-blue-800 mr-auto">
                    <span className="shrink-0 w-9 h-9 rounded-xl bg-blue-700 text-white text-xl flex items-center justify-center"><i className="bi bi-pencil-square" aria-hidden="true"></i></span>
                    <span className="truncate text-lg max-sm:sr-only"><span className="max-md:hidden">オンライン</span>原稿用紙</span>
                </h1>
                <Btn tone={linkTone === 'on' ? 'plain' : linkTone} icon={linkIcon} onClick={() => setOpen('connect')} className={linkTone === 'on' ? '!bg-emerald-50 !border-emerald-600 !text-emerald-900' : ''}>{furi(linkText)}</Btn>
                {list.some(d => isReturned(d) && !d.deletedAt) && (
                    <Btn tone="ghost" label={news.length ? `先生から返ってきた作品が ${news.length}こ あります` : '先生から返ってきた作品'} icon="bi-bell-fill" onClick={() => (news.length === 1 ? openWork(news[0]) : setOpen('works'))} className="relative text-xl !text-amber-700 !px-0">
                        {news.length ? <b className="absolute top-0 right-0 min-w-[20px] h-5 px-1 rounded-full bg-rose-700 text-white text-xs flex items-center justify-center">{news.length}</b> : null}
                    </Btn>
                )}
                {roomy ? <>
                    <Btn tone="ghost" icon="bi-gear" onClick={() => setOpen('settings')}>{furi('{設定|せってい}')}</Btn>
                    <Btn tone="plain" icon="bi-person-gear" onClick={goTeacher}>{furi('{先生用|せんせいよう}')}</Btn>
                </> : <Menu label="メニュー" icon="bi-list" tone="ghost" className="text-2xl !px-0" items={[
                    { icon: 'bi-gear', text: '{設定|せってい}', run: () => setOpen('settings') },
                    { icon: 'bi-person-gear', text: '{先生用|せんせいよう}の {画面|がめん}', run: goTeacher },
                ]} />}
            </header>
            {klass.theme && <p className="shrink-0 px-3 sm:px-4 py-1.5 bg-amber-100 border-b border-amber-300 text-amber-950 font-bold leading-relaxed whitespace-pre-line max-h-24 overflow-auto kb-hide"><i className="bi bi-megaphone-fill mr-2" aria-hidden="true"></i>{klass.theme}</p>}
            {!wide && <Tabs label="書くところと原稿用紙" value={tab} onChange={setTab} items={[['write', <><i className="bi bi-pencil" aria-hidden="true"></i><span>{furi('{書|か}く')}</span></>], ['paper', <><i className="bi bi-grid-3x3" aria-hidden="true"></i><span>{furi('{原稿用紙|げんこうようし}')}</span></>]]} className="shrink-0 m-1.5 mb-1 kb-hide" />}

            <main className={`flex-1 min-h-0 flex ${flat ? 'gap-2 p-1.5' : wide ? 'gap-3 p-3' : ''}`}>
                <section aria-label="作文を書くところ" className={`flex flex-col min-h-0 min-w-0 bg-white ${wide ? `${flat ? 'w-1/2' : 'w-[44%] min-w-[350px]'} max-w-[600px] rounded-2xl border border-slate-300 ${flat ? 'overflow-y-auto' : 'overflow-hidden'}` : 'flex-1'}`}>
                    {draft.status !== 'draft' && !small && (
                        <p className={`shrink-0 flex items-center gap-2 px-3 py-1.5 text-sm font-bold leading-loose kb-hide ${draft.status === 'submitted' ? 'bg-blue-50 text-blue-900' : draft.status === 'completed' ? 'bg-emerald-50 text-emerald-900' : 'bg-amber-50 text-amber-950'}`}>
                            <StatusChip draft={draft} />
                            <span className="min-w-0">{furi(draft.status === 'submitted' ? '{先生|せんせい}が 見るのを まっています' : draft.status === 'completed' ? 'よく がんばりました！' : '赤ペンを 見て、{直|なお}そう')}</span>
                        </p>
                    )}
                    {writing && !small && (
                        <div className="shrink-0 px-3 pt-2 flex flex-wrap gap-2 kb-hide">
                            <div className={`flex-[1_1_200px] min-w-0 flex gap-2 ${flat && who ? 'hidden' : ''}`}>
                                <input ref={titleBox} type="text" readOnly={locked} value={draft.title} onChange={e => edit({ title: e.target.value })} aria-label="題名" placeholder="だいめい" autoComplete="off" className="field font-bold text-lg flex-1 min-w-0" />
                                {fold && !who && <Btn icon="bi-person-fill" onClick={() => setWho(true)} className={`max-w-[42%] text-sm ${draft.name ? '' : '!border-rose-400 !text-rose-800'}`}><span className="block truncate">{draft.name || furi('{名前|なまえ}')}</span></Btn>}
                            </div>
                            {(!fold || who) && (
                                <div className="flex-[1_1_230px] flex gap-2">
                                    <input type="text" readOnly={locked} value={draft.class} onChange={e => edit({ class: e.target.value })} aria-label="学年・組" placeholder="3年1組" autoComplete="off" className="field !w-[40%]" />
                                    <input ref={nameBox} type="text" readOnly={locked} value={draft.name} onChange={e => edit({ name: e.target.value })} aria-label="名前" placeholder="なまえ" autoComplete="off" className="field flex-1 min-w-0" />
                                    {fold && <Btn onClick={() => setWho(false)}>OK</Btn>}
                                </div>
                            )}
                        </div>
                    )}
                    <div role="group" aria-label="書くときの道具" className={`shrink-0 flex gap-1 px-2 py-1.5 border-b border-slate-200 ${small || flat ? 'kb-hide' : ''}`}>
                        {(marks.length > 0 || draft.note || draft.stamp) && <Tool icon="bi-chat-left-text-fill" text="{先生|せんせい}から" badge={cards.filter(m => m.kind !== 'good').length} on={panel === 'marks'} onClick={() => choose('marks')} />}
                        <Tool icon="bi-list-ol" text="{組|く}み{立|た}て" on={panel === 'plan'} onClick={() => choose('plan')} />
                        <Tool icon="bi-chat-quote" text="ことば" on={panel === 'words'} onClick={() => choose('words')} />
                        <Tool icon="bi-search-heart" text="見なおす" on={panel === 'check'} onClick={() => choose('check')} />
                        <Tool icon="bi-volume-up" text="{読|よ}む" on={panel === 'read'} onClick={() => choose('read')} />
                    </div>
                    {!flat && tool}
                    <div className={`write-area flex-1 shrink-0 min-h-0 flex ${flat ? 'basis-[82px] p-1.5 pb-0' : 'basis-[96px] p-3 pb-0'} ${writing ? '' : 'hidden'}`}>
                        <textarea ref={area} readOnly={locked} value={draft.content} aria-label="作文の本文" placeholder={wide ? 'ここに 書きましょう。右の 原稿用紙に、たて書きで 出ます。' : 'ここに 書きましょう。「原稿用紙」を おすと、たて書きで 見られます。'}
                            onChange={e => { sel.current = [e.target.selectionStart, e.target.selectionEnd]; setCaret(e.target.selectionStart); write(e.target.value); }}
                            onSelect={e => { sel.current = [e.target.selectionStart, e.target.selectionEnd]; setCaret(e.target.selectionStart); }} onKeyDown={keys}
                            className={`lined-textarea flex-1 min-w-0 size-${settings.textSize}`} />
                    </div>
                    {!writing && paperPane}
                    {goal > 0 && <div className="shrink-0 mx-3 mt-2 h-2 rounded-full bg-slate-200 overflow-hidden" aria-hidden="true"><div className={`h-full ${count >= goal ? 'bg-emerald-600' : 'bg-blue-600'}`} style={{ width: `${Math.min(100, (count / goal) * 100)}%` }}></div></div>}
                    <div className="shrink-0 flex items-center gap-1 pl-3 pr-2 min-h-[44px]">
                        <p className="flex-1 min-w-0 text-sm text-slate-700 leading-snug">
                            <b className="text-lg text-slate-900">{count}</b>字
                            {goal > 0 ? <b className={count >= goal ? 'ml-2 text-emerald-800' : 'ml-2 text-blue-900'}>{count >= goal ? `めあての ${goal}字を こえました！` : `めあてまで あと ${goal - count}字`}</b>
                                : <span className="ml-2">{size.sheets > 0 && `${size.sheets}まいと `}{size.rows}行</span>}
                        </p>
                        {!small && <span className="text-xs text-slate-600 whitespace-nowrap" role="status">{s.saved ? <><i className="bi bi-check-lg" aria-hidden="true"></i> ほぞんずみ</> : 'ほぞんしています'}</span>}
                        <Btn tone="ghost" icon="bi-arrow-counterclockwise" label="もどす" disabled={locked || !past.current.back.length} onClick={() => step('back', 'fwd')} className="!px-0 text-lg" />
                        <Btn tone="ghost" icon="bi-arrow-clockwise" label="やり直す" disabled={locked || !past.current.fwd.length} onClick={() => step('fwd', 'back')} className="!px-0 text-lg" />
                    </div>
                    <div className="shrink-0 flex gap-2 p-2 border-t border-slate-200 bg-slate-50 kb-hide">
                        <Btn icon="bi-folder2-open" onClick={() => { commit(); setOpen('works'); }}>{furi('{作品|さくひん}')}</Btn>
                        <Menu label="ほかの操作" items={more} />
                        {draft.status === 'completed' ? <Btn tone="good" icon="bi-files" onClick={() => copy(draft)} className="flex-1">{furi('コピーして {新|あたら}しく {書|か}く')}</Btn>
                            : draft.status === 'submitted' ? <Btn tone="soft" icon="bi-arrow-return-left" onClick={takeBack} className="flex-1">{furi('{提出|ていしゅつ}を {取|と}り{消|け}す')}</Btn>
                            : <Btn tone="main" icon="bi-send" onClick={submit} disabled={sending} className="flex-1 text-lg">{sending ? 'おくっています…' : furi(draft.returnedAt ? 'もう一度 {提出|ていしゅつ}する' : '{提出|ていしゅつ}する')}</Btn>}
                    </div>
                </section>
                {flat && tool ? tool : wide && paperPane}
            </main>

            <ConnectModal isOpen={open === 'connect'} onClose={() => { setOpen(null); setForSubmit(false); onLinkUsed(); }} host={host} guest={guest} firstCode={linkCode} forSubmit={forSubmit}
                onExport={() => { commit(); exportWork({ ...now.current.draft, status: 'submitted', clientId }); }} />
            <WorksModal isOpen={open === 'works'} onClose={() => setOpen(null)} list={list} currentId={draft.id} isNew={isNew} onOpen={openWork} onNew={startNew} onCopy={copy} onExport={exportWork} onTrash={trash}
                onRestore={d => setList(d.id, { deletedAt: undefined })} onEmpty={emptyTrash} onFiles={takeFiles} />
            <HistoryModal isOpen={open === 'history'} onClose={() => setOpen(null)} items={open === 'history' ? load(HISTORY_KEY, []).filter(x => x.id === draft.id && x.text !== draft.content) : NONE}
                onPick={x => { remember(draft.content); moveCaret(x.text.length); write(x.text); setOpen(null); toast('{前|まえ}の文に もどしました', 'success', { label: '{取|と}り{消|け}す', run: () => step('back', 'fwd') }); }} />
            <StudentSettings isOpen={open === 'settings'} onClose={() => setOpen(null)} settings={settings} onChange={v => setSettings({ ...settings, ...v })} byTeacher={!!klass.paper} install={install} />
            <InstallHelp install={install} />
        </div>
    );
};
