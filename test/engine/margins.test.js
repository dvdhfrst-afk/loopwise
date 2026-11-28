import test from 'node:test';
import assert from 'node:assert/strict';
import { TransferFunction } from '../../src/tf.js';
import { margins, bandwidth, HALF_POWER_DB } from '../../src/margins.js';
import { bode, phaseAt } from '../../src/freq.js';
import { series } from '../../src/connect.js';
import { close } from '../helpers.js';

const tf = (n, d, ts) => new TransferFunction(n, d, { ts });
const DEG = 180 / Math.PI;

test('third-order lag: gain margin 8 at sqrt(3)', () => {
  const m = margins(tf([1], [1, 3, 3, 1]));
  close(m.gainMargin, 8, { rtol: 1e-12 });
  close(m.gainMarginDb, 20 * Math.log10(8), { rtol: 1e-12 });
  close(m.phaseCrossover, Math.sqrt(3), { rtol: 1e-12 });
  assert.equal(m.phaseMargin, Infinity);
  assert.ok(Number.isNaN(m.gainCrossover));
  assert.ok(m.closedLoopStable);
});

test('K / (s (s + 1)(s + 2)): gain margin 6 / K at sqrt(2)', () => {
  for (const K of [1, 2, 3]) {
    const m = margins(tf([K], [1, 3, 2, 0]));
    close(m.gainMargin, 6 / K, { rtol: 1e-12 });
    close(m.phaseCrossover, Math.SQRT2, { rtol: 1e-12 });
  }
  const unstable = margins(tf([10], [1, 3, 2, 0]));
  assert.ok(unstable.gainMargin < 1 && unstable.gainMarginDb < 0);
  assert.ok(unstable.phaseMargin < 0);
  assert.equal(unstable.closedLoopStable, false);
});

test('type-1 position loop: phase margin from the exact crossover', () => {
  const L = tf([200], [1, 10, 0]);
  const m = margins(L);
  // |L| = 1: w^4 + 100 w^2 - 40000 = 0
  const wc = Math.sqrt(-50 + Math.sqrt(2500 + 40000));
  close(m.gainCrossover, wc, { rtol: 1e-12 });
  close(m.gainCrossover, 12.4962, { atol: 1e-4 });
  close(m.phaseMargin, 90 - Math.atan(wc / 10) * DEG, { atol: 1e-10 });
  close(m.phaseMargin, 38.668, { atol: 1e-3 });
  assert.equal(m.gainMargin, Infinity);
  // the reported crossover really is where |L| = 1
  close(bode(L, { w: [m.gainCrossover] }).mag[0], 1, { rtol: 1e-12 });
});

test('unstable plant stabilized by feedback: a gain margin below 1', () => {
  const m = margins(tf([2], [1, -1]));
  close(m.gainMargin, 0.5, { rtol: 1e-14 });
  close(m.gainMarginDb, -6.0206, { atol: 1e-4 });
  assert.equal(m.phaseCrossover, 0);
  close(m.phaseMargin, 60, { atol: 1e-10 });
  close(m.gainCrossover, Math.sqrt(3), { rtol: 1e-12 });
  assert.ok(m.closedLoopStable);
});

test('loops with several crossovers report the worst ones and keep the full lists', () => {
  // Phase starts at -270, rises above -180 around sqrt(10) and falls back: two phase crossovers.
  const L = tf([300, 600, 300], [1, 20, 100, 0, 0, 0]); // 300 (s + 1)^2 / (s^3 (s + 10)^2)
  const m = margins(L);
  assert.equal(m.gainMargins.length, 2);
  for (const g of m.gainMargins) {
    if (Number.isFinite(g.w) && g.w > 0) close(((phaseAt(L, g.w) % 360) + 360) % 360, 180, { atol: 1e-7 });
  }
  for (const p of m.phaseMargins) close(bode(L, { w: [p.w] }).mag[0], 1, { rtol: 1e-9 });
  const smallest = Math.min(...m.phaseMargins.map((p) => p.margin));
  assert.equal(m.phaseMargin, smallest);
});

test('discrete loops: K / (z - 1)', () => {
  const ts = 0.1;
  const K = 0.5;
  const m = margins(tf([K], [1, -1], ts));
  // Phase crossover at the Nyquist frequency, L(-1) = -K / 2.
  close(m.gainMargin, 2 / K, { rtol: 1e-12 });
  close(m.phaseCrossover, Math.PI / ts, { rtol: 1e-12 });
  const th = 2 * Math.asin(K / 2);
  close(m.gainCrossover, th / ts, { rtol: 1e-12 });
  close(m.phaseMargin, 90 - (th / 2) * DEG, { atol: 1e-10 });
  close(m.phaseMargin, 75.5225, { atol: 1e-4 });
  assert.ok(m.closedLoopStable);
  const bad = margins(tf([2.5], [1, -1], ts));
  assert.equal(bad.closedLoopStable, false);
  assert.ok(bad.gainMargin < 1);
});

test('a lead compensator adds its phase at the new crossover', () => {
  const P = tf([1], [1, 1, 0]);
  const C = tf([10, 10], [1, 10]);
  const before = margins(P);
  const after = margins(series(C, P));
  assert.ok(after.phaseMargin > before.phaseMargin + 20);
  close(after.phaseMargin, 180 + phaseAt(series(C, P), after.gainCrossover), { atol: 1e-9 });
});

test('static and all-pass loops', () => {
  const k = margins(TransferFunction.gain(0.5));
  assert.equal(k.gainMargin, Infinity);
  assert.equal(k.phaseMargin, Infinity);
  const neg = margins(TransferFunction.gain(-0.5));
  close(neg.gainMargin, 2, { rtol: 1e-15 });
  const ap = margins(tf([-1, 1], [1, 1])); // |L| = 1 everywhere
  assert.equal(ap.allPass, true);
  assert.equal(ap.phaseMargins.length, 0);
});

test('bandwidth at the half-power point', () => {
  close(HALF_POWER_DB, -3.0103, { atol: 1e-4 });
  close(bandwidth(tf([1], [1, 1])), 1, { rtol: 1e-12 });
  const zeta = 0.5;
  const wn = 2;
  const want = wn * Math.sqrt(1 - 2 * zeta * zeta + Math.sqrt(4 * zeta ** 4 - 4 * zeta * zeta + 2));
  close(bandwidth(tf([4], [1, 2, 4])), want, { rtol: 1e-12 });
  close(bandwidth(tf([4], [1, 2, 4])), 2.544, { atol: 1e-3 });
  close(bandwidth(tf([1], [1, 1]), -20), Math.sqrt(99), { rtol: 1e-12 });
  assert.ok(Number.isNaN(bandwidth(tf([1], [1, 0]))));
  assert.ok(Number.isNaN(bandwidth(tf([1, 0], [1, 1]))));
  assert.equal(bandwidth(tf([2, 1], [1, 1])), Infinity);
  // Discrete: 0.5 / (z - 0.5) with ts = 1, |G|^2 = 0.25 / (1.25 - cos w) falls to half where cos w = 0.75
  close(bandwidth(tf([0.5], [1, -0.5], 1)), Math.acos(0.75), { rtol: 1e-10 });
});
