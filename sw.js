/* オンライン原稿用紙 Pro - Service Worker */
/*
 * 【最重要】activate では自アプリ以外のキャッシュを削除しない。
 *   旧配信元の gigayama.github.io は数十個のアプリが同一オリジンを共有していた。
 *   同居する配置に戻したときに他アプリを巻き込まないよう、
 *   CACHE_PREFIX で始まるキャッシュだけを掃除する。
 *   以前はここで caches.keys() の結果を全部消していた。そのため
 *   このアプリを開くたびに、同じ端末に入っている他の GIGA アプリの
 *   キャッシュまで巻き添えで消え、それらがオフラインで起動しなくなっていた。
 *
 * この Service Worker は localStorage を一切さわらない。
 *   児童の作文（genko_pro_*）にも、アプリ間で共有する study.records.v1 にも触れない。
 *
 * AI の部品（genko-ai-parts）は ai/worker.js の持ちもの。名前が CACHE_PREFIX で
 *   始まらないので、アプリを新しくしても消えず、取りこみ直しにならない。
 */
const CACHE_PREFIX = 'genko-pro-';
// APP_VERSION は手で上げない。node tools/build-sw.mjs が先読み対象の中身から自動で決める
const APP_VERSION = 'v1e900d37'; /* __APP_VERSION__ */
const CACHE_NAME = CACHE_PREFIX + APP_VERSION;

const APP_SHELL = [
  './',
  './index.html',
  // 利用規約・プライバシーの行き先を出す部品。並べておかないと、圏外で開いた
  // ときだけリンクが 1 本も出ない（行き先そのものは開けなくても、どこにあるかは
  // 見えているほうがいい）。
  './web/giga-app-links.js',
  './offline.html',
  './manifest.webmanifest',
  './favicon.png',
  // 自己ホストにしたライブラリ・アイコン・書体（生成物）。
  // ⚠️ ここから漏れると「オフラインでは素の HTML が半分だけ動く」になり、
  //    しかも画面は出るので気づけない。
  './vendor/libs.js',
  './vendor/icons.css',
  './css/app.css',
  './css/fonts.css',
  './js/app.js',
  // AI添削の動かし方（合わせて250KBほど）。AI の部品そのもの（ai/model/、数十MB）は
  // 先生が「AI を準備する」を押したときだけ取りこむので、ここには並べない。
  './ai/worker.js',
  './ai/engine.js',
  './ai/text.js',
  './ai/rules.js',
  './ai/words.json',
  './ai/edits.js',
  './ai/kanji.json',
  './ai/asks.js',
  './ai/asks.json',
  './ai/review.js',
  './ai/manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/maskable-192.png',
  './icons/maskable-512.png',
  './icons/apple-touch-icon.png'
];

// 実行時キャッシュを許可する外部ホスト。
//
// ⚠️ 2026-08-28、ライブラリ・アイコン・書体をすべて自己ホストにしたので、
//    ここに並べる CDN は 1 つも要らなくなった。空のままにしておくこと。
//    書き足すということは、また外から取りはじめたということである。
const RUNTIME_CACHE_HOSTS = [];

// 書体（fonts/*.woff2）は、先読みには入れない（重くなって、オフラインのじゅんびが おそくなる）。
// 画面と原稿用紙でよく使う面だけ、そのあとで控える。ほかの面（めずらしい漢字など）は、使ったときに実行時の控えに入る。
const FONTS = ['./fonts/zen-maru-gothic-500-1.woff2', './fonts/zen-maru-gothic-500-2.woff2', './fonts/shippori-mincho-400-1.woff2', './fonts/shippori-mincho-400-2.woff2'];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    // cache.addAll は1本でも失敗すると全体が巻き戻り、
    // オフライン起動そのものができなくなる。1本ずつ入れて取りこぼしを許容する。
    await Promise.all(APP_SHELL.map((url) =>
      cache.add(new Request(url, { cache: 'reload' }))
           .catch((err) => console.warn('[sw] precache skipped', url, err))
    ));
    // ここで skipWaiting() は呼ばない。
    // 新しい版はいったん待機させ、画面側のトーストで
    // 「さいしんに する」を児童が押したときに初めて入れ替える。
    // 黙って入れ替えると、作文を書いている最中に中身が変わって驚かせてしまう。
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys
        // ← 自アプリ接頭辞のものだけを削除する。ここを外すと
        //    同一オリジンの他アプリを巻き添えにする。
        .filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME)
        .map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
      .then(() => {
        // はじめて開いたときの書体は、この番人が働きはじめる前に読まれるので、下の実行時の控えに入らない。
        // そのまま 2 回目を圏外で開くと、書体だけが変わってしまう。よく使う面だけ、ここで控える
        // （いま読んだばかりなので、ふつうはブラウザの手もとから取れて、通信はふえない）。
        // ⚠️ 終わるのを待たない（return しない）。待つと、書体が届くまで、画面の読みこみがぜんぶ止まる。
        //    学校の遅い回線で「さいしんに する」をおすと、何秒も白いままになった。取れなくても、つぎに使ったときに控えに入る
        caches.open(CACHE_NAME).then((cache) => FONTS.forEach(async (url) => {
          try { if (!await cache.match(url)) await cache.add(url); } catch (e) { /* つぎの機会に */ }
        }));
      })
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // PeerJSシグナリングなどの動的通信はキャッシュしない
  const isSameOrigin = url.origin === self.location.origin;
  const isRuntimeHost = RUNTIME_CACHE_HOSTS.includes(url.hostname);
  if (!isSameOrigin && !isRuntimeHost) return;

  // AI の部品は ai/worker.js が自分で確かめて控える。ここでも控えると、
  // 数十MB を二重に持つうえ、読むたびに裏で取り直してしまう。
  if (isSameOrigin && url.pathname.includes('/ai/model/')) return;

  // ページ本体はネットワーク優先（更新を確実に取得）、オフライン時はキャッシュへフォールバック
  if (request.mode === 'navigate') {
    // アプリ本体のページは './index.html' の名前で控える。ほかのページ（プライバシー・利用規約・
    // AI の利用条件など）は、そのページの名前で控える。同じ名前にすると、あとから開いたページが
    // アプリ本体の控えを上書きして、圏外で開いたときにアプリが出なくなる。
    const home = new URL('./', self.location.href).pathname;
    const page = url.pathname === home || url.pathname === home + 'index.html' ? './index.html' : url.origin + url.pathname;
    event.respondWith(
      fetch(request)
        .then((response) => {
          // エラーページ(404/5xx)をオフライン用に焼き込まないようokのときだけ保存する
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(page, copy));
          }
          return response;
        })
        // index.html すら入っていない（初回起動が圏外だった等）ときに
        // ブラウザ既定の白い恐竜画面を見せないよう offline.html を出す。
        .catch(async () =>
          (await caches.match(page)) || (await caches.match('./offline.html'))
        )
    );
    return;
  }

  // 静的アセットはキャッシュ優先 + バックグラウンド更新（stale-while-revalidate）
  event.respondWith(
    caches.match(request).then((cached) => {
      const networkFetch = fetch(request)
        .then((response) => {
          if (response && (response.ok || response.type === 'opaque')) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => cached);
      return cached || networkFetch;
    })
  );
});

// 画面側で「さいしんに する」が押されたときだけ待機を解除する
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});
