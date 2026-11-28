import test from 'node:test';
import assert from 'node:assert/strict';
import { simulateLoop } from '../../src/sim.js';
import { TransferFunction } from '../../src/tf.js';
import { Pid } from '../../src/pid.js';
import { c2d } from '../../src/discretize.js';
import { series, feedback } from '../../src/connect.js';
import { step } from '../../src/response.js';
import { tf2ss } from '../../src/convert.js';
import { close } from '../helpers.js';

const tf = (n, d, ts) => new TransferFunction(n, d, { ts });
const lag = tf([1], [1, 1]);
const pi = new Pid({ kp: 2, ki: 1 });

test('a sampled loop equals the discrete closed loop at the sample instants', () => {
  const Tc = 0.1;
  for (const integrator of ['forward', 'backward', 'tustin']) {
    const sim = simulateLoop({ plant: lag, controller: { kind: 'pid', pid: pi, integrator }, sampleTime: Tc }, { tFinal: 5, substeps: 10 });
    const L = series(pi.discretize(Tc, { integrator }), c2d(lag, Tc));
    const ref = step(feedback(L, 1), { tFinal: 5 }).y;
    assert.equal(sim.substeps, 10);
    close(sim.h, 0.01, { rtol: 1e-15 });
    for (let k = 0; k < ref.length; k++) close(sim.y[k * 10], ref[k], { atol: 1e-12 }, `${integrator} sample ${k}`);
  }
});

test('the command is held between samples and the plant moves continuously', () => {
  const sim = simulateLoop({ plant: lag, controller: { kind: 'pid', pid: new Pid({ kp: 1 }) }, sampleTime: 0.5 }, { tFinal: 1, substeps: 5 });
  // First sample: y = 0, u = 1 held for 0.5 s, so y = 1 - e^-t over the first interval.
  for (let k = 0; k <= 5; k++) {
    if (k < 5) assert.equal(sim.uSat[k], 1);
    close(sim.y[k], 1 - Math.exp(-k * 0.1), { atol: 1e-15 });
  }
  close(sim.u[5], 1 - sim.y[5], { atol: 1e-15 });
});

test('continuous emulation approaches the continuous closed loop', () => {
  // T = C P / (1 + C P) = (2 s + 1) / (s^2 + 3 s + 1)
  const T = feedback(series(pi.toTF(), lag), 1);
  const ref = step(T, { tFinal: 5, points: 501 });
  const err = (dt) => {
    const sim = simulateLoop({ plant: lag, controller: { kind: 'pid', pid: pi } }, { tFinal: 5, dt });
    const stride = Math.round(0.01 / dt);
    let e = 0;
    for (let k = 0; k < ref.t.length; k++) e = Math.max(e, Math.abs(sim.y[k * stride] - ref.y[k]));
    return e;
  };
  const e1 = err(2e-3);
  const e2 = err(1e-3);
  assert.ok(e1 < 3e-3, `error ${e1}`);
  // First order in the step (the command is held over each step).
  close(e1 / e2, 2, { atol: 0.1 });
});

test('actuator saturation: the output follows the open-loop response while the command is pinned', () => {
  const pid = new Pid({ kp: 10, ki: 20 });
  const sim = simulateLoop(
    { plant: lag, controller: { kind: 'pid', pid }, sampleTime: 0.01, limits: { min: -1.5, max: 1.5 } },
    { tFinal: 6, substeps: 1 },
  );
  assert.ok(sim.saturation.samples > 0);
  assert.equal(sim.saturation.first, 0);
  for (let k = 0; k < sim.t.length; k++) assert.ok(Math.abs(sim.uSat[k]) <= 1.5);
  // While pinned at the top from t = 0: y(t) = 1.5 (1 - e^-t).
  const pinned = Math.round(sim.saturation.last / 0.01);
  for (let k = 0; k <= pinned && sim.uSat[k] === 1.5; k++) close(sim.y[k], 1.5 * (1 - Math.exp(-sim.t[k])), { atol: 1e-13 });
  close(sim.peakCommand, 1.5, { atol: 0 });
  // The integrator keeps integrating while pinned (windup), so the response overshoots more.
  const free = simulateLoop({ plant: lag, controller: { kind: 'pid', pid }, sampleTime: 0.01 }, { tFinal: 6, substeps: 1 });
  assert.equal(free.saturation.samples, 0);
  assert.ok(sim.metrics.overshoot > free.metrics.overshoot);
  assert.ok(Math.max(...sim.integral) > Math.max(...free.integral));
  close(sim.y[sim.y.length - 1], 1, { atol: 1e-3 });
});

test('disturbances, sensor and prefilter', () => {
  const loop = { plant: lag, controller: { kind: 'pid', pid: pi }, sampleTime: 0.01 };
  const d = simulateLoop(loop, { tFinal: 30, reference: { kind: 'none' }, inputDisturbance: { kind: 'step', amplitude: 1, start: 1 } });
  assert.ok(Math.max(...d.y) > 0.1);
  close(d.y[d.y.length - 1], 0, { atol: 1e-4 });
  const o = simulateLoop(loop, { tFinal: 30, reference: 0, outputDisturbance: { kind: 'step', amplitude: 0.5, start: 0 } });
  close(o.y[0], 0.5, { atol: 0 });
  close(o.y[o.y.length - 1], 0, { atol: 1e-4 });
  // The loop drives the measurement, not the output, to the reference.
  const s = simulateLoop({ ...loop, sensor: TransferFunction.gain(2) }, { tFinal: 30 });
  close(s.y[s.y.length - 1], 0.5, { atol: 1e-4 });
  close(s.ym[s.ym.length - 1], 1, { atol: 1e-4 });
  const sf = simulateLoop({ ...loop, sensor: tf([1], [0.05, 1]) }, { tFinal: 30 });
  close(sf.y[sf.y.length - 1], 1, { atol: 1e-4 });
  // A prefilter slows the reference: no overshoot where the bare loop overshoots.
  const fast = { ...loop, controller: { kind: 'pid', pid: new Pid({ kp: 1, ki: 5 }) } };
  const f = simulateLoop({ ...fast, prefilter: tf([1], [0.5, 1]) }, { tFinal: 30 });
  close(f.r[f.r.length - 1], 1, { atol: 1e-12 });
  const bare = simulateLoop(fast, { tFinal: 30 });
  assert.ok(bare.metrics.overshoot > 5, `bare overshoot ${bare.metrics.overshoot}`);
  assert.ok(f.metrics.overshoot < bare.metrics.overshoot);
});

test('LTI controllers, discrete plants and positive feedback', () => {
  const C = tf([2, 1], [1, 0]); // the same PI as a transfer function
  const a = simulateLoop({ plant: lag, controller: { kind: 'lti', sys: C }, sampleTime: 0.05, discretization: 'tustin' }, { tFinal: 3, substeps: 5 });
  const b = simulateLoop({ plant: lag, controller: { kind: 'pid', pid: pi, integrator: 'tustin' }, sampleTime: 0.05 }, { tFinal: 3, substeps: 5 });
  for (let k = 0; k < a.y.length; k++) close(a.y[k], b.y[k], { atol: 1e-12 });
  const Pd = c2d(lag, 0.1);
  const Cd = pi.discretize(0.1);
  const dsim = simulateLoop({ plant: Pd, controller: { kind: 'lti', sys: Cd } }, { tFinal: 3 });
  assert.equal(dsim.sampleTime, 0.1);
  const ref = step(feedback(series(Cd, Pd), 1), { tFinal: 3 }).y;
  for (let k = 0; k < ref.length; k++) close(dsim.y[k], ref[k], { atol: 1e-12 });
  // Positive feedback with a negative controller is the same loop.
  const pos = simulateLoop({ plant: lag, controller: { kind: 'lti', sys: C.negate() }, sampleTime: 0.05, feedbackSign: 1 }, { tFinal: 3, substeps: 5, reference: 0, inputDisturbance: 1 });
  const neg = simulateLoop({ plant: lag, controller: { kind: 'lti', sys: C }, sampleTime: 0.05 }, { tFinal: 3, substeps: 5, reference: 0, inputDisturbance: 1 });
  for (let k = 0; k < pos.y.length; k++) close(pos.y[k], neg.y[k], { atol: 1e-12 });
  // State-space plants work the same way.
  const ss = simulateLoop({ plant: tf2ss(lag), controller: { kind: 'pid', pid: pi, integrator: 'tustin' }, sampleTime: 0.05 }, { tFinal: 3, substeps: 5 });
  for (let k = 0; k < ss.y.length; k++) close(ss.y[k], b.y[k], { atol: 1e-14 });
});

test('loop checks', () => {
  const base = { plant: lag, controller: { kind: 'pid', pid: pi }, sampleTime: 0.1 };
  assert.throws(() => simulateLoop(base, { tFinal: 0 }), /positive final time/);
  assert.throws(() => simulateLoop({ ...base, limits: { min: 1, max: -1 } }, { tFinal: 1 }), /min <= max/);
  assert.throws(() => simulateLoop({ ...base, plant: c2d(lag, 0.2) }, { tFinal: 1 }), /needs the loop sample time to match/);
  assert.throws(() => simulateLoop({ ...base, controller: { kind: 'lti', sys: tf([1, 0, 0], [1, 1]) } }, { tFinal: 1 }), /improper/);
  assert.throws(() => simulateLoop({ ...base, controller: { kind: 'lti', sys: c2d(lag, 0.3) } }, { tFinal: 1 }), /discrete controller/);
  assert.throws(() => simulateLoop({ ...base, controller: null }, { tFinal: 1 }), /no controller/);
  assert.throws(() => simulateLoop({ ...base, feedbackSign: 2 }, { tFinal: 1 }), /sign/);
  assert.throws(() => simulateLoop({ ...base, sampleTime: 0 }, { tFinal: 1e4, dt: 1e-3 }), /steps/);
  assert.throws(() => simulateLoop({ ...base, sensor: c2d(lag, 0.1) }, { tFinal: 1 }), /sensor must be continuous/);
});
