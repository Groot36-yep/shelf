'use strict';
/*
 * One of the fast title-card reader's networks, in a thread of its own. The engine holds its thread until the graphics card
 * has answered, so with a thread each, finding writing in one lot of frames and reading another's overlap, and neither keeps
 * the next video's pictures waiting. (Threads of the reader's own process, which ends as a whole: see cardeye.js.)
 */
const { parentPort, workerData: d } = require('worker_threads');
const ort = require(d.ort);
const T = require('./cardeye-text.js');

(async () => {
  const runs = [], sessions = [];
  let took = 0;
  for (const dims of d.shapes) {
    // One session for each shape of input, told so from the start, and never another shape in it: a graphics card takes a
    // third of a second to get ready for a new one, twenty times what the reading itself takes.
    // (On a graphics card the engine's own processor threads have nothing to do but wait, and take cores from the video tool.)
    const threads = d.ep === 'dml' ? { intraOpNumThreads: 1, interOpNumThreads: 1 } : {};
    const make = (freeDimensionOverrides) => ort.InferenceSession.create(d.file, { ...threads, executionProviders: [d.ep], graphOptimizationLevel: 'all', enableMemPattern: false, executionMode: 'sequential', logSeverityLevel: 4, freeDimensionOverrides });
    let s = await make();
    const named = {};
    s.inputMetadata[0].shape.forEach((n, i) => { if (typeof n === 'string' && n) named[n] = dims[i]; });
    if (Object.keys(named).length) { await s.release(); s = await make(named); }
    const run = async (x) => (await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', x, dims) }))[s.outputNames[0]];
    // Tried once with an empty picture: gets it ready, and a graphics driver that can't run it says so here, not in the
    // middle of a video.
    const empty = new Float32Array(dims.reduce((a, b) => a * b));
    await run(empty);
    // (And once more, timed: a card that's slower than the processor is no use.)
    const t = Date.now();
    await run(empty);
    took = Math.max(took, Date.now() - t);
    runs.push(run); sessions.push(s);
  }
  parentPort.on('message', async (m) => {
    if (m.close) { for (const s of sessions) await s.release().catch(() => {}); return parentPort.close(); }
    const t = Date.now();
    try {
      if (m.frames) {
        // Finding: frames in, the boxes of each out.
        const [n, , H, W] = d.shapes[0], N = W * H, x = new Float32Array(n * 3 * N);
        m.frames.forEach((px, i) => T.toPlanes(px, x, i * 3 * N, W, H));
        const map = (await runs[0](x)).data;
        parentPort.postMessage({ id: m.id, ms: Date.now() - t, boxes: m.frames.map((_, i) => T.boxes(map.subarray(i * N, (i + 1) * N), W, H)) });
      } else {
        const r = await runs[m.shape](m.x), data = new Float32Array(r.data);
        parentPort.postMessage({ id: m.id, ms: Date.now() - t, data, dims: r.dims }, [data.buffer]);
      }
    } catch (e) { parentPort.postMessage({ id: m.id, error: String(e && e.message || e) }); }
    return undefined;
  });
  parentPort.postMessage({ ready: true, took });
})().catch((e) => parentPort.postMessage({ dead: String(e && e.message || e) }));
