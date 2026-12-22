// For tests/cardeye.test.js: the real engine, on the processor, pretending to be a graphics card that goes wrong.
// FAKE_CARD: slow (from the start), slows (after getting ready), silent (stops answering), breaks (fails), hiccup (breaks once,
// then works), good
'use strict';
const real = require('onnxruntime-node');
const MODE = process.env.FAKE_CARD, wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
// (Once for all of the reader's threads: a file says it has happened.)
const fs = require('fs'), MARK = process.env.FAKE_MARK;
const once = () => { try { fs.writeFileSync(MARK, '', { flag: 'wx' }); return false; } catch (e) { return true; } };
exports.Tensor = real.Tensor;
exports.InferenceSession = {
  create: async (file, o) => {
    const card = o.executionProviders[0] === 'dml', s = await real.InferenceSession.create(file, { ...o, executionProviders: ['cpu'] });
    let runs = 0, first = null;
    return {
      inputNames: s.inputNames, outputNames: s.outputNames, inputMetadata: s.inputMetadata, release: () => s.release(),
      run: async (x) => {
        runs++;
        if (card && MODE === 'slow') await wait(1200);
        if (card && MODE === 'slows' && runs > 3) await wait(2600);
        if (card && MODE === 'silent' && runs > 3) await new Promise(() => {});
        if (card && MODE === 'breaks' && runs > 3) throw new Error('device removed');
        if (card && MODE === 'hiccup' && runs > 3 && !once()) throw new Error('device busy');
        // (Timed while getting ready: a card is quick, whatever this PC's processor is.)
        if (card && runs === 2 && MODE !== 'slow') return first;
        const r = await s.run(x);
        first = first || r;
        return r;
      }
    };
  }
};
