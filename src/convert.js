// Conversions between transfer functions, state space and zero-pole-gain.

import * as M from './matrix.js';
import * as P from './poly.js';
import { StateSpace } from './ss.js';
import { TransferFunction } from './tf.js';

/**
 * State-space realization of a proper transfer function.
 *
 * 'controllable' (the default) is the controller canonical form: the first
 * row of A holds the negated denominator coefficients and B = e1.
 * 'observable' is its transpose (dual).
 *
 * @param {TransferFunction} tf
 * @param {{form?: 'controllable'|'observable'}} [opts]
 * @returns {StateSpace}
 */
export function tf2ss(tf, opts = {}) {
  const form = opts.form ?? 'controllable';
  if (!tf.isProper()) {
    throw new RangeError('an improper transfer function (more zeros than poles) has no state-space form');
  }
  const n = tf.order;
  const a = tf.den; // monic
  const b = new Array(n + 1).fill(0);
  for (let i = 0; i < tf.num.length; i++) b[n + 1 - tf.num.length + i] = tf.num[i];
  const d = b[0];
  // strictly proper remainder: b - d a, coefficients of s^(n-1) .. s^0
  const r = [];
  for (let i = 1; i <= n; i++) r.push(b[i] - d * a[i]);
  if (n === 0) return StateSpace.gain(d, { ts: tf.ts, name: tf.name });
  const A = M.zeros(n, n);
  for (let j = 0; j < n; j++) A[0][j] = -a[j + 1];
  for (let i = 1; i < n; i++) A[i][i - 1] = 1;
  const B = M.zeros(n, 1);
  B[0][0] = 1;
  const C = [r.slice()];
  const D = [[d]];
  if (form === 'controllable') return new StateSpace(A, B, C, D, { ts: tf.ts, name: tf.name });
  if (form === 'observable') {
    return new StateSpace(M.transpose(A), M.transpose(C), M.transpose(B), D, { ts: tf.ts, name: tf.name });
  }
  throw new RangeError(`unknown realization form '${form}' (use controllable or observable)`);
}

/**
 * Transfer function of one input-output channel of a state-space model.
 *
 * Uses det(sI - A + B C) = det(sI - A) (1 + C (sI - A)^-1 B), so the
 * numerator is charpoly(A - B C) - charpoly(A) + D charpoly(A). Both
 * characteristic polynomials come from balanced Hessenberg forms.
 * Leading numerator terms that cancel to rounding level are dropped.
 *
 * @param {StateSpace} ss
 * @param {{input?: number, output?: number}} [opts]
 * @returns {TransferFunction}
 */
export function ss2tf(ss, opts = {}) {
  const iu = opts.input ?? 0;
  const iy = opts.output ?? 0;
  const n = ss.nStates;
  const d = ss.D[iy][iu];
  if (n === 0) return TransferFunction.gain(d, { ts: ss.ts, name: ss.name });
  const den = M.charpoly(ss.A);
  const BC = M.zeros(n, n);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) BC[i][j] = ss.B[i][iu] * ss.C[iy][j];
  const shifted = M.charpoly(M.sub(ss.A, BC));
  const diff = shifted.map((c, i) => c - den[i]); // C adj(sI-A) B, degree <= n-1
  // The s^n terms cancel exactly; clean up rounding in the rest relative to
  // the size of the terms that were subtracted.
  const ref = diff.map((_, i) => Math.max(Math.abs(shifted[i]), Math.abs(den[i])));
  const cleaned = diff.map((c, i) => (Math.abs(c) <= 64 * Number.EPSILON * ref[i] * n ? 0 : c));
  cleaned[0] = 0;
  const num = P.add(P.trim(cleaned), P.scale(den, d));
  return new TransferFunction(P.isZero(num) ? [0] : num, den, { ts: ss.ts, name: ss.name });
}

/** Any linear system to a transfer function. */
export function toTF(sys, opts) {
  if (sys instanceof TransferFunction) return sys;
  if (sys instanceof StateSpace) return ss2tf(sys, opts);
  throw new TypeError('expected a transfer function or state-space system');
}

/** Any linear system to state space. */
export function toSS(sys, opts) {
  if (sys instanceof StateSpace) return sys;
  if (sys instanceof TransferFunction) return tf2ss(sys, opts);
  throw new TypeError('expected a transfer function or state-space system');
}

/**
 * Zero-pole-gain data: G = k prod(s - z) / prod(s - p).
 * @returns {{zeros: import('./complex.js').Complex[], poles: import('./complex.js').Complex[], gain: number, ts: number}}
 */
export function toZpk(sys) {
  const tf = toTF(sys);
  return { zeros: tf.zeros(), poles: tf.poles(), gain: tf.gain(), ts: tf.ts };
}

/** Plain JSON description of a system in the requested form. */
export function describe(sys, form = 'tf') {
  if (form === 'tf') return toTF(sys).toJSON();
  if (form === 'ss') return toSS(sys).toJSON();
  if (form === 'zpk') {
    const z = toZpk(sys);
    const out = {
      type: 'zpk',
      zeros: z.zeros.map((c) => c.toJSON()),
      poles: z.poles.map((c) => c.toJSON()),
      gain: z.gain,
    };
    if (z.ts > 0) out.ts = z.ts;
    return out;
  }
  throw new RangeError(`unknown form '${form}' (use tf, ss or zpk)`);
}
