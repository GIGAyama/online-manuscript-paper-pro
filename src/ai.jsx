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

const AiProgress = ({ value, text }) => (
    <div role="status" aria-live="polite">
        <div className="h-3 rounded-full bg-slate-200 overflow-hidden" aria-hidden="true"><div className="h-full bg-amber-600 transition-all" style={{ width: `${Math.round(Math.min(1, value || 0) * 100)}%` }}></div></div>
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
    const remove = async () => { try { setSt(await AI.remove()); showToast('AI の部品を、この端末から消しました'); } catch (e) { setError(e.message); } };
    return (
        <div className="space-y-3">
            <p className="text-sm text-slate-700 leading-relaxed">
                AI は<b>この端末の中だけ</b>で動きます。作文は外へ送りません。APIキーも、回数の上限も、料金もありません。はじめに 1 回だけ、AI の部品{st && st.total ? `（${formatMB(st.total)}）` : ''}を取りこみます。そのあとは、ネットにつながなくても使えます。
            </p>
            {st && st.unsupported && <p className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-sm font-bold text-amber-900">このブラウザでは AI を動かせません。Chrome・Edge・Safari などを新しくするか、シークレットではない、ふつうのウィンドウで開き直してください。</p>}
            {error && <p role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-300 text-sm font-bold text-rose-800">{error}</p>}
            {run ? (
                <>
                    <AiProgress value={run.value} text={`取りこんでいます…　${run.text}`} />
                    <Btn onClick={() => job.current && job.current.stop()} className="w-full">やめる</Btn>
                </>
            ) : st && st.ready ? (
                <div className="flex flex-wrap items-center gap-3">
                    <span className="text-sm font-bold text-emerald-800"><i className="bi bi-check-circle-fill mr-1" aria-hidden="true"></i>準備ずみです</span>
                    <Btn tone="danger" onClick={remove} className="text-sm">この端末から消す</Btn>
                </div>
            ) : (
                <Btn tone="ai" icon="bi-magic" onClick={start} disabled={!st || st.unsupported} className="w-full">{st && st.have ? '続きから準備する' : 'AI を準備する'}</Btn>
            )}
            <p className="text-xs text-slate-600 leading-relaxed">
                Google の Gemma と、SB Intuitions の日本語モデルをもとに、作文添削だけに絞って作り直した小さな AI です。
                <a href="./ai/NOTICE.txt" target="_blank" rel="noopener" className="underline text-blue-800">もとにしたものと利用条件</a>
            </p>
        </div>
    );
};

const AI_KINDS = { fix: ['なおす', 'bg-rose-100 text-rose-800'], look: ['読み直す', 'bg-violet-100 text-violet-900'], form: ['きまり', 'bg-amber-100 text-amber-900'], ask: ['問いかけ', 'bg-blue-100 text-blue-800'] };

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
        <Modal isOpen={true} onClose={onClose} keepOpen title={<><i className="bi bi-magic text-amber-700 mr-2" aria-hidden="true"></i>AIの提案をたしかめる{total > 1 && <span className="ml-2 text-sm text-slate-600">{position} / {total}</span>}</>} foot={<>
            <Btn onClick={onSkip} disabled={!open} className="flex-1">{position < total ? 'つけずに次へ' : 'つけない'}</Btn>
            <Btn tone="red" onClick={() => onApply(chosen)} disabled={!open || chosen.length === 0} className="flex-1">{chosen.length}件をつける{position < total ? '（次へ）' : ''}</Btn>
        </>}>
            <div className="space-y-3">
                <p className="font-bold text-slate-800">{entry.draft.name}　「{entry.draft.title}」</p>
                <p className="text-sm text-slate-700 leading-relaxed">AI はまちがえることがあります。つけるものだけに印を入れてください（AI に自信のないものは、はじめは印が入っていません）。コメントは、ここで書き直せます。<b>下の「つける」を押すまで、児童には届きません。</b></p>
                <ul className="space-y-2">
                    {rows.map((r, i) => {
                        const [label, color] = AI_KINDS[r.kind] || AI_KINDS.fix;
                        return (
                            <li key={i} className={`flex gap-1 sm:gap-2 p-2 rounded-xl border ${r.on ? 'border-amber-400 bg-amber-50/60' : 'border-slate-300 bg-slate-50'}`}>
                                <label className="shrink-0 w-11 h-11 flex items-center justify-center cursor-pointer">
                                    <input type="checkbox" checked={r.on} onChange={e => change(i, { on: e.target.checked })} aria-label={`「${text.slice(r.start, r.end)}」への提案をつける`} className="w-6 h-6 accent-amber-700 cursor-pointer" />
                                </label>
                                <div className="flex-1 min-w-0">
                                    <p className="text-sm text-slate-700 leading-relaxed mb-1">
                                        <span className={`inline-block mr-2 px-2 py-0.5 rounded-full text-xs font-bold ${color}`}>{label}</span>
                                        <Snippet text={text} start={r.start} end={r.end} />
                                    </p>
                                    <textarea ref={fitHeight} maxLength={WORDS_MAX} value={r.comment} onChange={e => change(i, { comment: e.target.value })} rows={2} aria-label="児童に見せるコメント" className="field leading-relaxed resize-y"></textarea>
                                    {/* 問いかけは、同じ場面のほかの候補に取りかえられる。書き直した言葉も、ひと回りすると戻ってくる */}
                                    {r.others && r.others.length > 0 && (
                                        <button type="button" onClick={() => change(i, { comment: r.others[0], others: [...r.others.slice(1), r.comment].filter(Boolean) })} className="min-h-[44px] px-2 text-sm font-bold text-blue-800 hover:text-blue-900 underline"><i className="bi bi-arrow-repeat mr-1" aria-hidden="true"></i>べつの問いかけにする</button>
                                    )}
                                </div>
                            </li>
                        );
                    })}
                </ul>
            </div>
        </Modal>
    );
};
