#!/usr/bin/env node
/**
 * GIGA Standard v4 品質ゲート
 *
 * このリポジトリが「一度直した項目を、次の改修で静かに壊し戻していないか」を機械的に見張る。
 * 人間がレビューで気づけない類の後退（manifest の id を相対パスに戻す、
 * sw.js がキャッシュを全消しするコードに戻る、100vh 単独指定が復活する）を
 * CI で止めるのが目的なので、判定は「実際に効く形になっているか」で書く。
 *
 * 依存パッケージなしで動く（node scripts/check-project.mjs）。
 * 検査を緩めたいときはコードを消さず、quality.config.json の
 * securityExceptions に理由を書いて明示的に許可すること。
 */
import { readFileSync, existsSync, statSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { KANJI_BY_GRADE } from '../tools/fonts/chars.mjs';
import { collectSources, loadConfig } from '../tools/fonts/build-fonts.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const cfg = JSON.parse(readFileSync(join(ROOT, 'quality.config.json'), 'utf8'));
const allowed = new Set((cfg.securityExceptions || []).map((e) => e.rule));

const results = [];
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const has = (p) => existsSync(join(ROOT, p));
const sizeOf = (p) => statSync(join(ROOT, p)).size;
const kb = (n) => `${(n / 1024).toFixed(1)}KB`;

function check(id, label, fn) {
  let ok = false;
  let detail = '';
  try {
    const r = fn();
    ok = r === true || (r && r.ok === true);
    detail = (r && r.detail) || '';
  } catch (e) {
    ok = false;
    detail = e.message;
  }
  results.push({ id, label, ok, detail, waived: !ok && allowed.has(id) });
}

// ---- A. 法務・配布 -------------------------------------------------------
check('license', 'LICENSE がある', () => has('LICENSE'));
check('gitignore', '.gitignore がある', () => has('.gitignore'));
check('dependabot', '.github/dependabot.yml がある', () => has('.github/dependabot.yml'));
check('docs', 'README.md と MANUAL.md が両方ある', () => has('README.md') && has('MANUAL.md'));

// ---- B/C. セキュリティ・堅牢性 -------------------------------------------
/* 画面に出るものは entry だけに書いてあるとはかぎらない。
   2026-08-28 に JSX の事前ビルドを入れたとき、index.html の中身は
   src/（画面と動き）と tools/extra.css（CSS）へ移った。
   entry だけを読むと、**配信物にはちゃんと入っているのに 8 項目が不合格**になる。
   逆に、生成物だけを読むと原本の取りこぼしに気づけない。だから原本も一緒に読む。
   「src/」のように / で終わるものは、中のファイルをぜんぶ読む（ファイルを足したとき、一覧に書き忘れないように）。 */
const sources = (cfg.entrySources || []).flatMap((f) => (f.endsWith('/') ? readdirSync(join(ROOT, f)).filter((n) => /\.jsx?$/.test(n)).map((n) => f + n) : [f]));
const html = [cfg.entry, ...sources]
  .filter((f) => existsSync(join(ROOT, f)))
  .map(read)
  .join('\n');
const sw = read(cfg.serviceWorker);

check('no-localstorage-clear', 'localStorage.clear() を使っていない',
  () => !/localStorage\s*\.\s*clear\s*\(/.test(html));

check('no-wildcard-postmessage', "postMessage の宛先が '*' でない",
  () => !/postMessage\s*\([^)]*['"]\*['"]/.test(html));

check('no-hardcoded-secret', 'APIキーらしき文字列が直書きされていない', () => {
  // Google API キーは AIza で始まる39文字。ソースに現れたら即アウト。
  const hit = html.match(/AIza[0-9A-Za-z_-]{20,}/);
  return { ok: !hit, detail: hit ? '疑わしい文字列を検出' : '' };
});

// コメントは判定から外す。「localStorage には触れない」と説明文に書いただけで
// 違反扱いになると、正しい注意書きを消す方向に力が働いてしまう。
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

check('sw-no-localstorage', 'sw.js が localStorage に触れていない',
  () => !/localStorage/.test(stripComments(sw)));

check('sw-scoped-cache-delete', 'sw.js が自アプリ接頭辞のキャッシュだけを削除する', () => {
  if (!/caches\.keys\s*\(/.test(sw)) return { ok: true, detail: 'caches.keys() を使っていない' };
  // caches.keys() を使うなら、必ず接頭辞での絞り込みが同居していること。
  // これが無い＝同一オリジンの他アプリのキャッシュまで消している。
  return /startsWith\s*\(\s*CACHE_PREFIX/.test(sw);
});

check('pagehide-flush', 'pagehide で保存を確定している（Chromebook のタブ破棄対策）',
  () => /addEventListener\(\s*['"]pagehide['"]/.test(html));

const csp = (() => {
  const m = read(cfg.entry).replace(/<!--[\s\S]*?-->/g, '').match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)"/i);
  return Object.fromEntries(((m && m[1]) || '').split(';').map((d) => d.trim().split(/\s+/)).filter((d) => d[0]).map(([k, ...v]) => [k, v]));
})();
check('csp-present', 'CSP が効いている（決めた script だけが動く）', () => {
  const s = csp['script-src'] || [];
  if (!s.length) return { ok: false, detail: 'CSP が無い' };
  // ここに unsafe-inline や unsafe-eval が入ると、書いてあるだけで何も止めない CSP になる
  const loose = s.filter((x) => x === "'unsafe-inline'" || x === "'unsafe-eval'" || x === '*' || /^https?:/.test(x));
  const inline = [...read(cfg.entry).replace(/<!--[\s\S]*?-->/g, '').matchAll(/<script>([\s\S]*?)<\/script>/g)]
    .map((m) => `'sha256-${createHash('sha256').update(m[1]).digest('base64')}'`);
  const lost = inline.filter((h) => !s.includes(h)).length;
  const old = s.filter((x) => x.startsWith("'sha256-") && !inline.includes(x)).length;
  const open = ['object-src', 'base-uri', 'form-action'].filter((k) => (csp[k] || []).join() !== "'none'");
  return {
    ok: !loose.length && !lost && !old && !open.length,
    detail: [loose.length && `ゆるすぎる: ${loose.join(' ')}`, (lost || old) && '直接書いた script と印が合わない（npm run build）', open.length && `${open.join('・')} が 'none' でない`].filter(Boolean).join(' / ') || `直接書いた script ${inline.length} 個`,
  };
});
check('csp-connect', '画面がつなぐ先が、決めた場所だけ（作文を外へ出さない）', () => {
  const want = new Set(["'self'", ...(cfg.connectHosts || []).flatMap((h) => [`https://${h}`, `wss://${h}`])]);
  const got = csp['connect-src'] || [];
  const extra = got.filter((x) => !want.has(x));
  return { ok: got.length > 0 && !extra.length, detail: extra.length ? `決めていない場所: ${extra.join(' ')}` : (cfg.connectHosts || []).join(' ') };
});

// ---- D. 表示 -------------------------------------------------------------
check('viewport-fit', 'viewport に viewport-fit=cover がある',
  () => /name=["']viewport["'][^>]*viewport-fit=cover/.test(html));

check('viewport-zoomable', '拡大が禁止されていない（user-scalable=no / maximum-scale が無い）', () => {
  const m = html.match(/<meta[^>]*name=["']viewport["'][^>]*>/);
  if (!m) return false;
  return !/user-scalable\s*=\s*no/.test(m[0]) && !/maximum-scale/.test(m[0]);
});

check('dvh', '100vh の単独使用がない（dvh のフォールバックとして書かれている）', () => {
  const lines = html.split('\n');
  const bad = [];
  lines.forEach((line, i) => {
    if (!/100vh/.test(line)) return;
    // 同じ行、または直後の行に dvh があればフォールバックとして正しい
    const near = line + '\n' + (lines[i + 1] || '');
    if (!/dvh/.test(near)) bad.push(i + 1);
  });
  return { ok: bad.length === 0, detail: bad.length ? `行 ${bad.join(', ')}` : '' };
});

check('safe-area', 'safe-area-inset を使っている',
  () => /safe-area-inset/.test(html));

check('visual-viewport', 'visualViewport でソフトキーボードに追従している',
  () => /visualViewport/.test(html));

check('fluid-type', 'clamp() による可変文字サイズがある',
  () => /clamp\(/.test(html));

check('reduced-motion', 'prefers-reduced-motion に対応している',
  () => /prefers-reduced-motion/.test(html));

check('touch-action', 'touch-action を指定している',
  () => /touch-action/.test(html));

check('tap-target', '44px 以上のタップ領域を指定している',
  () => /min-height:\s*44px/.test(html));

check('print-css', '印刷用CSSがある',
  () => /@media\s+print/.test(html));

check('canvas-dpr', 'Canvas を使う場合は devicePixelRatio 補正がある', () => {
  if (!/getContext\(\s*['"]2d['"]/.test(html)) return { ok: true, detail: 'Canvas 未使用' };
  return /devicePixelRatio/.test(html);
});

// ---- E. PWA --------------------------------------------------------------
const manifest = JSON.parse(read(cfg.manifest));

check('manifest-path', 'manifest の id/scope/start_url が配信場所と合っている', () => {
  // 正しい値は「どこで配信するか」で変わる。
  // CNAME があれば独自ドメインの直下に置かれるので "./"。
  // 旧構成（gigayama.github.io/リポジトリ名/）のようにオリジンを他アプリと
  // 共有する配置なら、取り違えを避けるためリポジトリ名の絶対パスが要る。
  //
  // ⚠️ 独自ドメインでリポジトリ名の絶対パスに戻すと、scope がページの URL を
  //    含まなくなり、manifest ごと無視されて PWA としてインストールできなくなる。
  const hasCname = existsSync(join(ROOT, 'CNAME'));
  const want = hasCname ? './' : `/${cfg.repoName}/`;
  const bad = [];
  for (const key of ['id', 'scope', 'start_url']) {
    const v = manifest[key];
    if (typeof v !== 'string' || !v.startsWith(want)) bad.push(`${key}=${v}`);
  }
  return { ok: bad.length === 0, detail: bad.length ? `${bad.join(' / ')}（期待: ${want}）` : `3つとも ${want} から始まる` };
});

check('manifest-icons', 'アイコン4種（any 192/512・maskable 192/512）が揃っている', () => {
  const need = ['192x192 any', '512x512 any', '192x192 maskable', '512x512 maskable'];
  const got = (manifest.icons || []).map((i) => `${i.sizes} ${i.purpose || 'any'}`);
  const missing = need.filter((n) => !got.includes(n));
  return { ok: missing.length === 0, detail: missing.join(' / ') };
});

check('apple-touch-icon', 'apple-touch-icon がある（iOS は maskable 非対応）',
  () => has(join(cfg.iconDir, 'apple-touch-icon.png')) && /apple-touch-icon/.test(html));

check('install-prompt-early', 'beforeinstallprompt を head の最上部で捕まえている', () => {
  const at = html.indexOf('beforeinstallprompt');
  if (at < 0) return { ok: false, detail: '捕捉していない' };
  // 外部スクリプト（CDN）の読み込みより前にあること。
  // 後ろだと通信が遅い端末で合図を取りこぼし、インストールボタンが出なくなる。
  const firstScript = html.search(/<script[^>]+src=/);
  return {
    ok: firstScript < 0 || at < firstScript,
    detail: firstScript >= 0 && at > firstScript ? '外部スクリプトより後ろにある' : '',
  };
});

check('install-button', 'アプリ内にインストールボタンがある',
  () => /pwa-installable/.test(html) && /__deferredInstallPrompt/.test(html));

check('update-toast', '更新の通知を出している',
  () => /あたらしい\s*バージョン/.test(html));

check('sw-skip-waiting-message', 'SKIP_WAITING メッセージで更新を適用できる',
  () => /SKIP_WAITING/.test(sw) && /SKIP_WAITING/.test(html));

check('offline-page', 'offline.html があり、sw.js が先読みしている',
  () => has(cfg.offlinePage) && sw.includes('offline.html'));

check('app-version', 'sw.js に APP_VERSION がある',
  () => /APP_VERSION\s*=\s*['"][^'"]+['"]/.test(sw));

check('ios-install-doc', 'MANUAL に iOS のホーム画面追加手順がある',
  () => /ホーム画面に追加/.test(read('MANUAL.md')));

// ---- F. 性能 -------------------------------------------------------------
check('entry-size', `${cfg.entry} が ${cfg.limits.maxFileLines}行 / ${kb(cfg.limits.maxFileBytes)} 以内`, () => {
  const lines = html.split('\n').length;
  const bytes = sizeOf(cfg.entry);
  return {
    ok: lines <= cfg.limits.maxFileLines && bytes <= cfg.limits.maxFileBytes,
    detail: `${lines}行 / ${kb(bytes)}`,
  };
});

check('icon-size', 'アイコン画像が目安のサイズ以内', () => {
  const bad = [];
  const icon512 = join(cfg.iconDir, 'icon-512.png');
  const maskable512 = join(cfg.iconDir, 'maskable-512.png');
  for (const p of [icon512, maskable512]) {
    if (has(p) && sizeOf(p) > cfg.limits.maxIcon512Bytes) bad.push(`${p} ${kb(sizeOf(p))}`);
  }
  if (has('favicon.png') && sizeOf('favicon.png') > cfg.limits.maxFaviconBytes) {
    bad.push(`favicon.png ${kb(sizeOf('favicon.png'))}`);
  }
  return { ok: bad.length === 0, detail: bad.join(' / ') };
});

check('image-size', `画像が ${kb(cfg.limits.maxImageBytes)} 以内`, () => {
  const bad = [];
  const walk = (dir) => {
    for (const name of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
      const rel = join(dir, name.name);
      if (name.isDirectory()) {
        if (['.git', 'node_modules', '.assets-original'].includes(name.name)) continue;
        walk(rel);
      } else if (/\.(png|jpe?g|gif|webp)$/i.test(name.name)) {
        if (sizeOf(rel) > cfg.limits.maxImageBytes) bad.push(`${rel} ${kb(sizeOf(rel))}`);
      }
    }
  };
  walk('.');
  return { ok: bad.length === 0, detail: bad.join(' / ') };
});

check('initial-js-budget', '初回JSが 300KB 以内', () => {
  // 画面を開くときに読む script の合計（通信で縮んだあとの大きさ）。外の script は 1 本でもあれば不合格
  const src = [...read(cfg.entry).replace(/<!--[\s\S]*?-->/g, '').matchAll(/<script[^>]+src=["']([^"']+)["']/g)].map((m) => m[1]);
  const cdn = src.filter((x) => /^(https?:)?\/\//.test(x));
  if (cdn.length) return { ok: false, detail: `外部スクリプト ${cdn.length} 本` };
  const sum = src.reduce((n, x) => n + gzipSync(readFileSync(join(ROOT, x))).length, 0);
  return { ok: sum <= 300 * 1024, detail: `${src.length} 本 / ${kb(sum)}（圧縮後）` };
});

// ---- 端末の中で動く AI（ai/） ---------------------------------------------
check('ai-on-device', 'AI添削が外の API を呼んでいない（作文を外へ出さない）', () => {
  const code = [...sources, ...readdirSync(join(ROOT, 'ai')).filter((f) => f.endsWith('.js')).map((f) => `ai/${f}`)];
  const bad = code.filter((f) => /generativelanguage|api\.openai|x-goog-api-key|https?:\/\/(?!www\.w3\.org)[^\s'"`)]*\/v1/.test(read(f)));
  return { ok: bad.length === 0, detail: bad.join(' / ') };
});
check('ai-assets', 'AI の部品が一覧（ai/manifest.json）と合っている', () => {
  // 1 バイトでもずれると、先生の端末で「中身が合いません」となって準備が終わらない
  const m = JSON.parse(read('ai/manifest.json'));
  const bad = [];
  for (const f of m.files) {
    const p = `ai/model/${f.name}`;
    if (!has(p)) { bad.push(`${f.name} が無い`); continue; }
    if (sizeOf(p) !== f.bytes || createHash('sha256').update(readFileSync(join(ROOT, p))).digest('hex') !== f.sha256) bad.push(`${f.name} の中身が違う`);
    if (f.bytes > 50 * 1024 * 1024) bad.push(`${f.name} が 50MB を超えている（GitHub の目安）`);
  }
  for (const n of readdirSync(join(ROOT, 'ai/model'))) if (!m.files.some((f) => f.name === n)) bad.push(`${n} が一覧に無い`);
  const total = m.files.reduce((s, f) => s + f.bytes, 0);
  return { ok: bad.length === 0, detail: bad.length ? bad.join(' / ') : `${m.files.length} 個 / ${(total / 1048576).toFixed(1)}MB` };
});
check('ai-notice', 'もとにした AI の利用条件を一緒に配っている', () => {
  // Gemma の再配布の条件。文の形まで決められているので、書きかえない
  const line = 'Gemma is provided under and subject to the Gemma Terms of Use found at ai.google.dev/gemma/terms';
  return read('ai/NOTICE.txt').includes(line) && has('ai/LICENSE-GEMMA.txt') && has('ai/LICENSE-FINDER.txt') && read('terms.html').includes('Gemma');
});
check('ai-cache-kept', 'アプリの更新で AI の部品が消えない', () => {
  // sw.js の掃除に当たる名前にすると、版が上がるたびに数十MB を取り直させてしまう
  const p = read('ai/worker.js').match(/STORE\s*=\s*'([^']+)'/);
  const c = sw.match(/CACHE_PREFIX\s*=\s*'([^']+)'/);
  return !!p && !!c && !p[1].startsWith(c[1]) && sw.includes("'/ai/model/'");
});
check('ai-offline', 'AI添削の動かし方（ai/ の .js と .json）が、ぜんぶ先に取りこまれる', () => {
  // 1 つでも抜けると、ネットがないときだけ AI添削が止まる。つながっているときは動くので、気づけない
  const sw = read('sw.js');
  const lost = readdirSync(join(ROOT, 'ai')).filter((f) => /\.(js|json)$/.test(f) && !sw.includes(`'./ai/${f}'`));
  return { ok: !lost.length, detail: lost.length ? `sw.js の一覧に無い: ${lost.join('、')}` : '' };
});

// ---- 書体 ---------------------------------------------------------------
check('fonts-offline', 'sw.js があとから控える書体が、ぜんぶ在る', () => {
  const list = [...(/const FONTS = \[([^\]]*)\]/.exec(sw)?.[1] || '').matchAll(/'\.\/([^']+)'/g)].map((m) => m[1]), lost = list.filter((f) => !has(f));
  return { ok: list.length > 0 && !lost.length, detail: lost.join(' / ') || `${list.length} 面` };
});
check('fonts-kanji', '小学校で習う漢字と、画面の言葉の字が、配る書体に入っている', () => {
  // どの束にも無い字は、そこだけ端末の別の書体になる（原稿用紙の中で「授業」だけ形が違う）。□にはならないので、気づきにくい
  const faces = [...read('css/fonts.css').matchAll(/@font-face\s*\{([^}]*)\}/g)].map(([, b]) => ({
    family: /font-family: '([^']+)'/.exec(b)[1], soon: sw.includes(`'./fonts/${/fonts\/([^']+)'/.exec(b)[1]}'`),
    range: /unicode-range: ([^;]+)/.exec(b)[1].split(',').map((x) => x.trim().slice(2).split('-').map((h) => parseInt(h, 16))).map(([a, z = a]) => [a, z]),
  }));
  const inside = (list, c) => list.some((f) => f.range.some(([a, z]) => a <= c.codePointAt(0) && c.codePointAt(0) <= z));
  const taught = [...Object.values(KANJI_BY_GRADE).join('')], shown = [...new Set(collectSources(ROOT, loadConfig(ROOT)))].filter((c) => c > '\u3000' && c !== '\ufe0f'), bad = [];
  for (const family of new Set(faces.map((f) => f.family))) {
    const mine = faces.filter((f) => f.family === family), lost = taught.filter((c) => !inside(mine, c)), late = shown.filter((c) => !inside(mine.filter((f) => f.soon), c));
    if (lost.length) bad.push(`${family} のどの束にも無い: ${lost.join('')}`);
    if (late.length) bad.push(`${family} の、はじめに読む束に無い（ネットなしで形が変わる）: ${late.join('')}`);
  }
  return { ok: taught.length > 1000 && faces.length > 0 && !bad.length, detail: bad.join(' / ') || `習う漢字 ${taught.length} 字・画面の字 ${shown.length} 字` };
});

// ---- 出力 ---------------------------------------------------------------
const pad = (s, n) => s + ' '.repeat(Math.max(0, n - [...s].reduce((a, c) => a + (c.charCodeAt(0) > 0x2e80 ? 2 : 1), 0)));
let failed = 0;
let waived = 0;

console.log(`\n品質ゲート: ${cfg.appName}\n${'='.repeat(64)}`);
for (const r of results) {
  let mark;
  if (r.ok) mark = '[32m OK [0m';
  else if (r.waived) { mark = '[33m 免除[0m'; waived++; }
  else { mark = '[31m NG [0m'; failed++; }
  console.log(`${mark} ${pad(r.label, 52)}${r.detail}`);
}

if (waived) {
  console.log(`\n免除した項目（quality.config.json に理由を明記済み）:`);
  for (const e of cfg.securityExceptions) {
    if (results.some((r) => r.id === e.rule && r.waived)) console.log(`  - ${e.rule}: ${e.reason}`);
  }
}

console.log(`${'='.repeat(64)}`);
console.log(`合格 ${results.filter((r) => r.ok).length} / 免除 ${waived} / 不合格 ${failed}\n`);
process.exit(failed > 0 ? 1 : 0);
