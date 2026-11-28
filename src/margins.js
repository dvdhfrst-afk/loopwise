// Stability margins and bandwidth.
//
// Crossover frequencies are found exactly as polynomial roots instead of by
// scanning a grid, so no crossover is missed between grid points:
//
//   gain crossover   |N(jw)|^2 - |D(jw)|^2 = 0, a polynomial in x = w^2
//   phase crossover  Im(N(jw) D(-jw)) = 0 with Re L(jw) < 0, an odd
//                    polynomial in w, so a polynomial in x after dividing by w
//
// Discrete loops are first mapped to the w-plane with z = (1 + v) / (1 - v).
// On the unit circle v = j tan(w ts / 2), so the same root finding applies
// and each root maps back to w = 2 atan(v) / ts. The Nyquist frequency
// corresponds to v = infinity.

import { Complex } from './complex.js';
import * as P from './poly.js';
import { roots } from './roots.js';
import { toTF } from './convert.js';
import { TransferFunction } from './tf.js';
import { phaseAt } from './freq.js';

/** Positive real roots of a polynomial in x, as frequencies w = sqrt(x). */
function positiveFrequencies(px) {
  const t = P.trim(px);
  if (t.length <= 1) return [];
  const out = [];
  for (const r of roots(t)) {
    const tol = 1e-7 * Math.max(1, r.abs());
    if (Math.abs(r.im) > tol) continue;
    if (r.re > 0) out.push(Math.sqrt(r.re));
  }
  out.sort((a, b) => a - b);
  // repeated roots (tangencies) appear once
  const uniq = [];
  for (const w of out) if (!uniq.length || w > uniq[uniq.length - 1] * (1 + 1e-9)) uniq.push(w);
  return uniq;
}

/** Odd polynomial in w (descending) divided by w, as a polynomial in x = w^2. */
function oddToX(pw) {
  const n = pw.length - 1;
  const out = [];
  for (let i = 0; i <= n; i++) {
    const k = n - i;
    if (k % 2 === 1) out.push(pw[i]);
  }
  return P.trim(out.length ? out : [0]);
}

/**
 * Work on a continuous-time pair (num, den), possibly the w-plane image of
 * a discrete loop. Returns crossover frequencies in the working variable.
 */
function crossovers(num, den) {
  // Gain: |N|^2 - |D|^2 in x
  const g = P.sub(P.magSquared(num), P.magSquared(den));
  const allPass = P.isZero(P.trim(g, 1e-13));
  const gain = allPass ? [] : positiveFrequencies(g);
  // Phase: Im(N(jw) D(-jw))
  const n = den.length - 1;
  const dm = den.map((c, i) => ((n - i) % 2 === 0 ? c : -c)); // D(-s)
  const q = P.mul(num, dm);
  const { re, im } = P.imagAxis(q);
  const phase = [];
  for (const w of positiveFrequencies(oddToX(im))) {
    // keep only crossings of the negative real axis
    const r = P.evalReal(re, w);
    if (r < 0) phase.push(w);
  }
  return { gain, phase, allPass };
}

/**
 * Gain and phase margins of the loop transfer function L (negative
 * feedback assumed).
 *
 * The reported gain margin is the one closest to 0 dB across all phase
 * crossovers (a margin below 1, negative in dB, means the loop goes unstable
 * if the gain is reduced by that factor). The reported phase margin is the
 * smallest across all gain crossovers. Both lists are returned in full.
 *
 * @param {*} L loop transfer function
 * @returns {{gainMargin: number, gainMarginDb: number, phaseCrossover: number,
 *            phaseMargin: number, gainCrossover: number,
 *            gainMargins: {w: number, margin: number, marginDb: number}[],
 *            phaseMargins: {w: number, margin: number}[],
 *            closedLoopStable: boolean, closedLoopPoles: Complex[], allPass: boolean}}
 */
export function margins(L) {
  const tf = toTF(L);
  const ts = tf.ts;
  let num = tf.num.slice();
  let den = tf.den.slice();
  let toW = (v) => v;
  if (ts > 0) {
    const n = Math.max(num.length, den.length) - 1;
    num = P.mobius(num, n, 1, 1, -1, 1);
    den = P.mobius(den, n, 1, 1, -1, 1);
    toW = (v) => (2 * Math.atan(v)) / ts;
  }
  const { gain, phase, allPass } = crossovers(num, den);

  const phaseList = [];
  for (const v of phase) {
    const w = toW(v);
    const m = 1 / tf.freqAt(w).abs();
    phaseList.push({ w, margin: m, marginDb: 20 * Math.log10(m) });
  }
  // Crossings at w = 0 and at the top of the range (infinity, or Nyquist
  // for discrete loops) are not polynomial roots; test them directly.
  const dc = tf.dcGain();
  if (Number.isFinite(dc) && dc < 0) phaseList.unshift({ w: 0, margin: -1 / dc, marginDb: 20 * Math.log10(-1 / dc) });
  const topValue = ts > 0 ? tf.evaluate(new Complex(-1, 0)) : highFrequencyValue(tf);
  if (topValue && Number.isFinite(topValue.re) && topValue.re < 0 && Math.abs(topValue.im) <= 1e-12 * Math.abs(topValue.re)) {
    const w = ts > 0 ? Math.PI / ts : Infinity;
    const m = -1 / topValue.re;
    if (!phaseList.some((p) => p.w === w)) phaseList.push({ w, margin: m, marginDb: 20 * Math.log10(m) });
  }

  const gainList = [];
  for (const v of gain) {
    const w = toW(v);
    let pm = phaseAt(tf, w) + 180;
    pm -= 360 * Math.round(pm / 360);
    if (pm === -180) pm = 180;
    gainList.push({ w, margin: pm });
  }

  let gm = { w: NaN, margin: Infinity, marginDb: Infinity };
  for (const p of phaseList) if (Math.abs(p.marginDb) < Math.abs(gm.marginDb)) gm = p;
  let pmPick = { w: NaN, margin: Infinity };
  for (const g of gainList) if (g.margin < pmPick.margin) pmPick = g;

  const clDen = P.add(tf.den, tf.num);
  const clPoles = P.trim(clDen).length > 1 ? roots(clDen) : [];
  const closed = new TransferFunction([1], P.isZero(clDen) ? [1] : clDen, { ts });
  const stab = P.isZero(clDen) ? { stable: false } : closed.stability();

  return {
    gainMargin: gm.margin,
    gainMarginDb: gm.marginDb,
    phaseCrossover: gm.w,
    phaseMargin: pmPick.margin,
    gainCrossover: pmPick.w,
    gainMargins: phaseList,
    phaseMargins: gainList,
    closedLoopStable: stab.stable,
    closedLoopPoles: clPoles,
    allPass,
  };
}

/** L(j w) as w -> infinity for a proper transfer function. */
function highFrequencyValue(tf) {
  if (tf.relativeDegree > 0) return new Complex(0, 0);
  if (tf.relativeDegree === 0) return new Complex(tf.num[0], 0);
  return null;
}

/** Half power, 20 log10(1/sqrt(2)) = -3.0103 dB. */
export const HALF_POWER_DB = -20 * Math.log10(Math.SQRT2);

/**
 * Bandwidth: the first frequency where |G| falls to 1/sqrt(2) of its DC
 * value (the half-power point, -3.01 dB), or to dropDb below DC if given.
 * NaN when the DC gain is zero or infinite, Infinity when the gain never
 * falls that far.
 */
export function bandwidth(sys, dropDb = HALF_POWER_DB) {
  const tf = toTF(sys);
  const dc = tf.dcGain();
  if (!Number.isFinite(dc) || dc === 0) return NaN;
  const level = dc * dc * 10 ** (dropDb / 10);
  let num = tf.num.slice();
  let den = tf.den.slice();
  let toW = (v) => v;
  if (tf.ts > 0) {
    const n = Math.max(num.length, den.length) - 1;
    num = P.mobius(num, n, 1, 1, -1, 1);
    den = P.mobius(den, n, 1, 1, -1, 1);
    toW = (v) => (2 * Math.atan(v)) / tf.ts;
  }
  const f = P.sub(P.magSquared(num), P.scale(P.magSquared(den), level));
  const ws = positiveFrequencies(f);
  if (ws.length === 0) return Infinity;
  return toW(ws[0]);
}
