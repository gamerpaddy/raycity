// Shared memory needs two headers that plain hosts such as GitHub Pages cannot send. This service worker adds them to our own files.
addEventListener("install", () => skipWaiting());
addEventListener("activate", e => e.waitUntil(clients.claim()));
addEventListener("fetch", e => {
    // Map servers are asked directly.
    if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
    e.respondWith((async () => {
        // "no-cache" asks whether the file is still the same, so that script and program always fit together.
        const r = await fetch(e.request.url, { cache: "no-cache", credentials: "same-origin" });
        const headers = new Headers(r.headers);
        headers.set("Cross-Origin-Opener-Policy", "same-origin");
        headers.set("Cross-Origin-Embedder-Policy", "require-corp");
        headers.set("Cross-Origin-Resource-Policy", "same-origin");
        return new Response(r.body, { status: r.status, statusText: r.statusText, headers });
    })());
});
