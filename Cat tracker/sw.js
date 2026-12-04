/* Offline support (service worker). Keeps a full, matching copy of the app's
   files on the device so it opens with no internet.

   - The main page is "network first": when online you always get the newest
     version (and the app's update check keeps working); offline, the saved copy.
   - Every time a fresh main page arrives, all the files it links to are saved and
     files from older versions are removed, so the offline copy is never a mix.
   - Other app files are "cache first" (fast, and work offline).
   - Anything from other websites (e.g. YouTube) is left alone.
   Your kittens, weights and documents are NOT stored here; they live in the
   browser's own storage and are never touched by this file. */
'use strict';

// Only change this if the way files are cached changes; normal releases don't need it.
var CACHE = 'kitten-tracker-offline-1';
var EXTRA = [
  'js/vendor/pdfjs/pdf.min.js',
  'js/vendor/pdfjs/pdf.worker.min.js',
  'icon.png', 'icon-152.png', 'icon-512.png'
];
var PAGE_TIMEOUT_MS = 4000;

function abs(path) { return new URL(path, self.registration.scope).href; }
function pageKey() { return abs('./'); }

// Local files referenced by index.html (scripts, stylesheet, icons).
function assetsIn(html) {
  var out = {}, re = /(?:src|href)="([^"#][^"]*)"/g, m;
  while ((m = re.exec(html))) {
    if (/^(?:[a-z]+:)?\/\//i.test(m[1]) || /^(?:data|mailto|tel|javascript):/i.test(m[1])) continue;
    out[abs(m[1])] = true;
  }
  EXTRA.forEach(function (p) { out[abs(p)] = true; });
  return Object.keys(out);
}

// Save a fresh main page plus everything it needs, then drop leftovers.
function storePage(html) {
  var assets = assetsIn(html);
  return caches.open(CACHE).then(function (cache) {
    return Promise.all(assets.map(function (url) {
      return cache.match(url).then(function (hit) {
        if (hit) return;
        return fetch(url).then(function (res) { if (res.ok) return cache.put(url, res); });
      });
    })).then(function () {
      // Only replace the saved page once all its files are in, so offline always works.
      return cache.put(pageKey(), new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } }));
    }).then(function () {
      var keep = {};
      keep[pageKey()] = true;
      assets.forEach(function (u) { keep[u] = true; });
      return cache.keys().then(function (reqs) {
        return Promise.all(reqs.map(function (r) { if (!keep[r.url]) return cache['delete'](r); }));
      });
    });
  });
}

self.addEventListener('install', function (event) {
  event.waitUntil(
    fetch(abs('index.html') + '?sw=' + Date.now())
      .then(function (res) {
        if (!res.ok) throw new Error('Could not download the app (' + res.status + ')');
        return res.text();
      })
      .then(storePage)
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (names) {
      return Promise.all(names.map(function (n) { if (n !== CACHE) return caches['delete'](n); }));
    }).then(function () { return self.clients.claim(); })
  );
});

function isPage(req, url) {
  if (req.mode === 'navigate') return true;
  var scopePath = new URL(self.registration.scope).pathname;
  return url.pathname === scopePath || url.pathname === scopePath + 'index.html';
}

function networkFirstPage(event) {
  var req = event.request;
  var fromNet = fetch(req).then(function (res) {
    if (!res.ok) return res;
    // Keep a copy (and its files) for offline use, without slowing this response.
    var copy = res.clone();
    var saving = copy.text().then(storePage)['catch'](function () {});
    try { event.waitUntil(saving); } catch (e) { /* older Safari: let it finish on its own */ }
    // Pages that came through a redirect can't be handed to a navigation as-is.
    if (!res.redirected) return res;
    return res.blob().then(function (b) { return new Response(b, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } }); });
  });
  var timeout = new Promise(function (resolve) { setTimeout(function () { resolve(null); }, PAGE_TIMEOUT_MS); });
  return Promise.race([fromNet['catch'](function () { return null; }), timeout]).then(function (res) {
    if (res) return res;
    return caches.match(pageKey()).then(function (hit) { return hit || fromNet; });
  });
}

function cacheFirst(req) {
  return caches.match(req).then(function (hit) {
    if (hit) return hit;
    return fetch(req).then(function (res) {
      if (res.ok && res.type === 'basic') {
        var copy = res.clone();
        caches.open(CACHE).then(function (c) { c.put(req, copy); });
      }
      return res;
    });
  });
}

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin || url.href.indexOf(self.registration.scope) !== 0) return;
  if (url.pathname.slice(-6) === '/sw.js') return;
  event.respondWith(isPage(req, url) ? networkFirstPage(event) : cacheFirst(req));
});
