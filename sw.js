"use strict";
const prefix = "asset-book:" + self.registration.scope + ":";
// Change the version whenever any shell resource changes.
const cacheName = prefix + "v13";
const shell = ["index.html","styles.css","app.js","interactions.js","ledger.js","bank-icons.js","pwa.js","database.js","manager.js","wechat.svg","alipay.svg","applepay.svg","paypal.svg",
  "manifest.webmanifest","icon-180.png","icon-192.png","icon-512.png"];
const urls = new Set(shell.map(file => new URL(file, self.registration.scope).href));

self.addEventListener("install", event => {
  event.waitUntil(caches.open(cacheName).then(cache =>
    cache.addAll([...urls].map(url => new Request(url, {cache:"reload"})))));
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith(prefix) && name !== cacheName) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  url.search = "";
  url.hash = "";
  const key = url.href === self.registration.scope ? new URL("index.html",url).href : url.href;
  if (!urls.has(key)) return;
  event.respondWith(caches.open(cacheName).then(async cache =>
    (await cache.match(key)) || fetch(event.request)));
});
