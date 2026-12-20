// Streaming onset detector. Both songs are checked for every emulator. No
// seed, frame rate or assumed delay from BGM to battle initialization is used.
const RATE = 8000;
const SIZE = 160; // 20 ms Hann window, 5 ms hop
const HOP = 40;
const BANDS = 32;
const FRAMES = 100;
const MIN_SCORE = 0.36;

// One bit per frequency per hop: above/below the time mean of that band.
// References start at the first simultaneous SPU notes in the Bilyouma and
// Erugiosu replays. Only the sign fingerprints are needed, not the recordings.
function fingerprint(bits) {
    const pattern = new Float32Array(FRAMES * BANDS);
    const means = new Float64Array(BANDS);
    for (let i = 0; i < FRAMES; i++) {
        const mask = parseInt(bits.slice(8 * i, 8 * i + 8), 16);
        for (let k = 0; k < BANDS; k++) {
            const bit = (mask >>> k) & 1;
            pattern[i * BANDS + k] = bit;
            means[k] += bit / FRAMES;
        }
    }
    let energy = 0;
    for (let i = 0; i < pattern.length; i++) {
        pattern[i] -= means[i % BANDS];
        energy += pattern[i] ** 2;
    }
    return pattern.map(v => v / Math.sqrt(energy));
}

const references = [
    fingerprint(
        'f2eb8836a0ed0917d4e7692f5568e92f914fd83cd90d1a8551b1468541d2e91be107a90e61c7fd16' +
        'e187e1536181cd71e49585e863d691e1c354cf604196c970e595c661e380c1a3f79709b0d30f03a2' +
        'db16e8a1c697e9a1869578369677382043d5be2143bfca32e16dc763f1a5cfa1e08d87316bcce721' +
        'e388bd2cefc07730ffc0b9594300f55147647952c7407853f7103353f7849179f58890f6e58940fa' +
        'd7884216f702449e5e0b949d46239c705623972cd2039e8c822295840e2b760c3f6a5eb40f2a96ac' +
        '0f6a72980f6a87ae0f2ac7ce066c4ac68a2c6ccd26eb744b042c36cf066f63e12e6357c10e2b16e3' +
        '0e39367a0d2867f20f4945331e4944a30e0b2cb70e28642f8e4b6437a26b6e3b0669af1306eb05c3' +
        '12a367cb907238df845b54d3205d6ccd10457f9c188536dc88dc29dc289f2b0c3a9523dc3a97a95c' +
        '2837edcc0817a9cc0892f6ce78d42e8e58d2aa8d38522acf38502eea38530ab038d913f038db1079' +
        '309332da30b2e0da28f282db38b2f23bb8b2b21b30d2d39f10979c9ff0a9425fb0ac585f30aeea4b'),
    fingerprint(
        '9ab348370633cd8d26312de52269cd5e237245fe8b135cf45f170e0ff716e60ba556cf94b754d396' +
        'afc1d7b02ad293712e5859e9f8185fc1f05ea7d2e459c8d0dad1a8e2d783f961d726f9717decf168' +
        'e9e793d0b99cf2c81b97604f20b40a07b437ca25f414862de60c165cececbf25cdace893cd841ce1' +
        '4b0cfcf5c12de1d45122bf5953a2bdd19180add33fab15e1b78a15eaf12f8d5663d911ddf7d891f6' +
        'bf88a0e5fe90b8ea469ab5e8ca31f31ffa10d31f7ad0ed173fc8a9ad05e908f804e984fe24ab70fe' +
        '0429f45f860be75b0ccd7a0302c48fca31d732ca239f13782faa2b53adaa7f41fba30776db500f72' +
        'c26f86e8c26b17d3d94a1743ddebb34251f8135e39d0a07e3b11647ebf35eb461037ae4d9c0fa49e' +
        'a8eea0784ceff0d446eaf5874fca778b5d597917d404fdbc5d0ea9ba394e39b42d6a34b724fe1ca9' +
        'e1f80eaafdfe12b25057bfb055372f82db273323ff2783a879349ab83f6652ac3f4f409e344e401e' +
        '06cec04f02e6cc27f2f602bf52b6021fdea464195cbb6e91c2f06e89cbf24e03cd324b15ee160b99')
];

const hann = Float32Array.from({length: SIZE}, (_, i) => Math.sin(Math.PI * i / SIZE) ** 2);
const coeff = Float64Array.from({length: BANDS}, (_, i) => 2 * Math.cos(2 * Math.PI * (i + 1) * 100 / RATE));

export class BgmMatcher {
    constructor(inputRate, onMatch) {
        this.onMatch = onMatch;
        this.rate = this.remaining = inputRate;
        this.acc = this.used = this.frames = this.blocked = 0;
        this.pcm = new Float32Array(SIZE);
        this.window = new Float32Array(SIZE);
        this.bands = new Float32Array(BANDS);
        this.history = new Float32Array(FRAMES * BANDS);
        this.sum = new Float64Array(BANDS);
        this.energy = 0;
        this.best = null;
    }

    push(left, right) {
        // Area resampling with integer phase, including across worklet blocks.
        for (let i = 0; i < left.length; i++) {
            const x = right ? (left[i] + right[i]) / 2 : left[i];
            const part = Math.min(RATE, this.remaining);
            this.acc += x * part;
            this.remaining -= part;
            if (this.remaining !== 0) continue;
            this.pcm[this.used++] = this.acc / this.rate;
            this.acc = x * (RATE - part);
            this.remaining = this.rate - (RATE - part);
            if (this.used === SIZE) {
                this.analyze();
                this.pcm.copyWithin(0, HOP);
                this.used -= HOP;
            }
        }
    }

    analyze() {
        const w = this.window;
        for (let i = 0; i < SIZE; i++) w[i] = this.pcm[i] * hann[i];
        // Goertzel at 100..3200 Hz. Normalize each spectrum for input gain.
        let mean = 0;
        for (let k = 0; k < BANDS; k++) {
            let a = 0, b = 0;
            const c = coeff[k];
            for (let i = 0; i < SIZE; i++) {
                const next = w[i] + c * a - b;
                b = a;
                a = next;
            }
            this.bands[k] = Math.sqrt(Math.sqrt(Math.max(0, a * a + b * b - c * a * b)));
            mean += this.bands[k] / BANDS;
        }
        let power = 0;
        for (const v of this.bands) power += (v - mean) ** 2;
        const gain = power > 1e-6 ? 1 / Math.sqrt(power) : 0;
        const offset = (this.frames % FRAMES) * BANDS;
        let bias = 0;
        for (let k = 0; k < BANDS; k++) {
            const old = this.history[offset + k];
            const x = Math.fround((this.bands[k] - mean) * gain);
            this.history[offset + k] = x;
            this.energy += x * x - old * old;
            this.sum[k] += x - old;
            bias += this.sum[k] ** 2 / FRAMES;
        }
        this.frames++;
        if (this.frames < FRAMES || this.frames < this.blocked) return;
        // Band-wise time centering rejects steady tones. The references are
        // already centered, so only the denominator needs the running means.
        const variance = this.energy - bias;
        if (variance > 1) {
            for (const ref of references) {
                let dot = 0, j = (this.frames % FRAMES) * BANDS;
                for (let i = 0; i < ref.length; i++) {
                    dot += ref[i] * this.history[j++];
                    if (j === ref.length) j = 0;
                }
                const score = dot / Math.sqrt(variance);
                if (score >= MIN_SCORE && (!this.best || score > this.best.score)) {
                    this.best = {score, start: this.frames - FRAMES, end: this.best?.end ?? this.frames + 8};
                }
            }
        }
        if (this.best && this.frames >= this.best.end) {
            this.onMatch(this.best.start * HOP / RATE, this.best.score);
            this.best = null;
            this.blocked = this.frames + 3 * RATE / HOP;
        }
    }
}
