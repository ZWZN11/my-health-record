/* 健康记录 PWA · Service Worker
 * 目标：
 *   1) 断网后重新打开仍能显示页面（外壳离线可用）
 *   2) 联网打开能看到新版（导航请求 network-first）
 *   3) 检测到内容变化时通知页面弹「有新版本，点击刷新」
 * 注意：只缓存静态外壳，**不做离线补传、不做推送**；记录仍在 localStorage。
 *
 * 每次改动页面内容并重新发布时，把 BUILD 改成新的值（例如 2026-12-15-pwa2），
 * 浏览器会发现 sw.js 变化 → 弹出「有新版本，点击刷新」。
 */
const BUILD = '2026-12-18-storage2';
const CACHE = 'health-record-' + BUILD;
const FLAG = './__update_flag';
const ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png',
  './icon-512-maskable.png',
  './apple-touch-icon.png'
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (e) => {
  if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting();
});

async function handleNavigate(req) {
  try {
    // cache:'reload' 绕过浏览器 HTTP 缓存，保证联网时一定拿到线上最新页面
    const net = await fetch(req, { cache: 'reload' });
    const cache = await caches.open(CACHE);
    const cached = await cache.match('./index.html');
    const netText = await net.clone().text();
    let cachedText = null;
    if (cached) cachedText = await cached.clone().text();
    await cache.put('./index.html', net.clone());
    // 内容有变化 → 通知页面 + 落一个标记（标记给「页面比 SW 先加载完」的情况用）
    if (cachedText !== null && cachedText !== netText) {
      await cache.put(FLAG, new Response('1', { headers: { 'Content-Type': 'text/plain' } }));
      const cs = await self.clients.matchAll({ type: 'window' });
      cs.forEach((c) => c.postMessage({ type: 'CONTENT_UPDATED' }));
    } else {
      await cache.delete(FLAG);
    }
    return net;
  } catch (err) {
    const hit = await caches.match('./index.html', { ignoreSearch: true });
    if (hit) return hit;
    const root = await caches.match('./', { ignoreSearch: true });
    if (root) return root;
    return new Response('<!doctype html><meta charset="utf-8"><body style="font-family:sans-serif;padding:24px">离线且没有缓存，请联网后重试。</body>', {
      status: 200,
      headers: { 'Content-Type': 'text/html; charset=utf-8' }
    });
  }
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    e.respondWith(handleNavigate(req));
    return;
  }

  // 其余同源静态资源：cache-first + 后台更新
  e.respondWith(
    caches.match(req, { ignoreSearch: true }).then((hit) => {
      const net = fetch(req).then((res) => {
        if (res && res.status === 200 && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      }).catch(() => hit);
      return hit || net;
    })
  );
});
