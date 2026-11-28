import test from 'node:test';
import assert from 'node:assert/strict';
import { loadProject } from '../../src/project.js';
import { runProject, runAnalysis, defaultAnalyses, checkRequirements, loopSummary, poleInfo } from '../../src/analyze.js';
import { Complex } from '../../src/complex.js';
import { close } from '../helpers.js';

const loopProject = (extra = {}) =>
  loadProject({
    name: 'loop',
    systems: {
      servo: { type: 'tf', num: [1], den: 's (s + 10)' },
      k: { type: 'gain', value: 200 },
    },
    loop: { plant: 'servo', controller: 'k' },
    ...extra,
  });

test('pole damping and natural frequency, continuous and discrete', () => {
  const p = poleInfo(new Complex(-1, Math.sqrt(3)));
  close(p.wn, 2, { rtol: 1e-15 });
  close(p.zeta, 0.5, { rtol: 1e-15 });
  const ts = 0.1;
  const s = new Complex(-1, 2);
  const z = s.scale(ts).exp();
  const d = poleInfo(z, ts);
  close(d.wn, Math.hypot(1, 2), { rtol: 1e-13 });
  close(d.zeta, 1 / Math.hypot(1, 2), { rtol: 1e-13 });
  assert.equal(poleInfo(new Complex(0, 0), 0.1).wn, Infinity);
  assert.equal(poleInfo(new Complex(1, 0)).zeta, -1);
});

test('defaults: a loop gets step, Bode, margins and Nyquist', () => {
  const p = loopProject();
  assert.deepEqual(defaultAnalyses(p).map((a) => `${a.type}:${a.of}`), ['step:closed', 'bode:open', 'margins:open', 'nyquist:open']);
  const out = runProject(p);
  assert.equal(out.results.length, 4);
  assert.ok(out.passed);
  assert.deepEqual(out.requirements, []);
  const single = loadProject({ systems: { g: { type: 'tf', num: [1], den: [1, 1] } } });
  assert.deepEqual(defaultAnalyses(single).map((a) => a.type), ['step', 'bode', 'poles']);
});

test('default targets and result shapes', () => {
  const p = loopProject({
    analyses: [{ type: 'step' }, { type: 'margins' }, { type: 'errors' }, { type: 'poles' }, { type: 'impulse', of: 'servo', tFinal: 1, points: 11 }, { type: 'nyquist' }],
  });
  const out = runProject(p);
  const by = Object.fromEntries(out.results.map((r) => [r.id, r]));
  assert.equal(by.step.of, 'closed');
  assert.equal(by.margins.of, 'open');
  assert.equal(by.errors.of, 'open');
  assert.equal(by.poles.of, 'closed');
  assert.equal(by.step.data.t.length, by.step.data.y.length);
  assert.equal(by.impulse.data.t.length, 11);
  assert.equal(by.step.system.text, '(200) / (s^2 + 10 s + 200)');
  close(by.step.summary.steadyStateError, 0, { atol: 1e-15 });
  assert.equal(by.poles.summary.poles.length, 2);
  assert.equal(by.poles.summary.poles[0].multiplicity, 1);
  assert.ok(by.nyquist.summary.closedLoopStable);
  assert.ok(Array.isArray(by.margins.summary.phaseMargins));
});

test('requirements pass, fail and handle infinities', () => {
  const p = loopProject({
    analyses: [{ type: 'margins', id: 'm' }, { type: 'step', id: 's' }],
    requirements: [
      { analysis: 'm', metric: 'phaseMargin', min: 30 },
      { analysis: 'm', metric: 'phaseMargin', min: 45, label: 'PM 45' },
      { analysis: 'm', metric: 'gainMargin', min: 10 },
      { analysis: 's', metric: 'overshoot', min: 20, max: 40 },
    ],
  });
  const out = runProject(p);
  assert.deepEqual(out.requirements.map((r) => r.pass), [true, false, true, true]);
  assert.equal(out.requirements[1].label, 'PM 45');
  assert.equal(out.requirements[0].label, 'm.phaseMargin');
  assert.equal(out.requirements[2].value, Infinity);
  assert.equal(out.passed, false);
});

test('requirements on an undefined metric fail', () => {
  const p = loadProject({
    systems: { g: { type: 'tf', num: [1], den: [1, -1] } },
    analyses: [{ type: 'step', of: 'g', tFinal: 1 }],
    requirements: [{ analysis: 'step', metric: 'settlingTime', max: 10 }],
  });
  const out = runProject(p);
  assert.ok(Number.isNaN(out.requirements[0].value));
  assert.equal(out.requirements[0].pass, false);
  assert.match(out.results[0].warnings[0], /not stable/);
  assert.deepEqual(checkRequirements(p, []).map((r) => r.pass), [false]);
});

test('running only some analyses', () => {
  const p = loopProject({ analyses: [{ type: 'step', id: 'a' }, { type: 'bode', id: 'b' }] });
  const out = runProject(p, { only: ['b'] });
  assert.deepEqual(out.results.map((r) => r.id), ['b']);
  assert.throws(() => runProject(p, { only: ['zz'] }), /no analysis with id "zz" \(ids: a, b\)/);
});

test('an analysis that cannot run reports an error instead of throwing', () => {
  const p = loadProject({ systems: { g: { type: 'tf', num: [1, 0, 0], den: [1, 1] } } });
  const r = runAnalysis(p, { type: 'step', id: 's', of: 'g' });
  assert.equal(r.ok, false);
  assert.match(r.error, /improper/);
  assert.throws(() => runAnalysis(p, { type: 'spectrum' }), /unknown analysis type/);
});

test('simulation results with and without limits', () => {
  const p = loadProject({
    systems: { lag: { type: 'tf', num: [1], den: [1, 1] }, pi: { type: 'pid', kp: 10, ki: 20 } },
    loop: { plant: 'lag', controller: 'pi', sampleTime: 0.01, limits: { max: 1.5 } },
    analyses: [{ type: 'simulate', id: 'lim' }, { type: 'simulate', id: 'free', limits: null }, { type: 'simulate', id: 'ramp', reference: { kind: 'ramp' }, tFinal: 2 }],
  });
  const out = runProject(p);
  const [lim, free, ramp] = out.results;
  assert.ok(lim.summary.saturationFraction > 0);
  assert.equal(free.summary.saturationFraction, 0);
  assert.match(lim.warnings[0], /at a limit/);
  assert.ok(lim.summary.overshoot > free.summary.overshoot);
  assert.equal(lim.of, 'loop');
  assert.ok(lim.data.integral.length > 0);
  assert.equal(ramp.summary.overshoot, undefined);
  close(ramp.summary.finalError, ramp.data.r.at(-1) - ramp.data.y.at(-1), { atol: 1e-15 });
  // Default final time: 8 time constants of the slowest closed-loop pole, rounded up.
  assert.ok(lim.data.t.at(-1) >= 2 && lim.data.t.at(-1) <= 10);
});

test('loop summary for the metrics panel', () => {
  const s = loopSummary(loopProject());
  assert.equal(s.sampled, false);
  close(s.margins.phaseMargin, 38.668, { atol: 1e-3 });
  close(s.step.overshoot, 30.50, { atol: 5e-3 });
  close(s.errors.Kv, 20, { rtol: 1e-14 });
  assert.equal(s.closedLoopPoles.length, 2);
  close(s.closedLoopPoles[0].wn, Math.sqrt(200), { rtol: 1e-14 });
  assert.equal(s.step.t.length, 600);
  // closed-loop bandwidth of 200 / (s^2 + 10 s + 200)
  const wn = Math.sqrt(200);
  const z = 10 / (2 * wn);
  close(s.bandwidth, wn * Math.sqrt(1 - 2 * z * z + Math.sqrt(4 * z ** 4 - 4 * z * z + 2)), { rtol: 1e-12 });
});
