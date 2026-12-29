// Takes the sound out of the ring in shared memory that src/sys/web/audio.rs fills.
registerProcessor("game", class extends AudioWorkletProcessor {
    constructor({ processorOptions: { buffer, at } }) {
        super();
        [this.read, this.written, this.x, this.len] = at;
        this.counts = new Uint32Array(buffer); this.samples = new Float32Array(buffer);
    }
    process(_, [[left, right]]) {
        const at = Atomics.load(this.counts, this.read), have = Atomics.load(this.counts, this.written) - at >>> 0;
        const n = Math.min(have, left.length);
        for (let i = 0; i < n; i++) { const k = this.x + (at + i >>> 0) % this.len * 2; left[i] = this.samples[k]; right[i] = this.samples[k + 1]; }
        Atomics.store(this.counts, this.read, at + n >>> 0);
        return true;
    }
});
