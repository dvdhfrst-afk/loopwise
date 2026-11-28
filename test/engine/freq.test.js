import test from 'node:test';
import assert from 'node:assert/strict';
import { TransferFunction } from '../../src/tf.js';
import {
  logspace, bode, nyquist, frequencyRange, frequencyGrid, peakGain, phaseExtremum, unwrapDeg, encirclements, phaseAt, freqResponse,
} from '../../src/freq.js';
import { feedback } from '../../src/connect.js';
import { tf2ss } from '../../src/convert.js';
import { close } from '../helpers.js';

const tf = (n, d, ts) => new TransferFunction(n, d, { ts });

test('logspace', () => {
  const w = logspace(-1, 2, 4);
  assert.deepEqual(Array.from(w).map((v) => Math.round(v * 1e12) / 1e12), [0.1, 1, 10, 100]);
  assert.equal(logspace(0, 1, 1).length, 1);
});

test('first-order lag at its corner frequency', () => {
  const b = bode(tf([1], [1, 1]), { w: [1] });
  close(b.magDb[0], -10 * Math.log10(2), { atol: 1e-14 });
  close(b.phase[0], -45, { atol: 1e-13 });
  close(b.mag[0], Math.SQRT1_2, { atol: 1e-15 });
});

test('phase is unwrapped and grid independent', () => {
  // Triple integrator: -270 degrees at every frequency, never +90.
  const b = bode(tf([1], [1, 0, 0, 0]), { w: [0.01, 1, 100] });
  for (const p of b.phase) close(p, -270, { atol: 1e-12 });
  // Lightly damped pair: phase falls from 0 to -180 without jumps, even on a sparse grid.
  const r = bode(tf([2500], [1, 2, 2500]), { points: 30 });
  for (let i = 1; i < r.phase.length; i++) assert.ok(r.phase[i] <= r.phase[i - 1] + 1e-12);
  assert.ok(r.phase[0] > -1 && r.phase[r.phase.length - 1] < -179);
  close(phaseAt(tf([2500], [1, 2, 2500]), 50), -90, { atol: 1e-12 });
  // Unstable pole: 1 / (s - 1) goes from -180 to -90.
  close(phaseAt(tf([1], [1, -1]), 1e-6), -180, { atol: 1e-4 });
  close(phaseAt(tf([1], [1, -1]), 1e6), -90, { atol: 1e-4 });
  // Negative gain and a right-half-plane zero.
  close(phaseAt(tf([-1], [1, 1]), 1), -225, { atol: 1e-12 });
  close(phaseAt(tf([-1, 1], [1, 1]), 1), -90, { atol: 1e-12 });
});

test('discrete phase and magnitude on the unit circle', () => {
  const ts = 0.1;
  const g = tf([ts], [1, -1], ts); // ts / (z - 1)
  for (const w of [0.5, 5, 20]) {
    const th = w * ts;
    close(phaseAt(g, w), -(90 + (th / 2) * (180 / Math.PI)), { atol: 1e-10 });
    close(bode(g, { w: [w] }).mag[0], ts / (2 * Math.sin(th / 2)), { rtol: 1e-13 });
  }
  const range = frequencyRange(g);
  close(range.wMax, Math.PI / ts, { rtol: 1e-15 });
  const grid = frequencyGrid(g);
  assert.ok(grid[grid.length - 1] <= Math.PI / ts * (1 + 1e-15));
});

test('state space and transfer function give the same Bode data', () => {
  const g = tf([1, 4], [1, 3, 7, 2]);
  const w = [0.1, 1, 3, 30];
  const a = bode(g, { w });
  const b = bode(tf2ss(g), { w });
  for (let i = 0; i < w.length; i++) {
    close(b.magDb[i], a.magDb[i], { atol: 1e-10 });
    close(b.phase[i], a.phase[i], { atol: 1e-9 });
  }
});

test('the default grid covers one decade beyond the poles and zeros', () => {
  const r = frequencyRange(tf([1, 2], [1, 30, 200])); // zero 2, poles 10 and 20
  close(r.wMin, 0.1, { rtol: 1e-15 });
  close(r.wMax, 1000, { rtol: 1e-15 });
  const none = frequencyRange(TransferFunction.gain(3));
  assert.deepEqual(none, { wMin: 0.01, wMax: 100 });
  // Extra points pack around a lightly damped resonance.
  const g = tf([1], [1, 0.02, 1]);
  const grid = frequencyGrid(g, { points: 50 });
  assert.ok(grid.length > 50);
  const near = Array.from(grid).filter((w) => Math.abs(w - 1) < 0.05).length;
  assert.ok(near >= 20, `only ${near} points near the peak`);
  assert.throws(() => frequencyGrid(g, { wMin: 10, wMax: 1 }), /wMin < wMax/);
});

test('resonance peak of a lightly damped pair', () => {
  const zeta = 0.02;
  const wn = 50;
  const g = tf([wn * wn], [1, 2 * zeta * wn, wn * wn]);
  const p = peakGain(g);
  const mr = 1 / (2 * zeta * Math.sqrt(1 - zeta * zeta));
  close(p.gain, mr, { rtol: 1e-10 });
  close(p.gain, 25.005, { atol: 1e-3 });
  close(p.w, wn * Math.sqrt(1 - 2 * zeta * zeta), { rtol: 1e-6 });
  close(p.w, 49.98, { atol: 1e-2 });
  assert.equal(p.atEdge, false);
  // A lag peaks at the low end of its grid (0.1 rad/s here), which stands for DC.
  const flat = peakGain(tf([1], [1, 1]));
  assert.ok(flat.atEdge);
  close(flat.w, 0.1, { rtol: 1e-12 });
  close(flat.gain, 1 / Math.sqrt(1.01), { rtol: 1e-12 });
});

test('maximum phase lead of a lead compensator', () => {
  // (s + 1) / (s + 10): asin(9 / 11) at sqrt(10)
  const r = phaseExtremum(tf([10, 10], [1, 10]));
  close(r.phase, (Math.asin(9 / 11) * 180) / Math.PI, { atol: 1e-9 });
  close(r.phase, 54.903, { atol: 1e-3 });
  close(r.w, Math.sqrt(10), { rtol: 1e-6 });
  // (s + 1) / (s + 0.1) is a lag: the same angle, negative, at sqrt(0.1)
  const lag = phaseExtremum(tf([1, 1], [1, 0.1]), 'min');
  close(lag.phase, -(Math.asin(9 / 11) * 180) / Math.PI, { atol: 1e-9 });
  close(lag.w, Math.sqrt(0.1), { rtol: 1e-6 });
});

test('unwrapping measured phase', () => {
  const raw = [170, -175, -160, 170, 10];
  assert.deepEqual(Array.from(unwrapDeg(raw)), [170, 185, 200, 170, 10]);
  assert.deepEqual(Array.from(unwrapDeg([-170, 175])), [-170, -185]);
  assert.equal(unwrapDeg([]).length, 0);
});

test('Nyquist data is the complex response', () => {
  const g = tf([1], [1, 1]);
  const n = nyquist(g, { w: [0, 1] });
  close(n.re[0], 1, { atol: 1e-15 });
  close(n.im[1], -0.5, { atol: 1e-15 });
  const f = freqResponse(g, [2]);
  close(f.re[0], 0.2, { atol: 1e-15 });
});

function closedLoopUnstable(L, sign = -1) {
  return feedback(L, 1, sign).stability().unstablePoles;
}

test('encirclements agree with the closed-loop poles', () => {
  const cases = [
    tf([2], [1, -1]), // N = -1, P = 1, Z = 0
    tf([2], [1, 3, 2, 0]), // stable, K = 2 < 6
    tf([10], [1, 3, 2, 0]), // unstable, Z = 2
    tf([1], [1, 1, 1]),
    tf([5, 5], [1, -2, 2]), // unstable open loop, stabilized
    tf([1], [1, 0, 0]).scale(0.5), // double integrator (marginal)
    tf([0.5], [1, -1], 0.1), // discrete integrator, stable
    tf([2.5], [1, -1], 0.1), // discrete, closed loop at -1.5
    tf([0.3, 0.1], [1, -1.6, 0.7], 0.05),
  ];
  for (const L of cases) {
    const r = encirclements(L);
    const z = closedLoopUnstable(L);
    if (!r.onBoundary) assert.equal(r.closedLoopUnstable, z, L.toString());
    assert.equal(r.closedLoopUnstable, r.encirclements + r.openLoopUnstable);
  }
  const u = encirclements(tf([2], [1, -1]));
  assert.equal(u.encirclements, -1);
  assert.equal(u.openLoopUnstable, 1);
  assert.equal(u.closedLoopUnstable, 0);
  assert.equal(encirclements(tf([10], [1, 3, 2, 0])).encirclements, 2);
});

test('positive feedback encirclements', () => {
  const L = tf([0.5], [1, 1]);
  assert.equal(encirclements(L, { sign: 1 }).closedLoopUnstable, closedLoopUnstable(L, 1));
  const L2 = tf([2], [1, 1]);
  assert.equal(encirclements(L2, { sign: 1 }).closedLoopUnstable, 1);
});
