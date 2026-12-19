/* 거상 Service Worker — 정적 에셋/오프라인 shell 캐싱, GAS API는 network-only */
const CACHE_NAME = 'geosang-shell-v6';
const SHELL_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './assets/splash.webp',
  './assets/splash-loop.mp4',
  './assets/fonts/Pretendard-Regular.subset.woff2',
  './assets/fonts/Pretendard-SemiBold.subset.woff2',
  './assets/fonts/Pretendard-Bold.subset.woff2',
  './assets/fonts/Pretendard-ExtraBold.subset.woff2',
  './assets/apple-touch-icon.png',
  './assets/icon-192.png',
  './assets/icon-512.png',
  './assets/icon-maskable-512.png',
  './assets/favicon-32.png'
  // geosang-bgm.mp3 은 첫 로드에 미리 받지 않는다(preload=none). 재생할 때 fetch 되어 런타임 캐시에 담긴다.
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.allSettled(SHELL_ASSETS.map((url) => cache.add(new Request(url, { cache: 'reload' }))))
    ).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  let url;
  try { url = new URL(req.url); } catch (_) { return; }
  // 다른 출처(Google Apps Script 동기화 API, 코스피 조회 등)는 절대 캐시하지 않고 네트워크로만 보낸다.
  if (url.origin !== self.location.origin) return;
  // 페이지 이동(HTML)은 네트워크 우선, 실패하면 캐시된 shell을 돌려준다. (오프라인 첫 화면도 열린다)
  const isDoc = req.mode === 'navigate' || url.pathname.endsWith('/') || url.pathname.endsWith('/index.html');
  if (isDoc) {
    event.respondWith(
      fetch(req).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put('./index.html', copy)).catch(() => {});
        }
        return res;
      }).catch(() => caches.match('./index.html').then((hit) => hit || caches.match('./')))
    );
    return;
  }
  // 정적 에셋(이미지·음악·폰트·영상·manifest·우주 기지 크루)은 캐시 우선.
  event.respondWith(
    caches.match(req).then((hit) => {
      if (hit) return hit;
      return fetch(req).then((res) => {
        if (res && res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return res;
      });
    })
  );
});
