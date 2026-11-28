// Transfer functions G = N / D in s (continuous) or z (discrete).
//
// Coefficients are stored in descending powers and the denominator is
// normalized to be monic on construction, so two equal transfer functions
// written with different overall scaling compare equal. A sample time of 0
// means continuous time; a positive sample time means discrete time in
// positive powers of z.

import { Complex } from './complex.js';
import * as P from './poly.js';
import { roots, rootClusters } from './roots.js';

export class TransferFunction {
  /**
   * @param {number[]} num numerator, descending powers
   * @param {number[]} den denominator, descending powers
   * @param {{ts?: number, name?: string}} [opts]
   */
  constructor(num, den, opts = {}) {
    checkCoefficients(num, 'numerator');
    checkCoefficients(den, 'denominator');
    const n = P.trim(num);
    const d = P.trim(den);
    if (P.isZero(d)) throw new RangeError('the denominator is zero');
    const ts = opts.ts ?? 0;
    if (!(typeof ts === 'number' && Number.isFinite(ts) && ts >= 0)) {
      throw new RangeError('sample time must be zero (continuous) or a positive number of seconds');
    }
    const k = d[0];
    this.num = Object.freeze(P.isZero(n) ? [0] : n.map((c) => c / k));
    this.den = Object.freeze(d.map((c) => c / k));
    this.ts = ts;
    this.name = opts.name ?? '';
    this._poles = null;
    this._zeros = null;
  }

  get kind() {
    return 'tf';
  }

  get isDiscrete() {
    return this.ts > 0;
  }

  get variable() {
    return this.ts > 0 ? 'z' : 's';
  }

  /** Degree of the denominator. */
  get order() {
    return this.den.length - 1;
  }

  /** deg D - deg N (negative for improper transfer functions). */
  get relativeDegree() {
    return P.isZero(this.num) ? Infinity : this.den.length - this.num.length;
  }

  isProper() {
    return this.relativeDegree >= 0;
  }

  isStrictlyProper() {
    return this.relativeDegree > 0;
  }

  isZero() {
    return P.isZero(this.num);
  }

  /** Poles, sorted least stable first. */
  poles() {
    if (!this._poles) this._poles = Object.freeze(roots(this.den));
    return this._poles.slice();
  }

  zeros() {
    if (P.isZero(this.num)) return [];
    if (!this._zeros) this._zeros = Object.freeze(roots(this.num));
    return this._zeros.slice();
  }

  poleClusters() {
    return rootClusters(this.den);
  }

  /** Gain k in G = k * prod(s - z_i) / prod(s - p_i). */
  gain() {
    return this.num[0];
  }

  /** Value at s (or z), as a Complex. Poles give an infinite result. */
  evaluate(x) {
    x = Complex.from(x);
    const [nr, ni] = P.evalComplex(this.num, x.re, x.im);
    const [dr, di] = P.evalComplex(this.den, x.re, x.im);
    return new Complex(nr, ni).div(new Complex(dr, di));
  }

  /** Frequency response at w rad/s: G(j w), or G(e^(j w ts)) in discrete time. */
  freqAt(w) {
    if (this.ts > 0) return this.evaluate(Complex.polar(1, w * this.ts));
    return this.evaluate(new Complex(0, w));
  }

  /**
   * Steady-state gain: G(0) in continuous time, G(1) in discrete time.
   * Common factors at the evaluation point are cancelled first, so
   * s / (s (s + 2)) gives 0.5. A remaining pole there gives +/-Infinity.
   */
  dcGain() {
    const x = this.ts > 0 ? 1 : 0;
    let n = this.num.slice();
    let d = this.den.slice();
    if (P.isZero(n)) return 0;
    for (let guard = 0; guard < d.length; guard++) {
      const nv = P.evalReal(n, x);
      const dv = P.evalReal(d, x);
      const nz = Math.abs(nv) <= 1e-12 * sumAbs(n, x);
      const dz = Math.abs(dv) <= 1e-12 * sumAbs(d, x);
      if (!dz) return nz ? 0 : nv / dv;
      if (!nz) return nv >= 0 ? Infinity : -Infinity;
      n = P.divmod(n, [1, -x]).q;
      d = P.divmod(d, [1, -x]).q;
    }
    return NaN;
  }

  /**
   * Stability from the pole locations.
   * @returns {{stable: boolean, marginal: boolean, unstablePoles: number, boundaryPoles: number, repeatedBoundary: boolean}}
   */
  stability() {
    return classifyPoles(this.poleClusters(), this.ts > 0);
  }

  isStable() {
    return this.stability().stable;
  }

  scale(k) {
    return new TransferFunction(P.scale(this.num, k), this.den, { ts: this.ts, name: this.name });
  }

  negate() {
    return this.scale(-1);
  }

  withName(name) {
    return new TransferFunction(this.num, this.den, { ts: this.ts, name });
  }

  /**
   * Cancel pole and zero pairs that coincide within tol (relative to the
   * root size). Returns a new transfer function.
   */
  minreal(tol = 1e-8) {
    const zs = this.zeros();
    const ps = this.poles();
    const keepZ = [];
    const usedP = new Array(ps.length).fill(false);
    for (const z of zs) {
      let hit = -1;
      for (let j = 0; j < ps.length; j++) {
        if (usedP[j]) continue;
        if (z.sub(ps[j]).abs() <= tol * Math.max(1, z.abs())) {
          hit = j;
          break;
        }
      }
      if (hit >= 0) usedP[hit] = true;
      else keepZ.push(z);
    }
    const keepP = ps.filter((_, j) => !usedP[j]);
    if (keepZ.length === zs.length) return this;
    return TransferFunction.fromZpk(keepZ, keepP, this.gain(), { ts: this.ts, name: this.name });
  }

  equals(other, tol = 1e-9) {
    return (
      other instanceof TransferFunction &&
      other.ts === this.ts &&
      P.equal(this.num, other.num, tol) &&
      P.equal(this.den, other.den, tol)
    );
  }

  toJSON() {
    const out = { type: 'tf', num: [...this.num], den: [...this.den] };
    if (this.ts > 0) out.ts = this.ts;
    return out;
  }

  toString(digits = 6) {
    const v = this.variable;
    const n = P.toString(this.num, v, digits);
    const d = P.toString(this.den, v, digits);
    if (d === '1') return n;
    return `(${n}) / (${d})`;
  }

  /**
   * Build from zeros, poles and gain. Complex values may be given as
   * Complex, [re, im] or {re, im} and must come in conjugate pairs.
   */
  static fromZpk(zeros, poles, k, opts = {}) {
    if (!Number.isFinite(k)) throw new RangeError('gain must be a finite number');
    const num = P.scale(P.fromRoots(zeros), k);
    const den = P.fromRoots(poles);
    return new TransferFunction(num, den, opts);
  }

  static gain(k, opts = {}) {
    return new TransferFunction([k], [1], opts);
  }

  /** The transfer function s (or z), handy for building expressions. */
  static variable(ts = 0) {
    return new TransferFunction([1, 0], [1], { ts });
  }
}

function checkCoefficients(p, what) {
  if (!Array.isArray(p) || p.length === 0) throw new TypeError(`${what} must be a non-empty array of numbers`);
  for (const c of p) {
    if (typeof c !== 'number' || !Number.isFinite(c)) throw new TypeError(`${what} coefficients must be finite numbers`);
  }
}

function sumAbs(p, x) {
  let s = 0;
  let xp = 1;
  for (let i = p.length - 1; i >= 0; i--) {
    s += Math.abs(p[i]) * xp;
    xp *= Math.abs(x);
  }
  return Math.max(s, Number.MIN_VALUE);
}

/**
 * Shared stability classification for pole clusters.
 * Continuous: Re(p) < 0 is stable. Discrete: |p| < 1 is stable.
 * Poles within a small tolerance of the boundary count as on it. A simple
 * pole on the boundary is marginal; a repeated one is unstable.
 */
export function classifyPoles(clusters, discrete) {
  let unstable = 0;
  let boundary = 0;
  let repeatedBoundary = false;
  for (const c of clusters) {
    const r = c.root;
    const tol = 1e-9 * Math.max(1, r.abs()) + c.radius;
    const margin = discrete ? r.abs() - 1 : r.re;
    if (margin > tol) unstable += c.multiplicity;
    else if (margin >= -tol) {
      boundary += c.multiplicity;
      if (c.multiplicity > 1) repeatedBoundary = true;
    }
  }
  const stable = unstable === 0 && boundary === 0;
  const marginal = unstable === 0 && boundary > 0 && !repeatedBoundary;
  return { stable, marginal, unstablePoles: unstable, boundaryPoles: boundary, repeatedBoundary };
}
