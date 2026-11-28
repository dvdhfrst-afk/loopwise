// Closed-loop simulation with a sampled controller and actuator limits.
//
//   r --> [prefilter F] --> rf --(+)--> [controller C] --> u --> [limits] --> us
//                               ^ -/+                                        |
//                               |                          input disturbance d
//                               |                                            v
//                          ym <-- [sensor H] <-- y <--(+)-- [plant P] <---- us + d
//                                                     ^
//                                          output disturbance do
//
// The controller runs at a fixed sample time Tc and its command is held
// (zero-order hold) until the next sample. The plant, sensor and prefilter
// are continuous and are advanced with their exact zero-order-hold
// transition over an internal step h = Tc / substeps, so between samples the
// only approximation is that references and disturbances are held over each
// internal step. With no sample time the controller is emulated at the
// internal step with the Tustin method, which approaches the continuous loop
// as the step shrinks.
//
// Timing convention: at each sample the measurement is taken just before
// the new command is applied (it sees the previous command through any
// direct feedthrough of the plant).

import * as M from './matrix.js';
import { toSS } from './convert.js';
import { c2d, zohMatrices } from './discretize.js';
import { stepMetrics } from './metrics.js';
import { normalizeSignal, signalValue } from './signals.js';
import { Pid } from './pid.js';
import { StateSpace } from './ss.js';

const MAX_STEPS = 2_000_000;

/**
 * @typedef {object} LoopSpec
 * @property {*} plant transfer function or state space (continuous or discrete)
 * @property {{kind: 'pid', pid: Pid, integrator?: string, derivative?: string} | {kind: 'lti', sys: *}} controller
 * @property {*} [sensor] continuous or static system in the return path
 * @property {*} [prefilter] continuous or static system on the reference
 * @property {number|null} [sampleTime] controller sample time in seconds
 * @property {string} [discretization] method for a continuous LTI controller ('tustin' or 'zoh')
 * @property {{min?: number, max?: number}|null} [limits] actuator limits
 * @property {number} [feedbackSign] -1 (default) or +1
 */

/**
 * @param {LoopSpec} loop
 * @param {{tFinal: number, dt?: number, substeps?: number, reference?: *, inputDisturbance?: *,
 *          outputDisturbance?: *, final?: number, riseLimits?: number[], settleBand?: number}} opts
 */
export function simulateLoop(loop, opts) {
  const tFinal = opts.tFinal;
  if (!(tFinal > 0) || !Number.isFinite(tFinal)) throw new RangeError('simulation needs a positive final time');
  const sign = loop.feedbackSign ?? -1;
  if (sign !== -1 && sign !== 1) throw new RangeError('feedback sign must be -1 or +1');
  const plant = toSS(loop.plant);
  if (!plant.isSiso()) throw new RangeError('the plant must have one input and one output');
  const discretePlant = plant.ts > 0;
  let Tc = loop.sampleTime ?? 0;
  if (discretePlant) {
    if (Tc > 0 && Math.abs(Tc - plant.ts) > 1e-12 * plant.ts) {
      throw new RangeError(`a discrete plant (ts = ${plant.ts} s) needs the loop sample time to match`);
    }
    Tc = plant.ts;
  }
  if (Tc < 0 || !Number.isFinite(Tc)) throw new RangeError('sample time must be a positive number of seconds');

  // Internal step.
  let h;
  let substeps;
  if (Tc > 0) {
    if (discretePlant) substeps = 1;
    else if (opts.substeps) substeps = opts.substeps;
    else {
      const target = opts.dt ?? tFinal / 2000;
      substeps = Math.max(1, Math.round(Tc / target));
    }
    if (!(Number.isInteger(substeps) && substeps >= 1)) throw new RangeError('substeps must be a positive integer');
    h = Tc / substeps;
  } else {
    h = opts.dt ?? tFinal / 4000;
    substeps = 1;
  }
  const steps = Math.round(tFinal / h);
  if (steps > MAX_STEPS) throw new RangeError(`the simulation would take ${steps} steps; increase dt or shorten the run`);
  const ctrlTs = Tc > 0 ? Tc : h;

  // Plant + sensor as one system with inputs [v, do] and outputs [y, ym].
  const aug = augmentPlant(plant, loop.sensor ? toSS(loop.sensor) : null, discretePlant);
  const step = discretePlant ? { Ad: aug.A, Bd: aug.B } : zohMatrices(aug.A, aug.B, h);
  const pre = loop.prefilter ? prepareFilter(toSS(loop.prefilter), h, discretePlant) : null;

  // Controller.
  const ctrl = makeController(loop, ctrlTs, Tc > 0);

  const limits = loop.limits ?? null;
  const lo = limits && limits.min !== undefined && limits.min !== null ? limits.min : -Infinity;
  const hi = limits && limits.max !== undefined && limits.max !== null ? limits.max : Infinity;
  if (lo > hi) throw new RangeError('actuator limits must satisfy min <= max');

  const ref = normalizeSignal(opts.reference ?? { kind: 'step', amplitude: 1 }, 'reference');
  const din = normalizeSignal(opts.inputDisturbance, 'input disturbance');
  const dout = normalizeSignal(opts.outputDisturbance, 'output disturbance');

  const N = steps + 1;
  const out = {
    t: new Float64Array(N),
    r: new Float64Array(N),
    y: new Float64Array(N),
    ym: new Float64Array(N),
    e: new Float64Array(N),
    u: new Float64Array(N),
    uSat: new Float64Array(N),
    integral: ctrl.kind === 'pid' ? new Float64Array(N) : null,
  };
  const n = aug.A.length;
  let x = new Array(n).fill(0);
  let xf = pre ? new Array(pre.n).fill(0) : null;
  let uCmd = 0;
  let uHeld = 0;
  let rf = 0;
  let saturatedSamples = 0;
  let samples = 0;
  let firstSat = NaN;
  let lastSat = NaN;

  for (let k = 0; k <= steps; k++) {
    const t = k * h;
    const rk = signalValue(ref, t);
    const dk = signalValue(din, t);
    const dok = signalValue(dout, t);
    // Prefiltered reference at t_k.
    rf = pre ? pre.output(xf, rk) : rk;
    if (k % substeps === 0) {
      // Measurement before the new command.
      const ym = outputRow(aug, 1, x, uHeld + dk, dok);
      const yFb = sign === -1 ? ym : -ym;
      uCmd = ctrl.step(rf, yFb);
      const us = Math.min(hi, Math.max(lo, uCmd));
      samples++;
      if (us !== uCmd) {
        saturatedSamples++;
        if (Number.isNaN(firstSat)) firstSat = t;
        lastSat = t;
      }
      uHeld = us;
    }
    const v = uHeld + dk;
    out.t[k] = t;
    out.r[k] = rf;
    out.y[k] = outputRow(aug, 0, x, v, dok);
    out.ym[k] = outputRow(aug, 1, x, v, dok);
    out.e[k] = rf - (sign === -1 ? out.ym[k] : -out.ym[k]);
    out.u[k] = uCmd;
    out.uSat[k] = uHeld;
    if (out.integral) out.integral[k] = ctrl.integral();
    if (k === steps) break;
    // Advance continuous parts over [t, t + h).
    const nx = M.mulVec(step.Ad, x);
    for (let i = 0; i < n; i++) nx[i] += step.Bd[i][0] * v + step.Bd[i][1] * dok;
    x = nx;
    if (pre) xf = pre.advance(xf, rk);
  }
  // Guard the final sample time against rounding of k * h.
  out.t[steps] = steps * h;

  const final = opts.final ?? out.y[N - 1];
  const metrics = stepMetrics(out.t, out.y, {
    final,
    initial: 0,
    riseLimits: opts.riseLimits,
    settleBand: opts.settleBand,
    interpolate: true,
  });
  let peakU = 0;
  for (let k = 0; k < N; k++) peakU = Math.max(peakU, Math.abs(out.uSat[k]));
  return {
    ...out,
    h,
    sampleTime: Tc,
    substeps,
    metrics,
    saturation: {
      fraction: samples ? saturatedSamples / samples : 0,
      samples: saturatedSamples,
      first: firstSat,
      last: lastSat,
    },
    peakCommand: peakU,
  };
}

function augmentPlant(p, s, discrete) {
  // States [xp; xs]. Inputs [v, do]. Outputs y and ym.
  const np = p.nStates;
  const sensor = s ?? StateSpace.gain(1);
  if (sensor.ts > 0 !== discrete && sensor.nStates > 0) {
    throw new RangeError(discrete ? 'with a discrete plant the sensor must be discrete too' : 'the sensor must be continuous (or a static gain)');
  }
  const ns = sensor.nStates;
  const n = np + ns;
  const A = M.zeros(n, n);
  const B = M.zeros(n, 2);
  const Cp = p.C[0];
  const Dp = p.D[0][0];
  const Cs = sensor.C[0];
  const Ds = sensor.D[0][0];
  for (let i = 0; i < np; i++) {
    for (let j = 0; j < np; j++) A[i][j] = p.A[i][j];
    B[i][0] = p.B[i][0];
  }
  for (let i = 0; i < ns; i++) {
    const bs = sensor.B[i][0];
    for (let j = 0; j < np; j++) A[np + i][j] = bs * Cp[j];
    for (let j = 0; j < ns; j++) A[np + i][np + j] = sensor.A[i][j];
    B[np + i][0] = bs * Dp;
    B[np + i][1] = bs;
  }
  const cy = new Array(n).fill(0);
  const cm = new Array(n).fill(0);
  for (let j = 0; j < np; j++) {
    cy[j] = Cp[j];
    cm[j] = Ds * Cp[j];
  }
  for (let j = 0; j < ns; j++) cm[np + j] = Cs[j];
  return { A, B, C: [cy, cm], D: [[Dp, 1], [Ds * Dp, Ds]] };
}

function outputRow(aug, row, x, v, dout) {
  let y = aug.D[row][0] * v + aug.D[row][1] * dout;
  const c = aug.C[row];
  for (let i = 0; i < x.length; i++) y += c[i] * x[i];
  return y;
}

function prepareFilter(f, h, discrete) {
  if (f.nStates > 0 && f.ts > 0 !== discrete) {
    throw new RangeError(discrete ? 'with a discrete plant the prefilter must be discrete too' : 'the prefilter must be continuous (or a static gain)');
  }
  const n = f.nStates;
  const { Ad, Bd } = n === 0 ? { Ad: [], Bd: [] } : discrete ? { Ad: f.A, Bd: f.B } : zohMatrices(f.A, f.B, h);
  const C = f.C[0];
  const D = f.D[0][0];
  return {
    n,
    output(x, r) {
      let v = D * r;
      for (let i = 0; i < n; i++) v += C[i] * x[i];
      return v;
    },
    advance(x, r) {
      const nx = M.mulVec(Ad, x);
      for (let i = 0; i < n; i++) nx[i] += Bd[i][0] * r;
      return nx;
    },
  };
}

function makeController(loop, ts, sampled) {
  const c = loop.controller;
  if (!c) throw new RangeError('the loop has no controller');
  if (c.kind === 'pid') {
    const pid = c.pid instanceof Pid ? c.pid : Pid.fromSpec(c.pid);
    const opts = sampled
      ? { integrator: c.integrator ?? 'backward', derivative: c.derivative ?? 'backward' }
      : { integrator: 'tustin', derivative: pid.tf > 0 ? 'tustin' : 'backward' };
    const rt = pid.runtime(ts, opts);
    return {
      kind: 'pid',
      step: (r, y) => rt.step(r, y),
      integral: () => rt.i,
    };
  }
  if (c.kind === 'lti') {
    let sys = c.sys;
    if (sys.ts > 0) {
      if (!sampled || Math.abs(sys.ts - ts) > 1e-12 * ts) {
        throw new RangeError(`a discrete controller (ts = ${sys.ts} s) needs the loop sample time set to the same value`);
      }
    } else if (sys.isProper && !sys.isProper()) {
      throw new RangeError('an improper controller cannot be simulated; add a derivative filter');
    } else {
      sys = c2d(sys, ts, { method: sampled ? loop.discretization ?? 'tustin' : 'tustin' });
    }
    const d = toSS(sys);
    const n = d.nStates;
    let x = new Array(n).fill(0);
    const Cc = d.C[0];
    const Dc = d.D[0][0];
    return {
      kind: 'lti',
      step: (r, y) => {
        const e = r - y;
        let u = Dc * e;
        for (let i = 0; i < n; i++) u += Cc[i] * x[i];
        const nx = M.mulVec(d.A, x);
        for (let i = 0; i < n; i++) nx[i] += d.B[i][0] * e;
        x = nx;
        return u;
      },
      integral: () => 0,
    };
  }
  throw new RangeError(`unknown controller kind '${c.kind}'`);
}
