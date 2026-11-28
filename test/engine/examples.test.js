// The known answers documented in examples/README.md.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { loadProject, validateProject } from '../../src/project.js';
import { runProject } from '../../src/analyze.js';
import { EXAMPLES, close } from '../helpers.js';

const DEG = 180 / Math.PI;
const cache = new Map();

function run(file) {
  if (!cache.has(file)) {
    const obj = JSON.parse(readFileSync(join(EXAMPLES, file), 'utf8'));
    const project = loadProject(obj, file);
    const out = runProject(project);
    const by = Object.fromEntries(out.results.map((r) => [r.id, r]));
    cache.set(file, { project, out, by });
  }
  return cache.get(file);
}

const files = readdirSync(EXAMPLES).filter((f) => f.endsWith('.json')).sort();

test('there are at least eight examples, all documented, valid and free of warnings', () => {
  assert.ok(files.length >= 8, `${files.length} examples`);
  const readme = readFileSync(join(EXAMPLES, 'README.md'), 'utf8');
  for (const f of files) {
    assert.ok(readme.includes(`## ${f}`), `${f} is missing from examples/README.md`);
    const obj = JSON.parse(readFileSync(join(EXAMPLES, f), 'utf8'));
    const v = validateProject(obj);
    assert.deepEqual(v.errors, [], f);
    assert.deepEqual(v.warnings, [], f);
    const { out } = run(f);
    for (const r of out.results) assert.ok(r.ok, `${f} ${r.id}: ${r.error}`);
  }
});

test('every example passes its requirements except the windup demonstration', () => {
  for (const f of files) {
    const { out } = run(f);
    if (f === 'saturated-loop.json') {
      assert.equal(out.passed, false);
      assert.deepEqual(out.requirements.map((r) => r.pass), [true, false]);
    } else assert.ok(out.passed, `${f}: ${JSON.stringify(out.requirements.filter((r) => !r.pass))}`);
  }
});

test('second-order.json', () => {
  const { by } = run('second-order.json');
  const z = 0.5;
  const wn = 2;
  const s = by.step.summary;
  close(s.overshoot, 100 * Math.exp((-Math.PI * z) / Math.sqrt(1 - z * z)), { atol: 1e-8 });
  close(s.peakTime, Math.PI / (wn * Math.sqrt(1 - z * z)), { atol: 1e-6 });
  close(s.riseTime, 0.8188, { atol: 1e-4 });
  close(s.settlingTime, 4.038, { atol: 1e-3 });
  const b = by.bode.summary;
  close(b.peakGain, 1 / (2 * z * Math.sqrt(1 - z * z)), { rtol: 1e-9 });
  close(b.peakFrequency, wn * Math.sqrt(1 - 2 * z * z), { rtol: 1e-6 });
  close(b.bandwidth, wn * Math.sqrt(1 - 2 * z * z + Math.sqrt(4 * z ** 4 - 4 * z * z + 2)), { rtol: 1e-12 });
  const p = by.poles.summary.poles;
  close(p[0].re, -1, { atol: 1e-14 });
  close(Math.abs(p[0].im), Math.sqrt(3), { atol: 1e-14 });
  close(p[0].zeta, 0.5, { atol: 1e-14 });
});

test('dc-motor.json', () => {
  const { by, project } = run('dc-motor.json');
  const plant = project.target('plant');
  const poles = plant.poles().map((p) => p.re).sort((a, b) => a - b);
  close(poles[0], -6 - Math.sqrt(15.98), { atol: 1e-12 });
  close(poles[1], -6 + Math.sqrt(15.98), { atol: 1e-12 });
  const e = by.errors.summary;
  assert.equal(e.type, 1);
  close(e.Kv, (200 * 0.01) / 0.1001, { rtol: 1e-8 });
  close(e.rampError, 0.1001 / 2, { rtol: 1e-8 });
  const m = by.margins.summary;
  close(m.phaseMargin, 83.65, { atol: 0.01 });
  close(m.gainCrossover, 20.45, { atol: 0.01 });
  close(m.gainMarginDb, 39.40, { atol: 0.01 });
  close(m.phaseCrossover, 436.4, { atol: 0.1 });
  const sim = by.sim;
  close(sim.data.u[0], 100 * 0.5 * 0.1 + 200 * 0.001 * 0.1, { atol: 1e-12 });
  close(sim.summary.peakCommand, 5.04, { atol: 0.005 });
  assert.equal(sim.summary.saturationFraction, 0);
  assert.equal(by.step.summary.overshoot, 0);
  close(by.step.summary.settlingTime, 1.136, { atol: 1e-3 });
});

test('position-type1.json', () => {
  const { by } = run('position-type1.json');
  const wn = Math.sqrt(200);
  const z = 10 / (2 * wn);
  close(by.step.summary.overshoot, 100 * Math.exp((-Math.PI * z) / Math.sqrt(1 - z * z)), { atol: 1e-8 });
  close(by.step.summary.overshoot, 30.50, { atol: 0.005 });
  close(by.step.summary.peakTime, Math.PI / (wn * Math.sqrt(1 - z * z)), { atol: 1e-6 });
  close(by.errors.summary.Kv, 20, { rtol: 1e-14 });
  close(by.errors.summary.rampError, 0.05, { rtol: 1e-14 });
  const wc = Math.sqrt(-50 + Math.sqrt(42500));
  close(by.margins.summary.gainCrossover, wc, { rtol: 1e-12 });
  close(by.margins.summary.phaseMargin, 90 - Math.atan(wc / 10) * DEG, { atol: 1e-10 });
  assert.equal(by.margins.summary.gainMargin, Infinity);
  assert.equal(by.nyquist.summary.encirclements, 0);
  close(by.ramp.summary.finalError, 0.05, { atol: 1e-4 });
});

test('resonance.json', () => {
  const { by } = run('resonance.json');
  const z = 0.02;
  const wn = 50;
  close(by.bode.summary.peakGain, 1 / (2 * z * Math.sqrt(1 - z * z)), { rtol: 1e-9 });
  close(by.bode.summary.peakGainDb, 27.96, { atol: 0.005 });
  close(by.bode.summary.peakFrequency, wn * Math.sqrt(1 - 2 * z * z), { rtol: 1e-6 });
  close(by.step.summary.overshoot, 100 * Math.exp((-Math.PI * z) / Math.sqrt(1 - z * z)), { atol: 1e-7 });
  close(by.step.summary.peakTime, Math.PI / (wn * Math.sqrt(1 - z * z)), { atol: 1e-6 });
  close(by.poles.summary.minDamping, 0.02, { atol: 1e-14 });
});

test('discrete-pi.json', () => {
  const { by, project } = run('discrete-pi.json');
  const p = by.poles.summary.poles.map((x) => x.re).sort((a, b) => a - b);
  close(p[0], 0.4, { atol: 1e-12 });
  close(p[1], 0.6, { atol: 1e-12 });
  close(by.poles.summary.dcGain, 1, { atol: 1e-12 });
  const a = Math.exp(-0.1);
  const kp = 6.986332278029034;
  const ki = 25.219996667460105;
  close(by.margins.summary.gainMargin, (2 * (1 + a)) / ((1 - a) * (2 * kp + ki * 0.1)), { rtol: 1e-10 });
  close(by.margins.summary.phaseCrossover, Math.PI / 0.1, { rtol: 1e-12 });
  close(by.margins.summary.phaseMargin, 52.71, { atol: 0.005 });
  close(by.errors.summary.Kv, ki, { rtol: 1e-10 });
  close(by.step.summary.overshoot, 16.77, { atol: 0.005 });
  // The simulation matches the closed-loop step at every sample.
  const step = by.step.data.y;
  for (let k = 0; k < step.length; k++) close(by.sim.data.y[k * 20], step[k], { atol: 1e-12 });
  assert.equal(project.closedLoop().order, 2);
});

test('lead-compensator.json', () => {
  const { by } = run('lead-compensator.json');
  const lead = (Math.asin(9 / 11) * 180) / Math.PI;
  close(by['lead-bode'].summary.maxPhase, lead, { atol: 1e-9 });
  close(by['lead-bode'].summary.maxPhaseFrequency, Math.sqrt(10), { rtol: 1e-6 });
  close(by.margins.summary.gainCrossover, Math.sqrt(10), { rtol: 1e-12 });
  close(by.margins.summary.phaseMargin, lead, { atol: 1e-9 });
  assert.equal(by.margins.summary.gainMargin, Infinity);
  close(by.bare.summary.phaseMargin, 0, { atol: 1e-12 });
  close(by.bare.summary.gainCrossover, 1, { rtol: 1e-12 });
  close(by.step.summary.overshoot, 23.20, { atol: 0.005 });
});

test('saturated-loop.json', () => {
  const { by } = run('saturated-loop.json');
  close(by.linear.summary.overshoot, 4.94, { atol: 0.005 });
  close(by.unlimited.summary.overshoot, by.linear.summary.overshoot, { atol: 1e-3 });
  const lim = by.limited;
  assert.equal(lim.summary.saturatedFrom, 0);
  close(lim.summary.saturatedUntil, 2.18, { atol: 1e-9 });
  // Simulation metrics interpolate linearly between internal steps of 3.3 ms.
  close(lim.summary.riseTime, Math.log(7 / 3), { atol: 2e-6 });
  close(lim.summary.overshoot, 33.44, { atol: 0.005 });
  const { t, y, uSat } = lim.data;
  for (let k = 0; t[k] < 2.18; k++) {
    assert.equal(uSat[k], 1.5);
    close(y[k], 1.5 * (1 - Math.exp(-t[k])), { atol: 1e-12 });
  }
  // The output reaches the reference at ln 3 while the command is still at the limit.
  const k = y.findIndex((v) => v >= 1);
  assert.ok(Math.abs(t[k] - Math.log(3)) < 0.004, `${t[k]}`);
});

test('unstable-plant.json', () => {
  const { by } = run('unstable-plant.json');
  close(by.margins.summary.gainMargin, 0.5, { rtol: 1e-14 });
  assert.equal(by.margins.summary.phaseCrossover, 0);
  close(by.margins.summary.phaseMargin, 60, { atol: 1e-10 });
  close(by.margins.summary.gainCrossover, Math.sqrt(3), { rtol: 1e-12 });
  assert.deepEqual(
    [by.nyquist.summary.encirclements, by.nyquist.summary.openLoopUnstable, by.nyquist.summary.closedLoopUnstable],
    [-1, 1, 0],
  );
  close(by.poles.summary.poles[0].re, -1, { atol: 1e-14 });
  close(by.step.summary.riseTime, Math.log(9), { rtol: 1e-9 });
  close(by.step.summary.settlingTime, Math.log(50), { rtol: 1e-9 });
});

test('mass-spring.json', () => {
  const { by } = run('mass-spring.json');
  const z = 0.1;
  const wn = 2;
  close(by.bode.summary.dcGain, 0.25, { rtol: 1e-14 });
  close(by.step.summary.overshoot, 100 * Math.exp((-Math.PI * z) / Math.sqrt(1 - z * z)), { atol: 1e-8 });
  close(by.step.summary.peakTime, Math.PI / (wn * Math.sqrt(1 - z * z)), { atol: 1e-6 });
  close(by.bode.summary.peakGain, 0.25 / (2 * z * Math.sqrt(1 - z * z)), { rtol: 1e-9 });
  close(by.bode.summary.peakFrequency, wn * Math.sqrt(1 - 2 * z * z), { rtol: 1e-6 });
  close(Math.abs(by.poles.summary.poles[0].im), Math.sqrt(4 - 0.04), { atol: 1e-13 });
});

test('third-order-pid.json', () => {
  const { by, project } = run('third-order-pid.json');
  close(by['plant-margins'].summary.gainMargin, 8, { rtol: 1e-12 });
  close(by['plant-margins'].summary.phaseCrossover, Math.sqrt(3), { rtol: 1e-12 });
  const pid = project.system('pid');
  const pu = (2 * Math.PI) / Math.sqrt(3);
  close(pid.ki, 4.8 / (pu / 2), { rtol: 1e-15 });
  close(pid.kd, 4.8 * (pu / 8), { rtol: 1e-15 });
  close(pid.tf, pu / 80, { rtol: 1e-15 });
  close(by.margins.summary.phaseMargin, 29.43, { atol: 0.005 });
  close(by.margins.summary.gainCrossover, 1.405, { atol: 0.001 });
  close(by.margins.summary.gainMarginDb, 19.14, { atol: 0.005 });
  close(by.step.summary.overshoot, 42.73, { atol: 0.005 });
  close(by.disturbance.summary.peakOutput, 0.189, { atol: 0.0005 });
  close(by.disturbance.summary.finalValue, 0, { atol: 1e-3 });
});
