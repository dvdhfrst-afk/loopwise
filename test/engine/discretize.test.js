import test from 'node:test';
import assert from 'node:assert/strict';
import { TransferFunction } from '../../src/tf.js';
import { c2d, tustinConstant, zohMatrices, mapPole } from '../../src/discretize.js';
import { tf2ss, ss2tf } from '../../src/convert.js';
import { step } from '../../src/response.js';
import { Complex } from '../../src/complex.js';
import { close, closeArray, closeRoots } from '../helpers.js';

const tf = (n, d, ts) => new TransferFunction(n, d, { ts });

test('ZOH of a first-order lag has the textbook form', () => {
  // 1/(s+1) with T: (1 - e^-T) / (z - e^-T)
  for (const T of [0.01, 0.1, 1]) {
    const g = c2d(tf([1], [1, 1]), T);
    const a = Math.exp(-T);
    closeArray(g.den, [1, -a], { rtol: 1e-13 });
    closeArray(g.num, [1 - a], { rtol: 1e-12 });
    assert.equal(g.ts, T);
  }
});

test('ZOH of a double integrator', () => {
  // 1/s^2: T^2 (z + 1) / (2 (z - 1)^2)
  const T = 0.2;
  const g = c2d(tf([1], [1, 0, 0]), T);
  closeArray(g.den, [1, -2, 1], { atol: 1e-14 });
  closeArray(g.num, [T * T / 2, T * T / 2], { rtol: 1e-12 });
});

test('ZOH maps poles exactly, z = e^(pT)', () => {
  const g = TransferFunction.fromZpk([-4], [-1, [-0.5, 3], [-0.5, -3]], 2);
  const T = 0.15;
  const d = c2d(g, T);
  const want = g.poles().map((p) => mapPole(p, T));
  closeRoots(d.poles(), want, 1e-11);
  close(d.dcGain(), g.dcGain(), { rtol: 1e-11 });
});

test('ZOH step response equals the continuous step response at the samples', () => {
  const g = tf([5, 10], [1, 2, 9, 4]);
  const T = 0.05;
  const d = c2d(g, T);
  const yd = step(d, { tFinal: 4 }).y;
  const yc = step(g, { tFinal: 4, points: 81 }).y;
  assert.equal(yd.length, 81);
  for (let k = 0; k < yd.length; k++) close(yd[k], yc[k], { atol: 1e-11 });
});

test('Tustin of a first-order lag', () => {
  // 1/(s+1), c = 2/T: (z + 1) / ((c + 1) z + (1 - c))
  const T = 0.1;
  const c = 2 / T;
  const g = c2d(tf([1], [1, 1]), T, { method: 'tustin' });
  closeArray(g.den, [1, (1 - c) / (c + 1)], { rtol: 1e-14 });
  closeArray(g.num, [1 / (c + 1), 1 / (c + 1)], { rtol: 1e-14 });
});

test('Tustin with prewarping matches the continuous response exactly at the prewarp frequency', () => {
  const g = tf([100], [1, 2, 100]); // resonance at 10 rad/s
  const T = 0.05;
  const w0 = 10;
  const d = c2d(g, T, { method: 'tustin', prewarp: w0 });
  const a = g.freqAt(w0);
  const b = d.freqAt(w0);
  close(b.re, a.re, { atol: 1e-10 });
  close(b.im, a.im, { atol: 1e-10 });
  // Without prewarping the response at w0 is off (frequency warping).
  const plain = c2d(g, T, { method: 'tustin' }).freqAt(w0);
  assert.ok(Math.hypot(plain.re - a.re, plain.im - a.im) > 0.1);
  close(tustinConstant(T, w0), w0 / Math.tan((w0 * T) / 2), { rtol: 1e-15 });
  assert.throws(() => tustinConstant(T, Math.PI / T), /Nyquist/);
});

test('Tustin is the same for transfer functions and state space', () => {
  const g = tf([1, 3, 2], [1, 4, 9, 10]);
  const T = 0.02;
  for (const prewarp of [undefined, 30]) {
    const a = c2d(g, T, { method: 'tustin', prewarp });
    const b = ss2tf(c2d(tf2ss(g), T, { method: 'tustin', prewarp }));
    closeArray(b.den, a.den, { atol: 1e-11 });
    closeArray(b.num, a.num, { atol: 1e-11 });
  }
});

test('Tustin maps the stable half plane inside the unit circle', () => {
  const g = tf([1], [1, 0.1, 400]);
  const d = c2d(g, 0.01, { method: 'tustin' });
  for (const p of d.poles()) assert.ok(p.abs() < 1);
  // s = c (z - 1) / (z + 1) mapped back recovers the continuous poles
  const c = 2 / 0.01;
  const back = d.poles().map((z) => z.sub(1).div(z.add(1)).scale(c));
  closeRoots(back, g.poles(), 1e-10);
});

test('Euler methods', () => {
  const T = 0.1;
  const f = c2d(tf([1], [1, 2]), T, { method: 'forward' });
  closeArray(f.den, [1, -1 + 2 * T], { atol: 1e-15 });
  closeArray(f.num, [T], { atol: 1e-15 });
  const b = c2d(tf([1], [1, 2]), T, { method: 'backward' });
  // 1 / ((z-1)/(Tz) + 2) = T z / ((1 + 2T) z - 1)
  closeArray(b.num, [T / (1 + 2 * T), 0], { atol: 1e-15 });
  closeArray(b.den, [1, -1 / (1 + 2 * T)], { atol: 1e-15 });
  const ss = c2d(tf2ss(tf([1], [1, 2])), T, { method: 'backward' });
  closeArray(ss2tf(ss).den, b.den, { atol: 1e-14 });
});

test('the ZOH matrices integrate the input exactly', () => {
  // A = -a, B = 1: Bd = (1 - e^(-a T)) / a
  const { Ad, Bd } = zohMatrices([[-3]], [[1]], 0.4);
  close(Ad[0][0], Math.exp(-1.2), { rtol: 1e-15 });
  close(Bd[0][0], (1 - Math.exp(-1.2)) / 3, { rtol: 1e-14 });
  // Singular A (integrator): Bd = T
  const z = zohMatrices([[0]], [[1]], 0.4);
  close(z.Bd[0][0], 0.4, { rtol: 1e-15 });
});

test('argument checks', () => {
  const g = tf([1], [1, 1]);
  assert.throws(() => c2d(g, 0), /positive/);
  assert.throws(() => c2d(g, 0.1, { method: 'magic' }), /unknown discretization/);
  assert.throws(() => c2d(c2d(g, 0.1), 0.1), /already discrete/);
  assert.throws(() => c2d(g, 0.1, { method: 'zoh', prewarp: 3 }), /tustin method only/);
  assert.throws(() => c2d(tf2ss(tf([1], [1, -200])), 0.01, { method: 'tustin' }), /pole at s = 200/);
  const p = mapPole(new Complex(-1, 2), 0.5);
  close(Math.hypot(p.re, p.im), Math.exp(-0.5), { rtol: 1e-15 });
});
