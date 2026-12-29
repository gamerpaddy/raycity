// The page itself never runs the game: it makes the workers, hands on what the player does and shows what goes wrong.
const view = document.getElementById("view"), over = document.getElementById("over"), state = document.getElementById("state");
let failed = false;
// The first lines and the last, to look at from the console
const log = globalThis.log = { first: [], last: [] };
function note(text) { (log.first.length < 400 ? log.first : log.last).push(`${(performance.now() / 1000).toFixed(1)} ${text}`); if (log.last.length > 400) log.last.shift(); }
function fail(text) { failed = true; over.hidden = false; state.textContent = text; console.error(text); }

const cores = Math.min(navigator.hardwareConcurrency || 4, 16);
let shared, made = 0, sound;
const files = new Set();
/** Workers that wait for work, see src/sys/web/thread.rs */
function hire(kind) {
    if (made > 120) return;
    made++;
    const w = new Worker("worker.js", { type: "module", name: kind });
    w.onmessage = e => hear(e.data, w);
    w.onerror = e => console.error(`worker (${kind}): ${e.message}`);
    w.postMessage({ kind, ...shared });
    return w;
}
function hear(m, w) {
    if (m.log) {
        const [level, text] = m.log;
        note(text);
        [console.error, console.warn, console.info][level](text);
    } else if (m.ready) {
        // The module and its memory are there: now all others can share them.
        shared = m.ready;
        log.memory = () => shared.memory.buffer.byteLength / 1e6;
        sound = m.sound;
        hire("cache");
        for (let i = 0; i < cores + 8; i++) hire("thread");
    } else if (m.more) { for (let i = 0; i < m.more; i++) hire("thread"); }
    else if (m.lost) { w.terminate(); made--; hire("thread"); }
    else if (m.first) { if (!failed) over.hidden = true; view.focus(); }
    else if (m.fail) fail(m.fail);
    else if (m.over) { if (!failed) fail("The game has ended. Reload the page to play again."); }
    else if (m.copy !== undefined) navigator.clipboard?.writeText(m.copy).catch(() => {});
    else if (m.window === "grab") { want = m.on; if (want) grab(); else if (locked()) document.exitPointerLock(); }
    else if (m.window === "full") { if (m.on) document.documentElement.requestFullscreen?.().catch(() => {}); else if (document.fullscreenElement) document.exitFullscreen(); }
}

// ---- what the player does
let game, want = false, escaped = 0;
const send = (what, a = 0, b = 0, c = 0, on = false, repeat = false, name = "", text) => game?.postMessage({ e: [what, a, b, c, on, repeat, name, text] });
const locked = () => document.pointerLockElement === view;
function grab() {
    if (locked()) return;
    // Refused without a click or right after Escape: the next click asks again.
    try { view.requestPointerLock({ unadjustedMovement: true })?.catch(() => view.requestPointerLock()?.catch(() => {})); } catch { view.requestPointerLock(); }
}
const pixels = () => [Math.max(1, Math.round(innerWidth * devicePixelRatio)), Math.max(1, Math.round(innerHeight * devicePixelRatio)), devicePixelRatio];
const mods = e => send("mods", e.shiftKey | e.ctrlKey << 1 | e.altKey << 2 | e.metaKey << 3);
// Reload, full screen and the developer tools stay with the browser.
const theirs = e => e.code === "F5" || e.code === "F11" || e.code === "F12" || (e.ctrlKey || e.metaKey) && (e.code === "KeyR" || e.code === "KeyV" || e.shiftKey && (e.code === "KeyI" || e.code === "KeyJ"));

function listen() {
    addEventListener("keydown", e => {
        if (!theirs(e)) e.preventDefault();
        if (e.code === "Escape") { if (performance.now() - escaped < 300) return; escaped = performance.now(); }
        mods(e);
        // AltGr counts as Ctrl and Alt, and does write letters.
        const writes = e.key.length === 1 && !e.metaKey && (!e.ctrlKey || e.altKey);
        send("key", 0, 0, 0, true, e.repeat, e.code, writes ? e.key : undefined);
    });
    addEventListener("keyup", e => { mods(e); send("key", 0, 0, 0, false, false, e.code); });
    addEventListener("mousemove", e => {
        if (!locked()) send("move", e.clientX * devicePixelRatio, e.clientY * devicePixelRatio);
        send("motion", e.movementX, e.movementY);
    });
    view.addEventListener("mousedown", e => {
        e.preventDefault();
        view.focus();
        if (want && !locked()) return grab();
        send("button", e.button, 0, 0, true);
    });
    addEventListener("mouseup", e => send("button", e.button));
    addEventListener("contextmenu", e => e.preventDefault());
    addEventListener("wheel", e => { e.preventDefault(); const k = -1 / [100, 3, 1][e.deltaMode]; send("wheel", e.deltaX * k, e.deltaY * k); }, { passive: false });
    addEventListener("paste", e => send("paste", 0, 0, 0, false, false, "", e.clipboardData.getData("text")));
    const size = () => send("size", ...pixels());
    addEventListener("resize", size);
    addEventListener("focus", () => send("focus", 0, 0, 0, true));
    addEventListener("blur", () => send("focus"));
    document.addEventListener("pointerlockchange", () => {
        // The browser keeps the Escape that frees the mouse to itself; the game should open its menu all the same.
        if (locked() || !want || !document.hasFocus() || performance.now() - escaped < 300) return;
        escaped = performance.now();
        send("key", 0, 0, 0, true, false, "Escape");
        send("key", 0, 0, 0, false, false, "Escape");
    });
    // Browsers allow sound only after a click or a key.
    const start = async () => {
        if (!sound) return;
        removeEventListener("pointerdown", start); removeEventListener("keydown", start);
        const at = sound; sound = undefined;
        const c = new AudioContext({ sampleRate: 48000, latencyHint: "interactive" });
        await c.audioWorklet.addModule("sound.js");
        new AudioWorkletNode(c, "game", { numberOfInputs: 0, outputChannelCount: [2], processorOptions: { buffer: shared.memory.buffer, at } }).connect(c.destination);
        await c.resume();
    };
    addEventListener("pointerdown", start); addEventListener("keydown", start);
}

/** On a host that cannot send the headers: let shared.js add them and load once more. */
async function isolate() {
    if (crossOriginIsolated) { sessionStorage.removeItem("again"); return true; }
    if (!navigator.serviceWorker || sessionStorage.getItem("again")) return false;
    try {
        await navigator.serviceWorker.register("shared.js");
        await navigator.serviceWorker.ready;
    } catch (e) { note(`no service worker: ${e.message}`); return false; }
    sessionStorage.setItem("again", "1");
    location.reload();
    return new Promise(() => {});
}

if (!await isolate()) fail("This page has to come from a server that sends the headers Cross-Origin-Opener-Policy: same-origin and Cross-Origin-Embedder-Policy: require-corp, as `python tools/web.py serve` does.");
else if (!navigator.gpu) fail("This browser offers no WebGPU. A current Chrome or Edge has it.");
else {
    // ?place=Heidelberg&mute becomes --place Heidelberg --mute
    const options = [...new URLSearchParams(location.search)].flatMap(([k, v]) => v === "" ? ["--" + k] : ["--" + k, v]).join("\n");
    const canvas = view.transferControlToOffscreen();
    game = new Worker("worker.js", { type: "module", name: "game" });
    game.onmessage = e => hear(e.data, game);
    game.onerror = e => fail(`The game could not start: ${e.message}`);
    game.postMessage({ kind: "game", canvas, options, size: pixels(), cores }, [canvas]);
    listen();
}
