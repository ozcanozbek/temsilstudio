// Temsil Studio service worker: ağ öncelikli, çevrimdışı için önbellek.
// Medya ve kayıtlar asla önbelleğe/sunucuya gitmez; yalnızca uygulama dosyaları.
const CACHE = 'temsil-studio-v9';
const SHELL = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css', 'icons/icon.svg', 'icons/icon-192.png', 'icons/apple-touch-icon.png',
  'js/main.js', 'js/app.js', 'js/util.js', 'js/caps.js', 'js/db.js', 'js/i18n.js', 'js/project.js', 'js/sources.js', 'js/audio.js',
  'js/pcm-worklet.js', 'js/reader.js', 'js/compositor.js', 'js/stage.js', 'js/recorder.js', 'js/webm-duration.js', 'js/pdf.js',
  'js/draw/objects.js', 'js/draw/engine.js', 'js/draw/templates.js',
  'js/ui/index.js', 'js/ui/icons.js', 'js/ui/dialogs.js', 'js/ui/toolbar.js', 'js/ui/panels.js', 'js/ui/library.js',
];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(
    // HTTP önbelleğini atla (ETag ile ucuz doğrulama): güncellemeler hemen gelsin
    fetch(req, { cache: 'no-cache' }).then((res) => {
      if (res.ok && res.type === 'basic') { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req).then((r) => r || caches.match('index.html')))
  );
});
