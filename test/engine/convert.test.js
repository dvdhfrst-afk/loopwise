import test from 'node:test';
import assert from 'node:assert/strict';
import { TransferFunction } from '../../src/tf.js';
import { StateSpace } from '../../src/ss.js';
import { tf2ss, ss2tf, toZpk, describe, toTF, toSS } from '../../src/convert.js';
import { close, closeArray, closeRoots, rng } from '../helpers.js';

const tf = (n, d, ts) => new TransferFunction(n, d, { ts });

test('controllable and observable forms reproduce the transfer function', () => {
  const g = tf([2, 3, 1], [1, 4, 6, 4]);
  for (const form of ['controllable', 'observable']) {
    const s = tf2ss(g, { form });
    assert.equal(s.nStates, 3);
    const back = ss2tf(s);
    closeArray(back.den, g.den, { atol: 1e-12 }, form);
    closeArray(back.num, g.num, { atol: 1e-12 }, form);
    for (const w of [0.1, 1, 10]) {
      const a = g.freqAt(w);
      const b = s.freqAt(w);
      close(b.re, a.re, { atol: 1e-12, rtol: 1e-10 });
      close(b.im, a.im, { atol: 1e-12, rtol: 1e-10 });
    }
  }
  assert.throws(() => tf2ss(g, { form: 'modal' }), /unknown realization/);
});

test('biproper transfer functions get a feedthrough term', () => {
  const g = tf([2, 1], [1, 3]); // 2 - 5 / (s + 3)
  const s = tf2ss(g);
  assert.deepEqual(s.D, [[2]]);
  closeArray(ss2tf(s).num, [2, 1], { atol: 1e-14 });
  assert.throws(() => tf2ss(tf([1, 0, 0], [1, 1])), /improper/);
  const k = tf2ss(TransferFunction.gain(4));
  assert.equal(k.nStates, 0);
  assert.equal(ss2tf(k).num[0], 4);
});

test('state space from physics: mass, spring and damper', () => {
  // m x'' + c x' + k x = F with m = 2, c = 0.8, k = 8; output x.
  const s = new StateSpace([[0, 1], [-4, -0.4]], [[0], [0.5]], [[1, 0]], [[0]]);
  const g = ss2tf(s);
  closeArray(g.den, [1, 0.4, 4], { atol: 1e-14 });
  closeArray(g.num, [0.5], { atol: 1e-14 });
  close(s.dcGain(), 0.125, { rtol: 1e-14 });
  closeRoots(s.poles(), [[-0.2, Math.sqrt(4 - 0.04)], [-0.2, -Math.sqrt(4 - 0.04)]], 1e-12);
});

test('round trips for random stable systems up to 8 states', () => {
  const rand = rng(17);
  for (let trial = 0; trial < 20; trial++) {
    const n = 1 + Math.floor(rand() * 8);
    const poles = [];
    while (poles.length < n) {
      if (n - poles.length >= 2 && rand() < 0.5) {
        const re = -(0.2 + rand() * 4);
        const im = 0.2 + rand() * 6;
        poles.push([re, im], [re, -im]);
      } else poles.push(-(0.2 + rand() * 4));
    }
    const nz = Math.floor(rand() * n);
    const zeros = Array.from({ length: nz }, () => -(0.1 + rand() * 5));
    const g = TransferFunction.fromZpk(zeros, poles, 1 + rand());
    const back = ss2tf(tf2ss(g));
    closeRoots(back.poles(), poles, 1e-7, `trial ${trial}`);
    for (const w of [0.05, 0.7, 3, 40]) {
      const a = g.freqAt(w);
      const b = back.freqAt(w);
      const scale = Math.max(1e-12, a.abs());
      assert.ok(Math.hypot(a.re - b.re, a.im - b.im) <= 1e-8 * scale, `trial ${trial} w ${w}`);
    }
  }
});

test('ss evaluation agrees with the transfer function for a general (non-canonical) realization', () => {
  const A = [[-1, 2, 0], [-2, -1, 1], [0.5, 0, -3]];
  const B = [[1], [0], [2]];
  const C = [[0.3, -1, 0.5]];
  const D = [[0.1]];
  const s = new StateSpace(A, B, C, D);
  const g = ss2tf(s);
  for (const w of [0, 0.4, 2, 9]) {
    const a = s.freqAt(w);
    const b = g.freqAt(w);
    close(a.re, b.re, { atol: 1e-12 });
    close(a.im, b.im, { atol: 1e-12 });
  }
  close(s.dcGain(), g.dcGain(), { rtol: 1e-12 });
});

test('discrete state space', () => {
  const s = new StateSpace([[0.5]], [[1]], [[2]], [[0]], { ts: 0.1 });
  close(s.dcGain(), 4, { rtol: 1e-15 });
  assert.ok(s.isStable());
  const g = ss2tf(s);
  assert.equal(g.ts, 0.1);
  closeArray(g.den, [1, -0.5], { atol: 0 });
});

test('shape validation', () => {
  assert.throws(() => new StateSpace([[1, 2]], [[1]], [[1]], [[0]]), /square/);
  assert.throws(() => new StateSpace([[1]], [[1], [2]], [[1]], [[0]]), /B must have 1 rows/);
  assert.throws(() => new StateSpace([[1]], [[1]], [[1, 2]], [[0]]), /C must have 1 columns/);
  assert.throws(() => new StateSpace([[1]], [[1]], [[1]], [[0, 1]]), /B must have 2 columns/);
  assert.throws(() => new StateSpace([[NaN]], [[1]], [[1]], [[0]]), TypeError);
  const g = StateSpace.gain(3);
  assert.equal(g.nStates, 0);
  assert.equal(g.dcGain(), 3);
  assert.equal(g.evaluate(5).re, 3);
});

test('zpk and describe', () => {
  const g = TransferFunction.fromZpk([-3], [[-1, 1], [-1, -1]], 2);
  const z = toZpk(g);
  closeRoots(z.zeros, [-3], 1e-14);
  close(z.gain, 2, { rtol: 1e-15 });
  const d = describe(g, 'zpk');
  assert.equal(d.type, 'zpk');
  assert.deepEqual(d.poles.map((p) => p.map((v) => Math.round(v * 1e12) / 1e12)), [[-1, 1], [-1, -1]]);
  assert.equal(describe(g, 'ss').type, 'ss');
  assert.equal(describe(tf2ss(g), 'tf').type, 'tf');
  assert.throws(() => describe(g, 'frd'), /unknown form/);
  assert.equal(toTF(g), g);
  assert.ok(toSS(g) instanceof StateSpace);
  assert.throws(() => toTF({}), TypeError);
});
