/*
  worker.js
  - Emscripten SINGLE_FILE 前提
  - module.js は Document 側で fetch し、文字列として渡す
  - worker からのネットワークリクエストは発生しない
*/

let moduleReady = null;
let moduleKey = "";
let captureSeed = null;

/**
 * Emscripten module をコード文字列から初期化する
 */
function loadModuleFromSource(jsText, key) {
  if (moduleReady && key === moduleKey) {
    return moduleReady;
  }

  moduleKey = key;
  moduleReady = new Promise((resolve, reject) => {
    self.Module = {
      print(line) {
        if (captureSeed) captureSeed(line);
        else console.log(line);
      },
      onRuntimeInitialized() {
        resolve(self.Module);
      }
    };

    try {
      // SINGLE_FILE 出力をそのまま評価
      // worker 内限定用途なので問題なし
      (0, eval)(jsText);
    } catch (err) {
      console.error("worker module eval failed:", err);
      reject(err);
    }
  });

  return moduleReady;
}

self.onmessage = async (event) => {
  const {
    id,
    type,
    moduleKey: key,
    moduleSource,
    input,
    resultIndex,
    startSeed,
    endSeed,
    seedWindows,
    collectMatches,
    seed,
    numThreads,
    dropbug
  } = event.data;

  try {
    // load / prepare のどちらでも Module を初期化
    if (type === "load") {
      await loadModuleFromSource(moduleSource, key);
      self.postMessage({ id, type: "loaded" });
      return;
    }

    const Module = await loadModuleFromSource(moduleSource, key);

    if (type === "prepare") {
      const count = Module.ccall(
          "wasm_prepare_input",
          "number",
          ["string"],
          [input || ""]
      );

      let error = "";
      if (!count) {
        error = Module.ccall("wasm_get_last_error", "string", [], []);
      }

      self.postMessage({
        id,
        type: "prepared",
        count,
        error
      });
      return;
    }

    if (type === "bruteforce") {
      const startTime = performance.now();

      // Each WASM call resets both counters. An empty window list means
      // this worker's partition contains no candidates, not a full scan.
      let seedResult = 0n;
      let turns = 0n;
      let found = 0;
      // The three paired builds print each hit, but return only singleton
      // hits via the ABI. Keep a compact bitmap for counting their union.
      const origin = Number(startSeed);
      const bits = collectMatches ? new Uint8Array(Math.ceil((Number(endSeed) - origin) / 8)) : null;
      let captured = 0;
      if (bits) captureSeed = line => {
        const i = Number(line) - origin;
        if (!Number.isInteger(i) || i < 0 || i >= bits.length * 8) return;
        const mask = 1 << (i & 7);
        if (!(bits[i >> 3] & mask)) captured++;
        bits[i >> 3] |= mask;
      };
      try {
        for (const [start, end] of seedWindows ?? [[BigInt(startSeed), BigInt(endSeed)]]) {
          const hit = Module._wasm_bruteforce_range(resultIndex || 0, start, end);
          turns += BigInt(Module._wasm_get_turn_processed());
          found += Module._wasm_get_found_seeds();
          if (hit) {
            seedResult = hit;
            captureSeed?.(hit);
          }
        }
      } finally {
        captureSeed = null;
      }

      const elapsedMs = Math.max(
          1,
          Math.round(performance.now() - startTime)
      );

      self.postMessage({
        id,
        type: "bruteforce-done",
        seed: found === 1 && seedResult ? seedResult.toString() : "",
        found,
        bits: captured === found ? bits : null,
        turns: turns.toString(),
        elapsedMs
      }, bits && captured === found ? [bits.buffer] : []);
      return;
    }

    if (type === "search") {
      const startTime = performance.now();
      const ptr = Module._wasm_search_dump(
          resultIndex || 0,
          BigInt(seed),
          numThreads || 1,
          dropbug ? 1 : 0
      );

      const output = Module.UTF8ToString(ptr);
      const turns = Module._wasm_get_turn_processed();

      const elapsedMs = Math.max(
          1,
          Math.round(performance.now() - startTime)
      );

      self.postMessage({
        id,
        type: "search-done",
        output,
        turns: turns.toString(),
        elapsedMs
      });
      return;
    }

  } catch (err) {
    console.error("worker task failed:", err);
    self.postMessage({
      id,
      type: "error",
      message: String(err)
    });
  }
};
