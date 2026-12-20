(() => {
    'use strict';
    const timer = window.battleAutoTimer;
    const input = document.getElementById('bgmInput');
    const allow = document.getElementById('bgmAllow');
    const toggle = document.getElementById('bgmToggle');
    const level = document.getElementById('bgmLevel');
    const status = document.getElementById('bgmStatus');
    let session = null;
    let permitted = false;
    let generation = 0;

    function label(element, key, suffix = '') {
        element.dataset.i18n = suffix ? '' : key;
        element.textContent = t(key, key) + suffix;
    }

    function showError(error) {
        label(status, error.name === 'NotAllowedError' ? 'bgmDenied' : 'bgmError');
    }

    function controls(busy = false) {
        allow.disabled = input.disabled = busy || !!session;
        toggle.disabled = !permitted || busy;
        label(toggle, session ? 'bgmStop' : 'bgmStart');
    }

    function release(stream) {
        stream?.getTracks().forEach(track => track.stop());
    }

    // Do not prompt on page load. Browser device labels are normally redacted
    // until permission is granted. Do not keep the permission probe open.
    allow.addEventListener('click', async () => {
        const id = ++generation;
        controls(true);
        let probe;
        try {
            probe = await navigator.mediaDevices.getUserMedia({audio: true, video: false});
            if (id !== generation) return;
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
            permitted = true;
            label(status, 'bgmReady');
        } catch (error) {
            if (id !== generation) return;
            permitted = false;
            showError(error);
        } finally {
            release(probe);
            if (id === generation) controls();
        }
    });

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
        if (session) label(status, timer.isRunning() ? 'bgmListening' : 'bgmWaiting');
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
            stream.getAudioTracks()[0].addEventListener('ended', fail);
            const node = current.node = new AudioWorkletNode(context, 'battle-bgm', {numberOfOutputs: 0});
            node.onprocessorerror = fail;
            node.port.onmessage = ({data}) => {
                if (session !== current) return;
                if ('peak' in data) {
                    level.value = Math.sqrt(data.peak);
                    return;
                }
                if (!timer.isRunning() || context.state !== 'running') return;
                // Convert the start sample (not the message delivery time) to
                // the same monotonic clock as manual and white-screen starts.
                const capture = performance.now() - (context.currentTime - data.onset) * 1000;
                const result = timer.useFrameFromCapture(capture);
                if (!result) return label(status, 'bgmSkipped');
                const frames = result.frames === null ? '' : ` +${result.frames}F`;
                label(status, frames ? 'bgmCaptured' : 'bgmRaw',
                    ` ${result.time.replaceAll(' ', ':')}.${result.fraction}${frames} · ${data.score.toFixed(2)}`);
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

    input.addEventListener('change', () => timer.clearAudioBase());
    toggle.addEventListener('click', () => session ? stop() : start());
    window.addEventListener('battle-auto-timer-change', waiting);
    window.addEventListener('pagehide', stop);
})();
