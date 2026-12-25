import {BgmMatcher} from './bgm-matcher.js';

class BgmInput extends AudioWorkletProcessor {
    constructor() {
        super();
        this.peak = this.samples = 0;
        this.matcher = new BgmMatcher(sampleRate, (seconds, score, kind) => {
            this.port.postMessage({onset: this.origin / sampleRate + seconds, score, kind});
        });
    }

    process(inputs) {
        const [left, right] = inputs[0];
        if (!left) return true;
        this.origin ??= currentFrame;
        this.matcher.push(left, right);
        for (let i = 0; i < left.length; i++) {
            this.peak = Math.max(this.peak, Math.abs(left[i]), right ? Math.abs(right[i]) : 0);
        }
        this.samples += left.length;
        if (this.samples >= sampleRate / 10) {
            this.port.postMessage({peak: this.peak});
            this.samples = this.peak = 0;
        }
        return true;
    }
}

registerProcessor('battle-bgm', BgmInput);
