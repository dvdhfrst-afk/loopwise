// Interconnections: series, parallel and feedback.
//
// Two transfer functions combine as transfer functions (polynomial algebra,
// no cancellation of common factors; call minreal() for that). If either
// side is state space, both are converted and the result is state space.
// Both sides must share a sample time; a static gain adopts the other's.

import * as M from './matrix.js';
import * as P from './poly.js';
import { StateSpace } from './ss.js';
import { TransferFunction } from './tf.js';
import { tf2ss } from './convert.js';

function isStatic(sys) {
  return sys instanceof TransferFunction ? sys.order === 0 && sys.num.length === 1 : sys.nStates === 0;
}

/** Shared sample time, or a RangeError explaining the mismatch. */
export function commonTs(a, b) {
  if (a.ts === b.ts) return a.ts;
  if (isStatic(a)) return b.ts;
  if (isStatic(b)) return a.ts;
  const fa = a.ts > 0 ? `discrete (ts = ${a.ts} s)` : 'continuous';
  const fb = b.ts > 0 ? `discrete (ts = ${b.ts} s)` : 'continuous';
  throw new RangeError(`cannot connect a ${fa} system with a ${fb} system`);
}

function asSS(sys, ts) {
  const s = sys instanceof StateSpace ? sys : tf2ss(sys);
  return s.ts === ts ? s : new StateSpace(s.A, s.B, s.C, s.D, { ts, name: s.name });
}

function siso(sys, op) {
  if (sys instanceof StateSpace && !sys.isSiso()) throw new RangeError(`${op} supports single-input single-output systems only`);
}

/** Wrap a plain number as a static gain. */
export function asSystem(x) {
  if (typeof x === 'number') return TransferFunction.gain(x);
  return x;
}

/**
 * a followed by b: the output of a drives b, so G = b * a.
 */
export function series(a, b) {
  a = asSystem(a);
  b = asSystem(b);
  siso(a, 'series');
  siso(b, 'series');
  const ts = commonTs(a, b);
  if (a instanceof TransferFunction && b instanceof TransferFunction) {
    return new TransferFunction(P.mul(a.num, b.num), P.mul(a.den, b.den), { ts });
  }
  const s1 = asSS(a, ts);
  const s2 = asSS(b, ts);
  // x = [x1; x2], u -> s1 -> s2 -> y
  const n1 = s1.nStates;
  const n = n1 + s2.nStates;
  const A = M.zeros(n, n);
  const B = M.zeros(n, 1);
  const C = [new Array(n).fill(0)];
  const d1 = s1.D[0][0];
  const d2 = s2.D[0][0];
  const C1 = s1.C[0];
  const C2 = s2.C[0];
  for (let i = 0; i < n1; i++) {
    for (let j = 0; j < n1; j++) A[i][j] = s1.A[i][j];
    B[i][0] = s1.B[i][0];
  }
  for (let i = 0; i < s2.nStates; i++) {
    for (let j = 0; j < n1; j++) A[n1 + i][j] = s2.B[i][0] * C1[j];
    for (let j = 0; j < s2.nStates; j++) A[n1 + i][n1 + j] = s2.A[i][j];
    B[n1 + i][0] = s2.B[i][0] * d1;
  }
  for (let j = 0; j < n1; j++) C[0][j] = d2 * C1[j];
  for (let j = 0; j < s2.nStates; j++) C[0][n1 + j] = C2[j];
  return new StateSpace(A, B, C, [[d2 * d1]], { ts });
}

/** a + b, both driven by the same input. */
export function parallel(a, b) {
  a = asSystem(a);
  b = asSystem(b);
  siso(a, 'parallel');
  siso(b, 'parallel');
  const ts = commonTs(a, b);
  if (a instanceof TransferFunction && b instanceof TransferFunction) {
    const num = P.add(P.mul(a.num, b.den), P.mul(b.num, a.den));
    return new TransferFunction(P.isZero(num) ? [0] : num, P.mul(a.den, b.den), { ts });
  }
  const s1 = asSS(a, ts);
  const s2 = asSS(b, ts);
  const n1 = s1.nStates;
  const n2 = s2.nStates;
  const n = n1 + n2;
  const A = M.zeros(n, n);
  const B = M.zeros(n, 1);
  const C = [new Array(n).fill(0)];
  for (let i = 0; i < n1; i++) {
    for (let j = 0; j < n1; j++) A[i][j] = s1.A[i][j];
    B[i][0] = s1.B[i][0];
    C[0][i] = s1.C[0][i];
  }
  for (let i = 0; i < n2; i++) {
    for (let j = 0; j < n2; j++) A[n1 + i][n1 + j] = s2.A[i][j];
    B[n1 + i][0] = s2.B[i][0];
    C[0][n1 + i] = s2.C[0][i];
  }
  return new StateSpace(A, B, C, [[s1.D[0][0] + s2.D[0][0]]], { ts });
}

/**
 * Closed loop of g with h in the return path.
 * sign = -1 (the default) is negative feedback: y = g (u - h y),
 * so the result is g / (1 + g h).
 * @param {*} g forward path
 * @param {*} [h] return path (default 1)
 * @param {number} [sign]
 */
export function feedback(g, h = 1, sign = -1) {
  g = asSystem(g);
  h = asSystem(h);
  if (sign !== 1 && sign !== -1) throw new RangeError('feedback sign must be -1 (negative) or +1 (positive)');
  siso(g, 'feedback');
  siso(h, 'feedback');
  const ts = commonTs(g, h);
  if (g instanceof TransferFunction && h instanceof TransferFunction) {
    const num = P.mul(g.num, h.den);
    const den = P.sub(P.mul(g.den, h.den), P.scale(P.mul(g.num, h.num), sign));
    if (P.isZero(den)) throw new RangeError('the closed loop is ill-posed (1 + G H is identically zero)');
    return new TransferFunction(P.isZero(num) ? [0] : num, den, { ts });
  }
  const s1 = asSS(g, ts);
  const s2 = asSS(h, ts);
  const n1 = s1.nStates;
  const n2 = s2.nStates;
  // u1 = u + sign y2, u2 = y1. Solve the algebraic loop through D1 and D2.
  const d1 = s1.D[0][0];
  const d2 = s2.D[0][0];
  const e = 1 - sign * d1 * d2;
  if (Math.abs(e) <= 1e-14) throw new RangeError('the closed loop is ill-posed (algebraic loop with 1 - D1 D2 = 0)');
  const k = 1 / e;
  // y1 = k (C1 x1 + sign D1 C2 x2 + D1 u)
  const C1 = s1.C[0] ?? [];
  const C2 = s2.C[0] ?? [];
  const yRow = [...C1.map((c) => k * c), ...C2.map((c) => k * sign * d1 * c)];
  const yD = k * d1;
  // u1 = u + sign (C2 x2 + D2 y1)
  const u1Row = new Array(n1 + n2).fill(0);
  for (let j = 0; j < n1 + n2; j++) u1Row[j] = sign * d2 * yRow[j] + (j >= n1 ? sign * C2[j - n1] : 0);
  const u1D = 1 + sign * d2 * yD;
  const n = n1 + n2;
  const A = M.zeros(n, n);
  const B = M.zeros(n, 1);
  for (let i = 0; i < n1; i++) {
    for (let j = 0; j < n1; j++) A[i][j] += s1.A[i][j];
    for (let j = 0; j < n; j++) A[i][j] += s1.B[i][0] * u1Row[j];
    B[i][0] = s1.B[i][0] * u1D;
  }
  for (let i = 0; i < n2; i++) {
    for (let j = 0; j < n2; j++) A[n1 + i][n1 + j] += s2.A[i][j];
    for (let j = 0; j < n; j++) A[n1 + i][j] += s2.B[i][0] * yRow[j];
    B[n1 + i][0] = s2.B[i][0] * yD;
  }
  return new StateSpace(A, B, [yRow], [[yD]], { ts });
}

/** Negated system. */
export function negate(sys) {
  sys = asSystem(sys);
  if (sys instanceof TransferFunction) return sys.negate();
  return new StateSpace(sys.A, sys.B, M.scale(sys.C, -1), M.scale(sys.D, -1), { ts: sys.ts, name: sys.name });
}

/** Product of several systems in signal order (first one first). */
export function chain(...systems) {
  let out = asSystem(systems[0]);
  for (let i = 1; i < systems.length; i++) out = series(out, systems[i]);
  return out;
}
