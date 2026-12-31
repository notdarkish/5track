// Keeps a copy of the website in the browser, so it opens without internet.
// With internet the newest version always comes first, so this file only changes when a file is added or removed.
const CACHE = "5track-1";
const SLOW_CONNECTION = 4000; // After this time, the saved copy is shown

const FILES = [
    "/", "/login", "/manifest.json", "/css/style.css",
    "/js/account.js", "/js/ambient.js", "/js/calendar.js", "/js/city.js", "/js/figure.js", "/js/login.js", "/js/login-sky.js",
    "/js/qada.js", "/js/recovery.js", "/js/reminders.js", "/js/script.js",
    "/js/sky.js", "/js/sky-city.js", "/js/sky-moods.js", "/js/sky-shaders.js", "/js/sky-stars.js",
    "/images/check.svg", "/images/favicon.svg", "/images/gold-wave.svg",
    "https://cdn.jsdelivr.net/npm/bulma@1.0.4/css/bulma.min.css",
    "https://fonts.googleapis.com/css2?family=Google+Sans:ital,opsz,wght@0,17..18,400..700;1,17..18,400..700&display=swap"
];

self.addEventListener("install", event => {
    self.skipWaiting();
    event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(FILES)));
});

self.addEventListener("activate", event => {
    event.waitUntil(Promise.all([
        self.clients.claim(),
        caches.keys().then(names => Promise.all(names.filter(name => name !== CACHE).map(name => caches.delete(name))))
    ]));
});

// The files of this website
async function newestFirst(request) {
    const cache = await caches.open(CACHE);
    const { origin, pathname } = new URL(request.url);
    const saved = await cache.match(origin + pathname, { ignoreVary: true });
    const download = fetch(request).then(response => {
        if (response.ok) {
            cache.put(origin + pathname, response.clone());
        }
        return response;
    });
    if (!saved) {
        return download;
    }
    const wait = new Promise(resolve => setTimeout(resolve, SLOW_CONNECTION, saved));
    return Promise.race([download.catch(() => saved), wait]);
}

// Bulma and the font, which never change at the same address
async function savedFirst(request) {
    const cache = await caches.open(CACHE);
    const saved = await cache.match(request, { ignoreVary: true });
    if (saved) {
        return saved;
    }
    const response = await fetch(request);
    if (response.ok) {
        cache.put(request, response.clone());
    }
    return response;
}

// Accounts are never saved here, account.js takes care of them
self.addEventListener("fetch", event => {
    const { request } = event;
    const { origin, pathname } = new URL(request.url);
    if (request.method !== "GET" || pathname.startsWith("/api/")) {
        return;
    }
    if (origin === self.location.origin) {
        event.respondWith(newestFirst(request));
    } else if (["style", "font"].includes(request.destination)) {
        event.respondWith(savedFirst(request));
    }
});
