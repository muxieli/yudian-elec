/* 离线缓存（Service Worker）
 *
 * 目的：手机"添加到桌面"后，看过的元件图在没信号时也能翻。
 * 缓存策略按资源性质分三类，不能一刀切：
 *
 *   /api/*      一律走网络 —— 访问计数和留言必须实时，缓存了就成了假数据
 *   图片        缓存优先 + 后台更新 —— 图大且不常换；换图后第二次打开就是新的
 *   其余（页面/CSS/JS/JSON）网络优先，断网才回退缓存
 *               —— 这几个是"代码"，必须保证用户拿到的是新版
 *
 * 之所以不做"预缓存整站"：36 张实物图有 3.6 MB，首次打开全下完太慢。
 * 让它随着翻看自然积累，体验反而更好。
 */

const CACHE = 'elec-cache-v2';

// sw.js 一定放在站点入口目录里：部署在子路径（如 GitHub Pages 的 /yuduanjiaoxue/）
// 时 BASE 是那个子路径，部署在域名根时就是 '/'。下面所有地址都按 BASE 拼，
// 不写死 '/...'，两种部署方式共用这一份文件。
const BASE = new URL('./', self.location.href).pathname;

const CORE = [
  '',
  'index.html',
  'static/css/style.css',
  'static/js/app.js',
  'static/vendor/qrcode.js',
  'static/manifest.webmanifest',
  'data/components.json',
  'data/quiz.json',
  'data/operations.json',
  'data/selection.json',
  'data/sponsors.json',
].map((p) => BASE + p);

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      // 逐个加：某一个失败（比如数据文件刚好在改）不该让整次安装失败
      await Promise.allSettled(CORE.map((url) => cache.add(url)));
      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
      await self.clients.claim();
    })()
  );
});

const isImage = (pathname) => /\.(png|jpe?g|webp|gif|svg|ico)$/i.test(pathname);

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // 计数、留言这类接口一律放行，不参与缓存
  if (url.pathname.startsWith(BASE + 'api/')) return;

  if (isImage(url.pathname)) {
    event.respondWith(
      (async () => {
        const cached = await caches.match(req);
        const fetching = fetch(req)
          .then((res) => {
            if (res && res.ok) caches.open(CACHE).then((c) => c.put(req, res.clone()));
            return res;
          })
          .catch(() => cached);
        return cached || fetching;
      })()
    );
    return;
  }

  event.respondWith(
    (async () => {
      try {
        const fresh = await fetch(req);
        if (fresh && fresh.ok) {
          const copy = fresh.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return fresh;
      } catch (err) {
        const cached = await caches.match(req);
        if (cached) return cached;
        // 页面请求断网时兜底到首页，别让用户看到浏览器的离线页
        if (req.mode === 'navigate') {
          const home = await caches.match(BASE + 'index.html');
          if (home) return home;
        }
        throw err;
      }
    })()
  );
});
