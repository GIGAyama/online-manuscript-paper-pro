#!/usr/bin/env node
/**
 * ビルド — 原本（src/ と tools/）から、配信する生成物を作る。
 *
 * なぜビルドするのか:
 *   以前は React・ReactDOM・Babel・Tailwind をブラウザへ CDN から読み込み、
 *   2,400 行の JSX を「開くたびに」ブラウザの中で翻訳していた。
 *   学校のネットワークは unpkg.com / cdn.tailwindcss.com / cdnjs を塞いで
 *   いることがあり、1 本でも届かないと画面が白いまま何も出ない。
 *   @babel/standalone だけで約 3MB あった。
 *
 * 生成物（手で編集しない）:
 *   vendor/libs.js … react / react-dom / peerjs / diff-match-patch / lean-qr
 *   css/app.css    … Tailwind が生成した CSS ＋ tools/extra.css
 *   js/app.js      … src/ の JSX・JS を 1 つにつないで、コンパイルした JS
 *   index.html     … CSP に書く 'sha256-…'（直接書いた script の印）だけを書きかえる。ほかは原本
 *
 * 原本（ここを直す）:
 *   src/ / tools/extra.css / tailwind.config.js / index.html
 *
 * ⚠️ 生成物をコミットしている。原本を直してビルドを走らせずに push すると、
 *    配信される画面だけが古いまま残る。tools/check-generated.mjs がそれを止める。
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { transformSync } from '@babel/core';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const kb = (s) => (Buffer.byteLength(s, 'utf8') / 1024).toFixed(1) + ' KB';
const BANNER = '/* 生成物。手で編集しない（npm run build で作り直す） */\n';

// ── ① vendor/libs.js：実行コードは自分側に持つ ──
const VENDOR = [
  ['react', 'node_modules/react/umd/react.production.min.js'],
  ['react-dom', 'node_modules/react-dom/umd/react-dom.production.min.js'],
  // 先生と児童の端末をつなぐ P2P。仲介サーバー（PeerServer）だけは外にある
  ['peerjs', 'node_modules/peerjs/dist/peerjs.min.js'],
];
mkdirSync(join(ROOT, 'vendor'), { recursive: true });
let libs = BANNER;
for (const [name, rel] of VENDOR) {
  const p = join(ROOT, rel);
  if (!existsSync(p)) throw new Error(`${name} が見つかりません: ${rel}（npm ci を実行してください）`);
  libs += `\n/* ${name} */\n` + readFileSync(p, 'utf8').replace(/\/\/#\s*sourceMappingURL=.*$/gm, '');
}
/* 添削の差分（diff_match_patch）。
   以前は cdnjs の 2012 年版を読んでいた。あちらは素の <script> 向けで、
   グローバルに diff_match_patch を置く。npm の diff-match-patch は CommonJS で、
   末尾が module.exports['diff_match_patch'] = … になっている。
   そのまま読むと module が無くて落ちるので、受け皿を用意して画面が使う名前へ移す。 */
libs +=
  '\n/* diff-match-patch（CommonJS を素の script 向けに包んでいる） */\n' +
  '(function () {\n  var module = { exports: {} }, exports = module.exports;\n' +
  readFileSync(join(ROOT, 'node_modules/diff-match-patch/index.js'), 'utf8') +
  '\n  window.diff_match_patch = module.exports.diff_match_patch;\n' +
  '  window.DIFF_DELETE = module.exports.DIFF_DELETE;\n' +
  '  window.DIFF_INSERT = module.exports.DIFF_INSERT;\n' +
  '  window.DIFF_EQUAL = module.exports.DIFF_EQUAL;\n})();\n';
/* 二次元コード（lean-qr）。先生の部屋へつなぐリンクを、教室のスクリーンに映すため。
   QR の画像を作ってくれる外のサービスは使わない（あいことばが外へ出てしまう）。 */
libs +=
  '\n/* lean-qr（CommonJS を素の script 向けに包んでいる） */\n' +
  '(function () {\n  var module = { exports: {} }, exports = module.exports;\n' +
  readFileSync(join(ROOT, 'node_modules/lean-qr/index.js'), 'utf8').replace(/\/\/#\s*sourceMappingURL=.*$/gm, '') +
  '\n  window.makeQr = module.exports.generate || exports.generate;\n})();\n';
writeFileSync(join(ROOT, 'vendor/libs.js'), libs);

// ── ② css/app.css：使うクラスだけを先に作る（ブラウザ内で CSS を生成しない） ──
const tmp = mkdtempSync(join(tmpdir(), 'omp-build-'));
const inCss = join(tmp, 'in.css');
const outCss = join(tmp, 'out.css');
writeFileSync(inCss, '@tailwind base;\n@tailwind components;\n@tailwind utilities;\n');
execFileSync(
  join(ROOT, 'node_modules/.bin/tailwindcss'),
  ['-c', join(ROOT, 'tailwind.config.js'), '-i', inCss, '-o', outCss, '--minify'],
  { stdio: ['ignore', 'ignore', 'inherit'] },
);
const css = readFileSync(outCss, 'utf8') + '\n' + readFileSync(join(ROOT, 'tools/extra.css'), 'utf8');
rmSync(tmp, { recursive: true, force: true });
mkdirSync(join(ROOT, 'css'), { recursive: true });
writeFileSync(join(ROOT, 'css/app.css'), BANNER + css);

// ── ③ js/app.js：JSX の翻訳はビルド時に 1 回だけ ──
// つなぐ順番。前のものが、後ろのものから使われる（const なので、順番を入れかえると動かない）
const SRC = ['store.js', 'room.js', 'text.js', 'sync.js', 'shelf.js', 'particle.js', 'check.js', 'words.js', 'samples.js', 'peer.js', 'parts.jsx', 'paper.jsx', 'ai.jsx', 'link.jsx', 'student.jsx', 'teacher.jsx', 'app.jsx'];
const code = SRC.map((f) => {
  // 先頭の import と export は、検査（tests/）から読むためのもの。画面では 1 つのスクリプトなので外す
  const src = readFileSync(join(ROOT, 'src', f), 'utf8')
    .replace(/^import [^;]*;$/gm, '')
    .replace(/^export (?=const |function |class )/gm, '');
  return transformSync(src, {
    filename: f,
    // useSpread … 別々に訳したファイルをつなぐので、下請けの関数（_extends）が何度も定義されないように
    presets: [['@babel/preset-react', { runtime: 'classic', useSpread: true }]],
    comments: false,
    compact: false,
    babelrc: false,
    configFile: false,
  }).code;
}).join('\n');
mkdirSync(join(ROOT, 'js'), { recursive: true });
writeFileSync(join(ROOT, 'js/app.js'), BANNER + code);

// ── ④ index.html：直接書いた script の印（CSP）を書きかえる ──
// 1 文字でも直したのに印が前のままだと、ブラウザがその script を断る。画面は出るのに、
// 新しい版のお知らせやキーボードの高さ合わせだけが止まるので、気づきにくい。だから、ここで必ず作り直す
const page = join(ROOT, 'index.html');
const html = readFileSync(page, 'utf8');
const marks = [...html.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<script>([\s\S]*?)<\/script>/g)]
  .map((m) => `'sha256-${createHash('sha256').update(m[1]).digest('base64')}'`);
const locked = html.replace(/(<meta http-equiv="Content-Security-Policy" content="[^"]*?script-src 'self' 'wasm-unsafe-eval')[^;"]*/, (_, head) => [head, ...marks].join(' '));
if (!marks.every((m) => locked.includes(m))) throw new Error('index.html の CSP（script-src）が見つかりません');
if (locked !== html) writeFileSync(page, locked);

console.log('ビルド完了');
console.log('  vendor/libs.js', kb(libs));
console.log('  css/app.css   ', kb(css));
console.log('  js/app.js     ', kb(code));
console.log('  index.html     直接書いた script', marks.length, '個の印');
