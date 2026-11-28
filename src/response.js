// Time responses of linear systems.
//
// Continuous systems are converted to state space and stepped with the
// exact zero-order-hold transition over one output interval, so a step
// response is exact at every sample (no integration error), however coarse
// the grid. Impulse responses use the same transition matrix on the free
// response from x(0+) = B. Discrete systems are stepped sample by sample.

import * as M from './matrix.js';
import { toSS } from './convert.js';
import { zohMatrices } from './discretize.js';
import { stepMetrics } from './metrics.js';

const DEFAULT_POINTS = 1001;
const MAX_DISCRETE_SAMPLES = 200000;

/**
 * A sensible final time that shows the transient.
 * Stable: about 7 time constants of the slowest pole, at least two periods
 * of the slowest visible oscillation (damping ratio under 0.7; a heavily
 * damped pair barely rings and its period can be far longer than its
 * decay). Otherwise: based on the fastest pole.
 */
export function defaultFinalTime(sys) {
  const ts = sys.ts;
  const poles = sys.poles();
  const rates = [];
  const freqs = [];
  let unstable = false;
  for (const p of poles) {
    let sigma;
    let wd;
    if (ts > 0) {
      const r = p.abs();
      if (r === 0) continue; // deadbeat pole, gone after one sample
      sigma = -Math.log(r) / ts;
      wd = Math.abs(Math.atan2(p.im, p.re)) / ts;
    } else {
      sigma = -p.re;
      wd = Math.abs(p.im);
    }
    if (sigma <= 1e-9 * Math.max(1, Math.hypot(sigma, wd))) unstable = true;
    else rates.push(sigma);
    if (wd > 0 && sigma < 0.7 * Math.hypot(sigma, wd)) freqs.push(wd);
  }
  let tf;
  if (!unstable && rates.length) {
    const slow = Math.min(...rates);
    tf = 7 / slow;
    if (freqs.length) tf = Math.max(tf, (2 * 2 * Math.PI) / Math.min(...freqs));
  } else {
    const all = poles.map((p) => (ts > 0 ? Math.abs(Math.log(Math.max(p.abs(), 1e-300))) / ts : p.abs())).filter((v) => v > 0);
    tf = all.length ? 10 / Math.max(...all) : 10;
  }
  if (ts > 0) {
    tf = Math.max(tf, 20 * ts);
    tf = Math.min(tf, ts * (MAX_DISCRETE_SAMPLES - 1));
    return Math.ceil(tf / ts) * ts;
  }
  return niceCeil(tf);
}

/** Round up to 1, 2 or 5 times a power of ten. */
export function niceCeil(x) {
  if (!(x > 0) || !Number.isFinite(x)) return 10;
  const e = Math.floor(Math.log10(x));
  const base = 10 ** e;
  for (const m of [1, 2, 5, 10]) if (m * base >= x * (1 - 1e-12)) return m * base;
  return 10 * base;
}

function buildGrid(sys, opts) {
  const ts = sys.ts;
  const tFinal = opts.tFinal ?? defaultFinalTime(sys);
  if (!(tFinal > 0) || !Number.isFinite(tFinal)) throw new RangeError('final time must be a positive number of seconds');
  if (ts > 0) {
    const n = Math.floor(tFinal / ts + 1e-9) + 1;
    if (n > MAX_DISCRETE_SAMPLES) throw new RangeError(`too many samples (${n}); shorten the final time`);
    const t = new Float64Array(n);
    for (let k = 0; k < n; k++) t[k] = k * ts;
    return { t, dt: ts };
  }
  const points = opts.points ?? DEFAULT_POINTS;
  if (!(Number.isInteger(points) && points >= 2 && points <= 1e6)) throw new RangeError('points must be an integer from 2 to 1000000');
  const t = new Float64Array(points);
  const dt = tFinal / (points - 1);
  for (let k = 0; k < points; k++) t[k] = k * dt;
  t[points - 1] = tFinal;
  return { t, dt };
}

/**
 * Step response y(t) for a step of the given amplitude at t = 0.
 * @param {import('./tf.js').TransferFunction|import('./ss.js').StateSpace} sys
 * @param {{tFinal?: number, points?: number, amplitude?: number}} [opts]
 * @returns {{t: Float64Array, y: Float64Array, dt: number, discrete: boolean}}
 */
export function step(sys, opts = {}) {
  const ss = toSS(sys);
  const amp = opts.amplitude ?? 1;
  const { t, dt } = buildGrid(sys, opts);
  const n = ss.nStates;
  const y = new Float64Array(t.length);
  const C = ss.C[0];
  const D = ss.D[0][0];
  if (n === 0) {
    y.fill(D * amp);
    return { t, y, dt, discrete: ss.ts > 0 };
  }
  const { Ad, Bd } = ss.ts > 0 ? { Ad: ss.A, Bd: ss.B } : zohMatrices(ss.A, ss.B, dt);
  let x = new Array(n).fill(0);
  const b = Bd.map((r) => r[0] * amp);
  for (let k = 0; k < t.length; k++) {
    let v = D * amp;
    for (let i = 0; i < n; i++) v += C[i] * x[i];
    y[k] = v;
    const nx = M.mulVec(Ad, x);
    for (let i = 0; i < n; i++) nx[i] += b[i];
    x = nx;
  }
  return { t, y, dt, discrete: ss.ts > 0 };
}

/**
 * Impulse response. Continuous: y(t) = C e^(A t) B for t > 0; a direct
 * feedthrough D adds D times a Dirac impulse at t = 0, which cannot be
 * sampled and is reported separately as `directTerm`. Discrete: response to
 * a unit pulse at k = 0 (so y[0] = D).
 */
export function impulse(sys, opts = {}) {
  const ss = toSS(sys);
  const amp = opts.amplitude ?? 1;
  const { t, dt } = buildGrid(sys, opts);
  const n = ss.nStates;
  const y = new Float64Array(t.length);
  const C = ss.C[0];
  const D = ss.D[0][0];
  const discrete = ss.ts > 0;
  if (n === 0) {
    if (discrete) y[0] = D * amp;
    return { t, y, dt, discrete, directTerm: discrete ? 0 : D * amp };
  }
  if (discrete) {
    let x = ss.B.map((r) => r[0] * amp);
    y[0] = D * amp;
    for (let k = 1; k < t.length; k++) {
      let v = 0;
      for (let i = 0; i < n; i++) v += C[i] * x[i];
      y[k] = v;
      x = M.mulVec(ss.A, x);
    }
    return { t, y, dt, discrete, directTerm: 0 };
  }
  const { Ad } = zohMatrices(ss.A, ss.B, dt);
  let x = ss.B.map((r) => r[0] * amp);
  for (let k = 0; k < t.length; k++) {
    let v = 0;
    for (let i = 0; i < n; i++) v += C[i] * x[i];
    y[k] = v;
    x = M.mulVec(Ad, x);
  }
  return { t, y, dt, discrete, directTerm: D * amp };
}

/**
 * Response to an arbitrary input sequence u[k] held constant over each
 * interval [t_k, t_k+1) (zero-order hold). For discrete systems, u[k] is the
 * input at sample k and dt must equal the sample time.
 * @param {*} sys
 * @param {ArrayLike<number>} u
 * @param {{dt: number, x0?: number[]}} opts
 */
export function lsim(sys, u, opts) {
  const ss = toSS(sys);
  const dt = opts.dt ?? ss.ts;
  if (!(dt > 0)) throw new RangeError('lsim needs a positive time step');
  if (ss.ts > 0 && Math.abs(dt - ss.ts) > 1e-12 * ss.ts) throw new RangeError('for a discrete system the time step must equal its sample time');
  const n = ss.nStates;
  const C = ss.C[0];
  const D = ss.D[0][0];
  const { Ad, Bd } = ss.ts > 0 || n === 0 ? { Ad: ss.A, Bd: ss.B } : zohMatrices(ss.A, ss.B, dt);
  let x = opts.x0 ? opts.x0.slice() : new Array(n).fill(0);
  if (x.length !== n) throw new RangeError(`initial state must have ${n} entries`);
  const y = new Float64Array(u.length);
  const t = new Float64Array(u.length);
  for (let k = 0; k < u.length; k++) {
    t[k] = k * dt;
    let v = D * u[k];
    for (let i = 0; i < n; i++) v += C[i] * x[i];
    y[k] = v;
    if (n > 0) {
      const nx = M.mulVec(Ad, x);
      for (let i = 0; i < n; i++) nx[i] += Bd[i][0] * u[k];
      x = nx;
    }
  }
  return { t, y };
}

/**
 * Exact evaluator of a continuous step response and its slope at any time,
 * used to refine metrics between samples.
 *   y(t)  = C G(t) + D,  G(t) = integral of e^(A s) B over [0, t]
 *   y'(t) = C e^(A t) B
 */
export function exactStepEvaluator(sys, amplitude = 1) {
  const ss = toSS(sys);
  if (ss.ts > 0) return null;
  const n = ss.nStates;
  const C = ss.C[0];
  const D = ss.D[0][0];
  return {
    value(t) {
      if (n === 0 || t <= 0) return t < 0 ? 0 : D * amplitude;
      const { Bd } = zohMatrices(ss.A, ss.B, t);
      let v = D;
      for (let i = 0; i < n; i++) v += C[i] * Bd[i][0];
      return v * amplitude;
    },
    slope(t) {
      if (n === 0) return 0;
      const E = M.expm(M.scale(ss.A, t));
      const eb = M.mulVec(E, ss.B.map((r) => r[0]));
      let v = 0;
      for (let i = 0; i < n; i++) v += C[i] * eb[i];
      return v * amplitude;
    },
  };
}

/**
 * Step response plus its metrics. The steady-state value is the DC gain
 * when the system is stable; otherwise the metrics that need it are NaN.
 * @returns {{t: Float64Array, y: Float64Array, metrics: object, stable: boolean, final: number}}
 */
export function stepInfo(sys, opts = {}) {
  const amp = opts.amplitude ?? 1;
  const res = step(sys, opts);
  const stab = sys.stability();
  let final = NaN;
  if (stab.stable) final = sys.dcGain() * amp;
  const refine = !res.discrete && stab.stable ? exactStepEvaluator(sys, amp) : null;
  const metrics = stepMetrics(res.t, res.y, {
    final: Number.isFinite(final) ? final : NaN,
    initial: 0,
    riseLimits: opts.riseLimits,
    settleBand: opts.settleBand,
    interpolate: !res.discrete,
    refine,
  });
  metrics.stable = stab.stable;
  metrics.steadyState = final;
  if (opts.reference !== undefined) metrics.steadyStateError = opts.reference - final;
  return { ...res, metrics, stable: stab.stable, final };
}
