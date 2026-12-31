/* AI 添削を、この端末の中だけで動かす Worker。
 *
 * 作文は、この Worker から外へ 1 文字も出ない。通信するのは「準備」のときに
 * このアプリと同じ場所（./model/）から AI の部品を取りこむ 1 回だけで、
 * あとは端末の中の控え（Cache Storage の genko-ai-parts）だけを読む。
 *
 * 画面とのやりとり（postMessage）:
 *   → { id, type: 'status' | 'prepare' | 'remove' | 'review' | 'stop', job? }
 *   ← { id, type: 'step', value, text } … { id, type: 'done', result } または { id, type: 'error', message } */
import { RELAXED_PROBE, open, parse, load } from './engine.js';
import { Unigram, Bpe, Phrases } from './text.js';
import { Rules } from './rules.js';
import { Edits } from './edits.js';
import { Reviewer } from './review.js';

const STORE = 'genko-ai-parts',
  HERE = new URL('./', self.location.href),
  url = (n) => new URL('model/' + n, HERE).href;
// 控えの名前には、中身の印（sha256 の先頭）をつける。部品の一部だけが新しくなったとき、変わらない部品は取りこみ直さずにすむ
const keyOf = (f) => `${url(f.name)}?${f.sha256.slice(0, 12)}`;
const say = (id, m) => self.postMessage({ id, ...m });
let list = null,
  ready = null;
const stopped = new Set();
// 取りこんだ部品が、手もとの一覧と合わない。たいていは、アプリが新しくなったのに画面が古いまま、のとき
const MOVED = 'AI の部品が新しくなっています。ページを開き直してから、もう一度ためしてください。';

const manifest = async () => {
  if (!list) {
    const r = await fetch(new URL('manifest.json', HERE));
    if (!r.ok) throw new Error('AI の部品の一覧が読めませんでした。');
    list = await r.json();
  }
  return list;
};
const simd = () => {
  try {
    return WebAssembly.validate(RELAXED_PROBE)
      ? 'engine-relaxed.wasm'
      : WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 96, 0, 0, 3, 2, 1, 0, 10, 9, 1, 7, 0, 65, 0, 253, 15, 26, 11]))
        ? 'engine-simd.wasm'
        : '';
  } catch (e) {
    return '';
  }
};
const needs = (m) => m.files.filter((f) => !/^engine-/.test(f.name) || f.name === simd());
const hex = async (b) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', b)), (x) => x.toString(16).padStart(2, '0')).join('');

async function status() {
  const m = await manifest(),
    total = needs(m).reduce((s, f) => s + f.bytes, 0);
  if (!simd() || !('caches' in self)) return { ready: false, unsupported: true, total };
  // 控えを持てない開き方（Firefox のプライベート ウィンドウなど）では、ここで断られる
  const has = await caches.has(STORE).catch(() => null);
  if (has === null) return { ready: false, unsupported: true, total };
  if (!has) return { ready: false, total, have: 0 };
  const c = await caches.open(STORE);
  let have = 0;
  for (const f of needs(m)) if (await c.match(keyOf(f))) have += f.bytes;
  return { ready: have === total, total, have };
}
/** 部品を 1 つずつ取りこむ。途中で切れても、そろった分は残るので続きから始まる */
async function prepare(id) {
  const m = await manifest(),
    F = needs(m),
    total = F.reduce((s, f) => s + f.bytes, 0),
    left = total - ((await status()).have || 0),
    c = await caches.open(STORE);
  let done = 0,
    last = 0;
  const tell = (n) => {
    if (n - last > 262144 || n >= total) {
      last = n;
      say(id, { type: 'step', value: n / total, text: `${(n / 1048576).toFixed(0)} / ${(total / 1048576).toFixed(0)} MB` });
    }
  };
  const est = await (navigator.storage?.estimate?.() ?? {});
  if (est.quota && est.quota - est.usage < left * 1.2)
    throw new Error('この端末の空きが足りません。いらないデータを消してから、もう一度ためしてください。');
  for (const f of F) {
    if (await c.match(keyOf(f))) {
      done += f.bytes;
      tell(done);
      continue;
    }
    for (let t = 0; ; t++) {
      try {
        const r = await fetch(url(f.name), { cache: 'no-store' });
        if (!r.ok || !r.body) throw new Error('読みこめませんでした（' + r.status + '）');
        const b = new Uint8Array(f.bytes),
          rd = r.body.getReader();
        let n = 0;
        for (;;) {
          const { value, done: end } = await rd.read();
          if (end) break;
          if (stopped.has(id)) {
            rd.cancel();
            throw new Error('やめました');
          }
          if (n + value.length > b.length) throw new Error(MOVED);
          b.set(value, n);
          n += value.length;
          tell(done + n);
        }
        if (n !== f.bytes || (await hex(b)) !== f.sha256) throw new Error(MOVED);
        await c.put(keyOf(f), new Response(b, { headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(f.bytes) } }));
        done += f.bytes;
        break;
      } catch (e) {
        if (stopped.has(id)) throw new Error('やめました');
        if (/quota/i.test(e.name + e.message)) throw new Error('この端末の空きが足りません。');
        if (t >= 2 && e.message === MOVED) throw e;
        if (t >= 2) throw new Error('AI の部品を取りこめませんでした。ネットワークを確かめて、もう一度ためしてください。続きから始まります。');
        await new Promise((s) => setTimeout(s, 1500 * (t + 1)));
      }
    }
  }
  const keep = new Set(F.map(keyOf));
  for (const r of await c.keys()) if (!keep.has(r.url)) await c.delete(r); // 古い部品を片づける
  return status();
}
async function remove() {
  ready = null;
  await caches.delete(STORE);
  return status();
}

/** 端末の控えから組み立てる。重みは 1 かたまりずつ読むので、よけいなメモリを使わない */
async function boot(id) {
  const m = await manifest(),
    c = await caches.open(STORE);
  const get = async (n) => {
      const r = await c.match(keyOf(m.files.find((f) => f.name === n)));
      if (!r) throw new Error('AI の準備がまだです。');
      return r;
    },
    json = async (n) => (await get(n)).json();
  const wasm = await (await get(simd())).arrayBuffer(),
    net = async (parts, o) => {
      const E = await open(wasm);
      let H = null,
        at = 0,
        k = 0,
        buf = null;
      const more = async () => {
        const b = new Uint8Array(await (await get(parts[k++])).arrayBuffer());
        at += buf ? buf.length : 0;
        buf = b;
      };
      await more();
      H = parse(buf);
      // 部品は 144×4096 バイトの切れ目で分けてあるので、読みたい場所は必ず 1 つのかたまりの中にある
      const T = await load(
        E,
        H,
        async (off, n) => {
          const p = H.start + off;
          while (p >= at + buf.length) await more();
          return buf.subarray(p - at, p - at + n);
        },
        o,
      );
      buf = null;
      return T;
    };
  say(id, { type: 'step', value: 0, text: 'AI を起こしています' });
  // きまりの表と漢字の表は、アプリ本体といっしょに届く（表を直しても、部品の取りこみ直しはいらない）
  const [fix, kanji, a, b, ph] = await Promise.all([
    ...['words.json', 'kanji.json'].map((n) => fetch(new URL(n, HERE)).then((r) => r.json())),
    ...['words-finder.json', 'words-writer.json', 'phrases.json'].map(json),
  ]);
  const f = await net(m.finder, { ctx: 128 }),
    w = await net(m.writer, { ctx: 224, batch: 32 });
  return new Reviewer({
    rules: new Rules(fix),
    phrases: new Phrases(ph),
    edits: new Edits(kanji),
    finder: { tok: new Unigram(a), net: f },
    writer: { tok: new Bpe(b), net: w },
    opt: m.opt || {},
  });
}
self.onmessage = async ({ data: { id, type, job } }) => {
  try {
    if (type === 'stop') {
      stopped.add(job);
      return;
    }
    let result;
    if (type === 'status') result = await status();
    else if (type === 'prepare') result = await prepare(id);
    else if (type === 'remove') result = await remove();
    else if (type === 'review') {
      ready =
        ready ||
        boot(id).catch((e) => {
          ready = null;
          throw e;
        });
      const r = await ready;
      result = await r.run(job, { step: (value, text) => say(id, { type: 'step', value, text }), stopped: () => stopped.has(id) });
    }
    say(id, { type: 'done', result });
  } catch (e) {
    say(id, {
      type: 'error',
      message: /memory|allocat/i.test(e.message)
        ? 'メモリが足りません。ほかのタブやアプリを閉じてから、もう一度ためしてください。'
        : e.message || 'うまくいきませんでした。',
    });
  } finally {
    stopped.delete(id);
  }
};
