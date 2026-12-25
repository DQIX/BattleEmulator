(() => {
    'use strict';
    const timer = window.battleAutoTimer;
    const input = document.getElementById('bgmInput');
    const toggle = document.getElementById('bgmToggle');
    const level = document.getElementById('bgmLevel');
    const status = document.getElementById('bgmStatus');
    const metalEntrances = new Set(['metaru', 'metalBros', 'liquidMetal']);
    const encounterMaxAgeMs = 40_000;
    let session = null;
    let generation = 0;

    function label(element, key, suffix = '') {
        element.dataset.i18n = suffix ? '' : key;
        element.textContent = t(key, key) + suffix;
    }

    function showError(error) {
        label(status, error.name === 'NotAllowedError' ? 'bgmDenied' : 'bgmError');
    }

    function controls(busy = false) {
        input.disabled = toggle.disabled = busy;
        label(toggle, session ? 'bgmStop' : 'bgmStart');
    }

    function release(stream) {
        stream?.getTracks().forEach(track => track.stop());
    }

    // Listing devices does not request permission. Refresh labels once the
    // actual detection stream is open, without opening a second stream.
    async function refreshInputs() {
        if (!navigator.mediaDevices?.enumerateDevices) return;
        const id = generation;
        try {
            const devices = await navigator.mediaDevices.enumerateDevices();
            if (id !== generation) return;
            const selected = input.value;
            input.replaceChildren(input.options[0]);
            for (const device of devices) {
                if (device.kind !== 'audioinput' || !device.deviceId || device.deviceId === 'default') continue;
                input.add(new Option(device.label || `Input ${input.length}`, device.deviceId));
            }
            input.value = selected;
            if (input.selectedIndex < 0) input.selectedIndex = 0;
        } catch (error) {
            console.warn('Audio input list unavailable:', error);
        }
    }

    function stop() {
        generation++;
        const old = session;
        session = null;
        if (old) {
            old.node?.disconnect();
            old.source?.disconnect();
            release(old.stream);
            void old.context.close();
        }
        level.value = 0;
        status.removeAttribute('data-i18n');
        status.textContent = '';
        controls();
    }

    function waiting() {
        if (!session) return;
        session.pending = null;
        label(status, timer.isRunning() ? 'bgmListening' : 'bgmWaiting');
    }

    function applySample(sample, score) {
        const result = timer.applyAudioFrame(sample);
        if (!result) return label(status, 'bgmSkipped');
        const frames = result.frames === null ? '' : ` +${result.frames}F`;
        label(status, frames ? 'bgmCaptured' : 'bgmRaw',
            ` ${result.time.replaceAll(' ', ':')}.${result.fraction}${frames} · ${score.toFixed(2)}`);
    }

    function expired({onset}) {
        return performance.now() - onset >= encounterMaxAgeMs;
    }

    function onEntrance({detail}) {
        // The first confirmed entrance consumes the sample, even for a different enemy.
        const pending = session?.pending;
        if (!pending) return;
        session.pending = null;
        if (!metalEntrances.has(detail) || expired(pending)) return waiting();
        applySample(pending.sample, pending.score);
    }

    async function start() {
        const id = ++generation;
        controls(true);
        try {
            const context = new AudioContext({latencyHint: 'interactive'});
            const current = session = {context};
            const fail = () => {
                if (session !== current) return;
                stop();
                label(status, 'bgmError');
            };
            await context.resume();
            if (id !== generation) return;
            await context.audioWorklet.addModule('bgm-worklet.js');
            if (id !== generation) return;
            const audio = {echoCancellation: false, noiseSuppression: false, autoGainControl: false};
            if (input.value) audio.deviceId = {exact: input.value};
            const stream = await navigator.mediaDevices.getUserMedia({audio, video: false});
            if (id !== generation) return release(stream);
            current.stream = stream;
            void refreshInputs();
            stream.getAudioTracks()[0].addEventListener('ended', fail);
            const node = current.node = new AudioWorkletNode(context, 'battle-bgm', {numberOfOutputs: 0});
            node.onprocessorerror = fail;
            node.port.onmessage = ({data}) => {
                if (session !== current) return;
                if ('peak' in data) {
                    level.value = Math.sqrt(data.peak);
                    if (current.pending && expired(current.pending)) waiting();
                    return;
                }
                if (!timer.isRunning() || context.state !== 'running') return;
                // Convert the start sample (not the message delivery time) to
                // the same monotonic clock as manual and white-screen starts.
                const onset = performance.now() - (context.currentTime - data.onset) * 1000;
                current.pending = null;
                const sample = timer.sampleAudioFrame(onset, data.kind);
                if (!sample) return label(status, 'bgmSkipped');
                if (data.kind === 'encounter') {
                    current.pending = {onset, sample, score: data.score};
                    return label(status, 'bgmPending');
                }
                applySample(sample, data.score);
            };
            current.source = context.createMediaStreamSource(stream);
            current.source.connect(node);
            controls();
            waiting();
        } catch (error) {
            if (id !== generation) return;
            stop();
            showError(error);
        }
    }

    void refreshInputs();
    navigator.mediaDevices?.addEventListener('devicechange', refreshInputs);
    input.addEventListener('change', () => {
        timer.clearAudioBase();
        if (session) {
            stop();
            void start();
        }
    });
    toggle.addEventListener('click', () => session ? stop() : start());
    window.addEventListener('battle-auto-timer-change', waiting);
    window.addEventListener('vision-battle-entrance', onEntrance);
    window.addEventListener('pagehide', stop);
})();
