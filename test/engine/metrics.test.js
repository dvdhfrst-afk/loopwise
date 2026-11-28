import test from 'node:test';
import assert from 'node:assert/strict';
import { TransferFunction } from '../../src/tf.js';
import { stepMetrics, bisect, parabolicPeak, errorConstants } from '../../src/metrics.js';
import { stepInfo } from '../../src/response.js';
import { close } from '../helpers.js';

const tf = (n, d, ts) => new TransferFunction(n, d, { ts });

test('metrics from samples with linear interpolation', () => {
  const t = [0, 1, 2, 3, 4, 5];
  const y = [0, 0.5, 1.2, 0.9, 1.01, 1];
  const m = stepMetrics(t, y, { final: 1 });
  close(m.riseStart, 0.2, { atol: 1e-15 });
  close(m.riseEnd, 1 + 0.4 / 0.7, { atol: 1e-15 });
  // parabola through (1, 0.5), (2, 1.2), (3, 0.9)
  const p = parabolicPeak(1, 2, 3, 0.5, 1.2, 0.9);
  close(m.peakTime, p.t, { atol: 1e-15 });
  close(m.overshoot, (p.y - 1) * 100, { atol: 1e-12 });
  // last sample outside 2 percent is k = 3 (0.9), crossing to 0.98 between 3 and 4
  close(m.settlingTime, 3 + 0.08 / 0.11, { atol: 1e-14 });
  assert.ok(m.settled);
});

test('discrete metrics use samples only', () => {
  const t = [0, 1, 2, 3, 4];
  const y = [0, 0.5, 1.1, 0.99, 1];
  const m = stepMetrics(t, y, { final: 1, interpolate: false });
  assert.equal(m.riseStart, 1);
  assert.equal(m.riseEnd, 2);
  assert.equal(m.peakTime, 2);
  close(m.overshoot, 10, { atol: 1e-12 });
  assert.equal(m.settlingTime, 3);
});

test('a decreasing step is measured in its own direction', () => {
  const t = [0, 1, 2, 3, 4];
  const y = [2, 1.5, 0.9, 1.02, 1];
  const m = stepMetrics(t, y, { final: 1, initial: 2, interpolate: false });
  close(m.overshoot, 10, { atol: 1e-12 });
  assert.equal(m.riseEnd, 2);
  close(m.peak, 0.9, { atol: 0 });
});

test('undershoot of a non-minimum-phase system', () => {
  // (1 - s) / (s + 1)^2: y = 1 - e^-t - 2 t e^-t, minimum 1 - 2 e^-0.5 at t = 0.5
  const m = stepInfo(tf([-1, 1], [1, 2, 1])).metrics;
  close(m.undershoot, (2 * Math.exp(-0.5) - 1) * 100, { atol: 1e-9 });
  close(m.undershoot, 21.306, { atol: 1e-3 });
});

test('responses that never settle or never move', () => {
  const t = [0, 1, 2, 3];
  const notSettled = stepMetrics(t, [0, 0.5, 0.7, 0.8], { final: 1 });
  assert.equal(notSettled.settled, false);
  assert.ok(Number.isNaN(notSettled.settlingTime));
  assert.ok(Number.isNaN(notSettled.riseEnd));
  const flat = stepMetrics(t, [0, 0, 0, 0], { final: 0 });
  assert.equal(flat.overshoot, 0);
  assert.ok(Number.isNaN(flat.riseTime));
  const unknown = stepMetrics(t, [0, 1, 2, 3], { final: NaN });
  assert.ok(Number.isNaN(unknown.overshoot));
  const already = stepMetrics([0, 1], [1, 1], { final: 1, initial: 0 });
  assert.equal(already.settlingTime, 0);
  assert.equal(already.riseTime, 0);
});

test('custom rise limits and settling band', () => {
  const tau = 1;
  const m = stepInfo(tf([1], [tau, 1]), { riseLimits: [0.05, 0.95], settleBand: 0.05 }).metrics;
  close(m.riseTime, Math.log(0.95 / 0.05), { rtol: 1e-10 });
  close(m.settlingTime, Math.log(20), { rtol: 1e-10 });
  assert.throws(() => stepMetrics([0, 1], [0, 1], { riseLimits: [0.9, 0.1] }), /rise limits/);
  assert.throws(() => stepMetrics([0, 1], [0, 1], { settleBand: 0 }), /settling band/);
  assert.throws(() => stepMetrics([0], [0, 1]), /matching/);
});

test('bisection with secant steps', () => {
  close(bisect((x) => x * x - 2, 0, 2), Math.SQRT2, { atol: 1e-15 });
  close(bisect((x) => Math.cos(x) - x, 0, 1), 0.7390851332151607, { atol: 1e-15 });
  assert.equal(bisect((x) => x, 0, 1), 0);
  assert.ok(Number.isNaN(bisect((x) => x * x + 1, -1, 1)));
});

test('error constants for unity feedback', () => {
  const t0 = errorConstants(tf([10], [1, 3, 2]));
  assert.equal(t0.type, 0);
  close(t0.Kp, 5, { rtol: 1e-15 });
  close(t0.stepError, 1 / 6, { rtol: 1e-15 });
  assert.equal(t0.rampError, Infinity);

  const t1 = errorConstants(tf([200], [1, 10, 0]));
  assert.equal(t1.type, 1);
  assert.equal(t1.Kp, Infinity);
  assert.equal(t1.stepError, 0);
  close(t1.Kv, 20, { rtol: 1e-15 });
  close(t1.rampError, 0.05, { rtol: 1e-15 });
  assert.equal(t1.Ka, 0);

  const t2 = errorConstants(tf([1, 1], [1, 0, 0]));
  assert.equal(t2.type, 2);
  close(t2.Ka, 1, { rtol: 1e-15 });
  assert.equal(t2.rampError, 0);

  // A zero at the origin cancels a pole there.
  const c = errorConstants(tf([1, 0], [1, 1, 0]));
  assert.equal(c.type, 0);
  close(c.Kp, 1, { rtol: 1e-15 });

  // Discrete: Kv = lim (z - 1) / ts L(z)
  const d = errorConstants(tf([0.1], [1, -1], 0.1));
  assert.equal(d.type, 1);
  close(d.Kv, 1, { rtol: 1e-14 });
  const d0 = errorConstants(tf([0.3], [1, -0.7], 0.5));
  close(d0.Kp, 1, { rtol: 1e-14 });
});
