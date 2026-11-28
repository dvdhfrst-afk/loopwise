import test from 'node:test';
import assert from 'node:assert/strict';
import { TransferFunction } from '../../src/tf.js';
import { StateSpace } from '../../src/ss.js';
import { step, impulse, lsim, stepInfo, defaultFinalTime, niceCeil, exactStepEvaluator } from '../../src/response.js';
import { bisect } from '../../src/metrics.js';
import { close } from '../helpers.js';

const tf = (n, d, ts) => new TransferFunction(n, d, { ts });

// Closed-form step response of wn^2 / (s^2 + 2 zeta wn s + wn^2), zeta < 1.
function secondOrder(zeta, wn) {
  const wd = wn * Math.sqrt(1 - zeta * zeta);
  const phi = Math.acos(zeta);
  return (t) => 1 - (Math.exp(-zeta * wn * t) / Math.sqrt(1 - zeta * zeta)) * Math.sin(wd * t + phi);
}

test('step response samples are exact, even on a coarse grid', () => {
  const y = secondOrder(0.5, 2);
  for (const points of [11, 101, 1001]) {
    const r = step(tf([4], [1, 2, 4]), { tFinal: 10, points });
    assert.equal(r.t.length, points);
    assert.equal(r.t[points - 1], 10);
    for (let k = 0; k < points; k++) close(r.y[k], y(r.t[k]), { atol: 2e-15 * 10 });
  }
});

test('step of a first-order lag and of a pure gain', () => {
  const r = step(tf([3], [2, 1]), { tFinal: 8, points: 81 }); // 1.5 / (s + 0.5)
  for (let k = 0; k < r.t.length; k++) close(r.y[k], 3 * (1 - Math.exp(-r.t[k] / 2)), { atol: 1e-14 });
  const g = step(TransferFunction.gain(2.5), { tFinal: 1, points: 3, amplitude: 2 });
  assert.deepEqual(Array.from(g.y), [5, 5, 5]);
});

test('biproper systems jump at t = 0', () => {
  // (s + 2) / (s + 1) = 1 + 1 / (s + 1): y = 2 - e^-t
  const r = step(tf([1, 2], [1, 1]), { tFinal: 5, points: 51 });
  close(r.y[0], 1, { atol: 1e-15 });
  for (let k = 0; k < r.t.length; k++) close(r.y[k], 2 - Math.exp(-r.t[k]), { atol: 1e-14 });
});

test('discrete step responses run sample by sample', () => {
  const r = step(tf([0.2], [1, -0.8], 0.1), { tFinal: 2 });
  assert.equal(r.t.length, 21);
  assert.ok(r.discrete);
  close(r.dt, 0.1, { atol: 0 });
  for (let k = 0; k < 21; k++) close(r.y[k], 1 - 0.8 ** k, { atol: 1e-15 });
});

test('impulse responses', () => {
  const r = impulse(tf([1], [1, 1]), { tFinal: 5, points: 51 });
  for (let k = 0; k < r.t.length; k++) close(r.y[k], Math.exp(-r.t[k]), { atol: 1e-15 });
  assert.equal(r.directTerm, 0);
  const b = impulse(tf([2, 3], [1, 1]), { tFinal: 1, points: 11 }); // 2 + 1 / (s + 1)
  assert.equal(b.directTerm, 2);
  close(b.y[10], Math.exp(-1), { atol: 1e-15 });
  // 1 / (s^2 + 1): sin t
  const s = impulse(tf([1], [1, 0, 1]), { tFinal: 6, points: 61 });
  for (let k = 0; k < s.t.length; k++) close(s.y[k], Math.sin(s.t[k]), { atol: 1e-13 });
  // Discrete: unit pulse response of 0.5 / (z - 0.5): 0, 0.5, 0.25, ...
  const d = impulse(tf([0.5], [1, -0.5], 1), { tFinal: 4 });
  assert.deepEqual(Array.from(d.y), [0, 0.5, 0.25, 0.125, 0.0625]);
});

test('lsim with a held input', () => {
  const g = tf([1], [1, 1]);
  const u = new Float64Array(101).fill(1);
  const r = lsim(g, u, { dt: 0.05 });
  const s = step(g, { tFinal: 5, points: 101 });
  for (let k = 0; k < 101; k++) close(r.y[k], s.y[k], { atol: 1e-14 });
  // Integrator with a ramp held over each interval: y[k] = dt^2 * k (k - 1) / 2
  const integ = tf([1], [1, 0]);
  const ramp = Float64Array.from({ length: 11 }, (_, k) => k * 0.1);
  const ri = lsim(integ, ramp, { dt: 0.1 });
  for (let k = 0; k < 11; k++) close(ri.y[k], (0.01 * k * (k - 1)) / 2, { atol: 1e-15 });
  // Initial state and errors.
  const free = lsim(new StateSpace([[-1]], [[1]], [[1]], [[0]]), new Float64Array(3), { dt: 1, x0: [1] });
  close(free.y[2], Math.exp(-2), { rtol: 1e-15 });
  assert.throws(() => lsim(g, u, { dt: 0 }), /positive time step/);
  assert.throws(() => lsim(tf([1], [1, -0.5], 0.1), u, { dt: 0.2 }), /must equal its sample time/);
  assert.throws(() => lsim(g, u, { dt: 0.1, x0: [1, 2] }), /1 entries/);
});

test('default final times show the transient', () => {
  assert.equal(defaultFinalTime(tf([1], [1, 1])), 10);
  assert.equal(defaultFinalTime(tf([1], [1, 10])), 1);
  assert.equal(defaultFinalTime(tf([4], [1, 2, 4])), 10);
  assert.equal(defaultFinalTime(tf([1], [1, -1])), 10);
  // Lightly damped: two periods count. zeta = 0.05, wn = 1: 7 / 0.05 = 140.
  assert.equal(defaultFinalTime(tf([1], [1, 0.1, 1])), 200);
  // Heavily damped pair (zeta 0.98) whose period (29 s) dwarfs its decay
  // (7 / 0.98 = 7.1 s): the period does not stretch the window.
  assert.equal(defaultFinalTime(tf([1], [1, 1.96, 1])), 10);
  const d = defaultFinalTime(tf([0.2], [1, -0.8], 0.1));
  // 7 / (ln(1.25) / 0.1) = 3.137 rounded up to whole samples
  close(d, 3.2, { atol: 1e-12 });
  assert.equal(niceCeil(3.1), 5);
  assert.equal(niceCeil(0.011), 0.02);
  assert.equal(niceCeil(1), 1);
  assert.equal(niceCeil(-1), 10);
});

test('step metrics of the standard second-order system are exact', () => {
  const zeta = 0.5;
  const wn = 2;
  const info = stepInfo(tf([4], [1, 2, 4]));
  const m = info.metrics;
  const y = secondOrder(zeta, wn);
  const os = 100 * Math.exp((-Math.PI * zeta) / Math.sqrt(1 - zeta * zeta));
  const tp = Math.PI / (wn * Math.sqrt(1 - zeta * zeta));
  close(m.overshoot, os, { atol: 1e-9 });
  close(m.overshoot, 16.3034, { atol: 1e-4 });
  close(m.peakTime, tp, { atol: 1e-6 });
  close(m.peak, 1 + os / 100, { atol: 1e-12 });
  const t10 = bisect((t) => y(t) - 0.1, 0, 1);
  const t90 = bisect((t) => y(t) - 0.9, 0.5, tp);
  close(m.riseTime, t90 - t10, { atol: 1e-10 });
  // Settling: last time the error equals 2 percent, found from the closed form.
  let last = 0;
  for (let t = 0; t < 10; t += 1e-3) if (Math.abs(y(t) - 1) > 0.02) last = t;
  const ts = bisect((t) => Math.abs(y(t) - 1) - 0.02, last, last + 1e-3);
  close(m.settlingTime, ts, { atol: 1e-9 });
  assert.ok(m.settled && m.stable);
  close(info.final, 1, { atol: 1e-15 });
});

test('first-order rise and settling times', () => {
  const tau = 0.4;
  const m = stepInfo(tf([1], [tau, 1])).metrics;
  close(m.riseTime, tau * Math.log(9), { rtol: 1e-10 });
  close(m.settlingTime, tau * Math.log(50), { rtol: 1e-10 });
  assert.equal(m.overshoot, 0);
});

test('unstable systems have no steady state', () => {
  const info = stepInfo(tf([1], [1, -1]), { tFinal: 2 });
  assert.equal(info.stable, false);
  assert.ok(Number.isNaN(info.final));
  assert.ok(Number.isNaN(info.metrics.settlingTime));
  assert.ok(Number.isNaN(info.metrics.overshoot));
});

test('the exact evaluator agrees with the sampled response', () => {
  const g = tf([1, 3], [1, 2, 5, 1]);
  const ev = exactStepEvaluator(g);
  const s = step(g, { tFinal: 20, points: 41 });
  for (let k = 0; k < s.t.length; k++) close(ev.value(s.t[k]), s.y[k], { atol: 1e-12 });
  // slope by central difference
  const t0 = 2.3;
  const h = 1e-5;
  close(ev.slope(t0), (ev.value(t0 + h) - ev.value(t0 - h)) / (2 * h), { atol: 1e-8 });
  assert.equal(exactStepEvaluator(tf([1], [1, 0.5], 0.1)), null);
});

test('grid limits', () => {
  assert.throws(() => step(tf([1], [1, 1]), { tFinal: -1 }), /positive/);
  assert.throws(() => step(tf([1], [1, 1]), { points: 1 }), /points/);
  assert.throws(() => step(tf([1], [1, 0.5], 1e-6), { tFinal: 10 }), /too many samples/);
});
