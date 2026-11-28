// Continuous to discrete conversion.
//
//   zoh      zero-order hold, exact for inputs that are constant between
//            samples. Computed from one matrix exponential of the augmented
//            matrix [[A, B], [0, 0]] * ts.
//   tustin   bilinear substitution s = c (z - 1) / (z + 1) with c = 2 / ts,
//            or c = w / tan(w ts / 2) when prewarped at w rad/s so the
//            discrete and continuous responses agree exactly at w.
//   forward  forward Euler, s = (z - 1) / ts
//   backward backward Euler, s = (z - 1) / (ts z)
//
// Transfer functions stay transfer functions and state space stays state
// space. zoh on a transfer function goes through a state-space realization.

import * as M from './matrix.js';
import * as P from './poly.js';
import { StateSpace } from './ss.js';
import { TransferFunction } from './tf.js';
import { ss2tf, tf2ss } from './convert.js';

export const METHODS = ['zoh', 'tustin', 'forward', 'backward'];

/**
 * @param {TransferFunction|StateSpace} sys continuous system
 * @param {number} ts sample time in seconds
 * @param {{method?: string, prewarp?: number}} [opts]
 */
export function c2d(sys, ts, opts = {}) {
  const method = opts.method ?? 'zoh';
  if (sys.ts > 0) throw new RangeError('the system is already discrete');
  if (!(Number.isFinite(ts) && ts > 0)) throw new RangeError('sample time must be a positive number of seconds');
  if (!METHODS.includes(method)) throw new RangeError(`unknown discretization '${method}' (use ${METHODS.join(', ')})`);
  if (opts.prewarp !== undefined && opts.prewarp !== null && method !== 'tustin') {
    throw new RangeError('prewarping applies to the tustin method only');
  }
  if (method === 'zoh') {
    if (sys instanceof TransferFunction) return ss2tf(zohSS(tf2ss(sys), ts)).withName(sys.name);
    return zohSS(sys, ts);
  }
  if (method === 'tustin') {
    const c = tustinConstant(ts, opts.prewarp);
    if (sys instanceof TransferFunction) return substituteTF(sys, ts, [c, -c, 1, 1]);
    return tustinSS(sys, ts, c);
  }
  const tf = sys instanceof TransferFunction ? sys : ss2tf(sys);
  const coeffs = method === 'forward' ? [1, -1, 0, ts] : [1, -1, ts, 0];
  const out = substituteTF(tf, ts, coeffs);
  return sys instanceof TransferFunction ? out : tf2ss(out);
}

/** The bilinear constant c in s = c (z - 1) / (z + 1). */
export function tustinConstant(ts, prewarp) {
  if (prewarp === undefined || prewarp === null || prewarp === 0) return 2 / ts;
  if (!(prewarp > 0 && prewarp < Math.PI / ts)) {
    throw new RangeError(`prewarp frequency must be between 0 and the Nyquist frequency pi/ts = ${(Math.PI / ts).toPrecision(6)} rad/s`);
  }
  return prewarp / Math.tan((prewarp * ts) / 2);
}

/**
 * Exact zero-order hold discretization of a state-space model.
 * expm([[A, B], [0, 0]] ts) = [[Ad, Bd], [0, I]].
 */
export function zohSS(ss, ts) {
  const { Ad, Bd } = zohMatrices(ss.A, ss.B, ts);
  return new StateSpace(Ad, Bd, ss.C, ss.D, { ts, name: ss.name });
}

/** Ad = e^(A ts) and Bd = integral of e^(A t) B over one sample. */
export function zohMatrices(A, B, ts) {
  const n = A.length;
  const m = B.length > 0 ? B[0].length : 0;
  if (n === 0) return { Ad: [], Bd: [] };
  const big = M.zeros(n + m, n + m);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) big[i][j] = A[i][j] * ts;
    for (let j = 0; j < m; j++) big[i][n + j] = B[i][j] * ts;
  }
  const E = M.expm(big);
  return { Ad: M.slice(E, 0, n, 0, n), Bd: M.slice(E, 0, n, n, n + m) };
}

/**
 * Tustin for state space with constant c:
 *   Ad = (I - A/c)^-1 (I + A/c),  Bd = (I - A/c)^-1 B (2/c),
 *   Cd = C (I - A/c)^-1,          Dd = D + C (I - A/c)^-1 B / c.
 */
function tustinSS(ss, ts, c) {
  const n = ss.nStates;
  if (n === 0) return new StateSpace([], [], ss.C, ss.D, { ts, name: ss.name });
  const Ac = M.scale(ss.A, 1 / c);
  const left = M.sub(M.eye(n), Ac);
  const F = M.lu(left);
  if (F.singular) throw new RangeError(`tustin: the system has a pole at s = ${c.toPrecision(6)}, which the substitution cannot map`);
  const Ad = M.luSolve(F, M.add(M.eye(n), Ac));
  const IB = M.luSolve(F, ss.B);
  const Bd = M.scale(IB, 2 / c);
  const Cd = M.transpose(M.luSolve(M.lu(M.transpose(left)), M.transpose(ss.C)));
  const Dd = M.add(ss.D, M.scale(M.mul(ss.C, IB), 1 / c));
  return new StateSpace(Ad, Bd, Cd, Dd, { ts, name: ss.name });
}

/**
 * Substitute s = (a z + b) / (c z + d) into a transfer function.
 * Both polynomials are multiplied by (c z + d)^n with n the larger degree,
 * so the result is a ratio of polynomials in z.
 */
export function substituteTF(tf, ts, [a, b, c, d]) {
  const n = Math.max(tf.num.length, tf.den.length) - 1;
  const num = P.mobius(tf.num, n, a, b, c, d);
  const den = P.mobius(tf.den, n, a, b, c, d);
  if (P.isZero(den)) throw new RangeError('discretization produced a zero denominator');
  return new TransferFunction(num, den, { ts, name: tf.name });
}

/** Map continuous poles to the z plane exactly: z = e^(p ts). */
export function mapPole(p, ts) {
  const r = Math.exp(p.re * ts);
  return { re: r * Math.cos(p.im * ts), im: r * Math.sin(p.im * ts) };
}
