// One worker of the game: "game" draws and takes the player's input, "cache" owns the file, "thread" does whatever comes up.
import init, * as raycity from "./raycity.js";
const STACK = 4 << 20;

// ---- what src/sys/web/mod.rs calls
// The browser remembers pipelines for as long as somebody holds them.
let cold, warm;
if (globalThis.GPUDevice) {
    const make = GPUDevice.prototype.createComputePipeline;
    GPUDevice.prototype.createComputePipeline = function (d) {
        if (!cold) return make.call(this, d);
        const from = performance.now();
        cold.push(this.createComputePipelineAsync(d).then(p => { rc_log(2, `raycity compiled ${d.label} in ${((performance.now() - from) / 1000).toFixed(1)} s`); return p; }));
        return {};
    };
}
let file, body = new Uint8Array(), head;
Object.assign(globalThis, {
    rc_now: () => performance.timeOrigin + performance.now(),
    rc_log: (level, text) => postMessage({ log: [level, text] }),
    rc_more: more => postMessage({ more }),
    rc_http(method, url, text, kind, ms) {
        const x = new XMLHttpRequest();
        body = new Uint8Array(); head = undefined;
        try {
            x.open(method, url, false);
            x.responseType = "arraybuffer";
            x.timeout = ms;
            if (kind) x.setRequestHeader("Content-Type", kind);
            x.send(method === "GET" ? null : text);
        } catch { return 0; }
        body = new Uint8Array(x.response ?? 0); head = x;
        return x.status;
    },
    rc_body() { const b = body; body = new Uint8Array(); return b; },
    rc_header: name => { const all = head?.getAllResponseHeaders().toLowerCase() ?? ""; return all.includes(name + ":") ? head.getResponseHeader(name) ?? undefined : undefined; },
    rc_window: (window, on) => postMessage({ window, on }),
    rc_copy: copy => postMessage({ copy }),
    rc_warm() { cold = []; },
    async rc_warmed() { const all = cold; cold = undefined; warm = await Promise.allSettled(all); },
    rc_file_size: () => file.getSize(),
    rc_file_read(at, len) { const b = new Uint8Array(len); return b.subarray(0, file.read(b, { at })); },
    // A copy, as files are not written from shared memory.
    rc_file_write(at, b) { try { return file.write(b.slice(), { at }) === b.length; } catch { return false; } },
    rc_file_cut: at => { file.truncate(at); file.flush(); },
});

let running = false;
function frame() {
    let next = false;
    const go = () => {
        if (next) return;
        next = true;
        let on;
        try { on = raycity.game_frame(); } catch (e) { postMessage({ fail: `The game has crashed: ${e.message ?? e}` }); return; }
        if (!running) { running = true; postMessage({ first: true }); waiting.splice(0).forEach(e => raycity.game_event(...e)); }
        if (on) frame(); else postMessage({ over: true });
    };
    requestAnimationFrame(go);
    // In a hidden tab no pictures are asked for; the world still goes on, slowly.
    setTimeout(go, 1000);
}
const waiting = [];
onmessage = async ({ data: m }) => {
    if (m.e) { if (running) raycity.game_event(...m.e); else waiting.push(m.e); return; }
    if (m.kind === "game") {
        try {
            const module = await WebAssembly.compileStreaming(fetch("raycity_bg.wasm"));
            const { memory } = await init({ module_or_path: module, thread_stack_size: STACK });
            postMessage({ ready: { module, memory }, sound: [...raycity.sound_at()] });
            await raycity.game_start(m.canvas, m.options, ...m.size, m.cores);
            frame();
            warm = undefined;
        } catch (e) { postMessage({ fail: `The game could not start: ${e.message ?? e}` }); }
        return;
    }
    await init({ module_or_path: m.module, memory: m.memory, thread_stack_size: STACK });
    if (m.kind === "cache") {
        try {
            const dir = await navigator.storage.getDirectory();
            const at = await dir.getFileHandle("raycity.cache", { create: true });
            // After a reload the page before may still have it for a moment.
            for (let i = 0; !file; i++) try { file = await at.createSyncAccessHandle(); } catch (e) { if (i === 12) throw e; await new Promise(r => setTimeout(r, 250)); }
        } catch (e) { rc_log(1, `no place for a cache, everything is downloaded anew: ${e.message}`); }
        try { raycity.cache_main(!!file); } catch (e) { rc_log(0, `the cache has ended: ${e.stack ?? e}`); }
        return;
    }
    // Comes back only if the work went wrong: then this one is spent.
    try { raycity.thread_main(); } catch (e) { rc_log(1, `a worker ended: ${e.stack ?? e}`); }
    postMessage({ lost: true });
};
