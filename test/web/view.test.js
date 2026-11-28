// What the page draws, checked against the known answers in
// examples/README.md. The page computes these in the browser with the same
// engine modules, so these are the numbers a reader sees.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { computeView, nyquistView, bodeView, hasBoundaryPoles } from '../../web/lib/view.js';
import { TransferFunction as TF } from '../../src/tf.js';
import { margins } from '../../src/margins.js';
import { EXAMPLES, close } from '../helpers.js';

const example = (f) => JSON.parse(fs.readFileSync(path.join(EXAMPLES, f), 'utf8'));

test('every example computes a view', () => {
  for (const f of fs.readdirSync(EXAMPLES).filter((n) => n.endsWith('.json'))) {
    const v = computeView(example(f));
    assert.equal(v.ok, true, `${f}: ${JSON.stringify(v.errors)}`);
    assert.ok(v.step.t.length > 10, f);
    assert.equal(v.bode.w.length, v.bode.magDb.length, f);
    assert.equal(v.nyquist.re.length, v.nyquist.im.length, f);
  }
});

test('type-1 position loop: overshoot, margins and error constants', () => {
  const v = computeView(example('position-type1.json'));
  assert.equal(v.kind, 'loop');
  assert.equal(v.sampled, false);
  // zeta = 0.3536 for 200 / (s (s + 10)): overshoot exp(-pi zeta / sqrt(1 - zeta^2)).
  const zeta = 10 / (2 * Math.sqrt(200));
  close(v.step.metrics.overshoot, 100 * Math.exp((-Math.PI * zeta) / Math.sqrt(1 - zeta * zeta)), { rtol: 1e-6 });
  close(v.margins.phaseMargin, 38.668, { atol: 1e-3 });
  // w^4 + 100 w^2 - 40000 = 0 at the gain crossover.
  close(v.margins.gainCrossover, Math.sqrt((Math.sqrt(1e4 + 16e4) - 100) / 2), { rtol: 1e-9 });
  assert.equal(v.margins.gainMargin, Infinity);
  assert.equal(v.summary.errors.type, 1);
  close(v.summary.errors.Kv, 20, { rtol: 1e-12 });
  close(v.summary.errors.rampError, 0.05, { rtol: 1e-12 });
  assert.equal(v.limited, null);
  assert.equal(v.requirements.length, 3);
  assert.ok(v.requirements.every((r) => r.pass));
});

test('crossover markers sit where the margins are read', () => {
  const v = computeView(example('position-type1.json'));
  assert.equal(v.bode.magMarkers.length, 1);
  close(v.bode.magMarkers[0].x, v.margins.gainCrossover);
  assert.equal(v.bode.magMarkers[0].y, 0);
  close(v.bode.phaseMarkers[0].y, -180 + v.margins.phaseMargin, { rtol: 1e-9 });
  assert.equal(v.bode.phaseMarkers[0].label, 'PM 38.7 deg');
  // Third-order lag: both crossovers.
  const z = computeView(example('third-order-pid.json'));
  assert.equal(z.bode.magMarkers.length, 2);
  const gm = z.bode.magMarkers.find((m) => m.label.startsWith('GM'));
  close(gm.y, -z.margins.gainMarginDb, { rtol: 1e-9 });
  const pc = z.bode.phaseMarkers.find((m) => m.label.startsWith('phase crossover'));
  close(pc.y, -180, { atol: 1e-6 });
});

test('a gain margin read at zero frequency has no marker on the log axis', () => {
  const v = computeView(example('unstable-plant.json'));
  close(v.margins.gainMargin, 0.5, { rtol: 1e-12 });
  assert.equal(v.margins.phaseCrossover, 0);
  assert.equal(v.bode.magMarkers.length, 1);
  close(v.bode.magMarkers[0].x, Math.sqrt(3), { rtol: 1e-9 });
  close(v.margins.phaseMargin, 60, { rtol: 1e-9 });
  assert.equal(v.summary.closedLoopStable, true);
  close(v.step.metrics.riseTime, Math.log(9), { rtol: 1e-6 });
  close(v.step.metrics.settlingTime, Math.log(50), { rtol: 1e-6 });
});

test('sampled loop: margins up to the Nyquist frequency and held samples', () => {
  const v = computeView(example('discrete-pi.json'));
  assert.equal(v.sampled, true);
  assert.equal(v.sampleTime, 0.1);
  assert.equal(v.step.discrete, true);
  close(v.step.t[1] - v.step.t[0], 0.1, { rtol: 1e-12 });
  close(v.margins.phaseCrossover, Math.PI / 0.1, { rtol: 1e-9 });
  close(v.margins.gainMargin, 2.42705, { rtol: 1e-5 });
  close(v.margins.phaseMargin, 52.711, { atol: 1e-3 });
  const poles = v.poles.map((p) => p.re).sort();
  close(poles[0], 0.4, { rtol: 1e-9 });
  close(poles[1], 0.6, { rtol: 1e-9 });
  assert.ok(v.bode.w[v.bode.w.length - 1] <= Math.PI / 0.1 + 1e-9);
});

test('actuator limits add a simulated response next to the linear one', () => {
  const v = computeView(example('saturated-loop.json'));
  assert.ok(v.limited);
  close(v.step.metrics.overshoot, 4.9417, { atol: 1e-3 });
  close(v.limited.metrics.overshoot, 33.444, { atol: 1e-2 });
  // The PI loop with the command held at 1.5 rises 10 to 90% in ln(7/3) s.
  close(v.limited.metrics.riseTime, Math.log(7 / 3), { atol: 2e-6 });
  assert.equal(v.limited.peakCommand, 1.5);
  assert.equal(v.limited.saturation.first, 0);
  close(v.limited.saturation.last, 2.18, { atol: 1e-9 });
  assert.ok(v.limited.metrics.settled);
  assert.equal(v.limited.t.length, v.limited.y.length);
  // The slower part is skipped while a slider moves.
  assert.equal(computeView(example('saturated-loop.json'), { simulate: false }).limited, null);
});

test('when the limited loop needs longer, the linear response is drawn over the same window', () => {
  const v = computeView(example('dc-motor.json'));
  assert.ok(v.limited.metrics.settled);
  close(v.step.t[v.step.t.length - 1], v.limited.t[v.limited.t.length - 1], { rtol: 1e-9 });
  // Metrics still come from the exact linear response.
  close(v.step.metrics.settlingTime, 1.136, { atol: 1e-3 });
});

test('a project without a loop shows its first system', () => {
  const v = computeView(example('mass-spring.json'));
  assert.equal(v.kind, 'system');
  assert.equal(v.system.name, 'msd');
  close(v.dcGain, 0.25, { rtol: 1e-12 });
  // Resonant peak 1 / (2 zeta sqrt(1 - zeta^2)) / k at wn sqrt(1 - 2 zeta^2).
  close(v.peak.gain, 0.25 / (2 * 0.1 * Math.sqrt(0.99)), { rtol: 1e-8 });
  close(v.peak.w, 2 * Math.sqrt(0.98), { rtol: 1e-8 });
  close(v.step.metrics.overshoot, 100 * Math.exp((-Math.PI * 0.1) / Math.sqrt(0.99)), { rtol: 1e-6 });
  assert.equal(v.poles.length, 2);
  close(v.poles[0].zeta, 0.1, { rtol: 1e-12 });
  close(v.poles[0].wn, 2, { rtol: 1e-12 });
  assert.equal(v.stable, true);
  assert.equal(v.bode.magMarkers.length, 0);
});

test('requirements can be skipped for speed', () => {
  const full = computeView(example('third-order-pid.json'));
  assert.equal(full.requirements.length, 3);
  const fast = computeView(example('third-order-pid.json'), { requirements: false });
  assert.deepEqual(fast.requirements, []);
  assert.equal(fast.margins.phaseMargin, full.margins.phaseMargin);
});

test('an invalid project reports every problem instead of a view', () => {
  const v = computeView({ loopwise: 1, systems: { g: { type: 'tf', num: [1], den: [] } }, loop: { plant: 'g', controller: 'nope' } });
  assert.equal(v.ok, false);
  assert.ok(v.errors.length >= 2);
  assert.ok(v.errors.some((e) => e.path === 'loop.controller'));
  const bad = computeView({ systems: {} });
  assert.equal(bad.ok, false);
});

test('Nyquist view: bounded curves whole, curves with integrators cut at radius 4', () => {
  const w = Array.from({ length: 200 }, (_, i) => 10 ** (-2 + (4 * i) / 199));
  const lag = new TF([2], [1, 1]);
  const re = w.map((x) => lag.freqAt(x).re);
  const im = w.map((x) => lag.freqAt(x).im);
  const v = nyquistView(re, im);
  assert.ok(v.xDomain[0] < -1.2 && v.xDomain[1] > 2, 'shows the whole curve and the critical point');
  assert.ok(v.yDomain[0] <= -1 && v.yDomain[1] >= 1);
  close(v.yDomain[0], -v.yDomain[1], { rtol: 1e-12 });
  const cut = nyquistView(re, im, { unbounded: true });
  assert.ok(cut.xDomain[1] < 2.2 * 1.1 && cut.xDomain[1] > 1.9);
  // Integrator: 1 / (s (s + 1)) runs to infinity at low frequency.
  const L = new TF([1], [1, 1, 0]);
  const r2 = w.map((x) => L.freqAt(x));
  const v2 = nyquistView(r2.map((c) => c.re), r2.map((c) => c.im), { unbounded: true });
  assert.ok(v2.yDomain[1] < 4 * 1.2 + 0.1, `y domain ${v2.yDomain}`);
  assert.ok(v2.xDomain[0] <= -1.2);
});

test('poles on the stability boundary are detected in s and z', () => {
  assert.equal(hasBoundaryPoles(new TF([1], [1, 1, 0])), true);
  assert.equal(hasBoundaryPoles(new TF([1], [1, 0, 4])), true);
  assert.equal(hasBoundaryPoles(new TF([1], [1, 1])), false);
  assert.equal(hasBoundaryPoles(new TF([1], [1, -1], { ts: 0.1 })), true);
  assert.equal(hasBoundaryPoles(new TF([1], [1, -0.5], { ts: 0.1 })), false);
});

test('bodeView without margins has no markers', () => {
  const g = new TF([1], [1, 2, 1]);
  const b = bodeView(g, null);
  assert.equal(b.magMarkers.length, 0);
  assert.ok(b.w.length >= 400);
  const withM = bodeView(new TF([10], [1, 3, 3, 1]), margins(new TF([10], [1, 3, 3, 1])));
  assert.equal(withM.magMarkers.length, 2);
});
