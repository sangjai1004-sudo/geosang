/* ==========================================================================
   오사카 2027 — Service Worker
   오프라인 캐싱 (사진·CSS·JS·아이콘 모두 프리캐시)
   파일을 수정하면 CACHE_VERSION 을 올려 주세요.
   ========================================================================== */
const CACHE_VERSION = 'osaka-2027-v1.1.6';

const PRECACHE_URLS = [
  './',
  './index.html',
  './css/styles.css',
  './js/store.js',
  './js/sync.js',
  './js/guide-data.js',
  './js/weather.js',
  './js/app.js',
  './manifest.json',
  './icons/favicon-32.png',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './images/hero_dotonbori.jpg',
  './images/tsutenkaku.jpg',
  './images/kiyomizu.jpg',
  './images/fushimi.jpg',
  './images/arashiyama.jpg',
  './images/tenjinbashisuji.jpg',
  './images/usj.jpg',
  './images/nakanoshima.jpg',
  './images/og-cover.jpg'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k !== CACHE_VERSION).map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try { url = new URL(req.url); } catch (e) { return; }
  if (url.origin !== self.location.origin) return; // 외부(폰트 CDN·구글 지도·GAS API·Open-Meteo/wttr.in/MET Norway 날씨 API)는 캐시 가로채기 없이 그대로 네트워크로 패스스루

  // 페이지 이동: 네트워크 우선, 오프라인이면 캐시된 index.html
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_VERSION).then((c) => c.put('./index.html', copy)).catch(() => {});
        }
        return res;
      }).catch(() =>
        caches.match('./index.html').then((r) => r || caches.match('./'))
      )
    );
    return;
  }

  // 정적 자원: 캐시 우선, 없으면 네트워크 후 캐시 저장
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (res && res.status === 200 && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE_VERSION).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      });
    })
  );
});
