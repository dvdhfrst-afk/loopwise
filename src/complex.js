// Complex numbers.
//
// Values are immutable. Every operation returns a new Complex. The hot loops
// in the frequency response code work on raw re/im pairs instead (see
// poly.js evalComplex) so this class does not need to be fast, only correct.

export class Complex {
  /**
   * @param {number} re
   * @param {number} [im]
   */
  constructor(re = 0, im = 0) {
    this.re = re;
    this.im = im;
  }

  /** Coerce a number, a Complex, an [re, im] pair or an {re, im} object. */
  static from(x) {
    if (x instanceof Complex) return x;
    if (typeof x === 'number') return new Complex(x, 0);
    if (Array.isArray(x)) return new Complex(Number(x[0]), Number(x[1] ?? 0));
    if (x && typeof x === 'object') return new Complex(Number(x.re), Number(x.im ?? 0));
    throw new TypeError(`cannot convert ${String(x)} to a complex number`);
  }

  static polar(r, theta) {
    return new Complex(r * Math.cos(theta), r * Math.sin(theta));
  }

  add(b) {
    b = Complex.from(b);
    return new Complex(this.re + b.re, this.im + b.im);
  }

  sub(b) {
    b = Complex.from(b);
    return new Complex(this.re - b.re, this.im - b.im);
  }

  mul(b) {
    b = Complex.from(b);
    return new Complex(this.re * b.re - this.im * b.im, this.re * b.im + this.im * b.re);
  }

  /** Division by Smith's method, which avoids overflow in |b|^2. */
  div(b) {
    b = Complex.from(b);
    const [re, im] = cdiv(this.re, this.im, b.re, b.im);
    return new Complex(re, im);
  }

  scale(k) {
    return new Complex(this.re * k, this.im * k);
  }

  neg() {
    return new Complex(-this.re, -this.im);
  }

  conj() {
    return new Complex(this.re, -this.im);
  }

  inv() {
    return ONE.div(this);
  }

  abs() {
    return Math.hypot(this.re, this.im);
  }

  abs2() {
    return this.re * this.re + this.im * this.im;
  }

  arg() {
    return Math.atan2(this.im, this.re);
  }

  exp() {
    const r = Math.exp(this.re);
    return new Complex(r * Math.cos(this.im), r * Math.sin(this.im));
  }

  log() {
    return new Complex(Math.log(this.abs()), this.arg());
  }

  /** Principal square root, computed without cancellation. */
  sqrt() {
    const [re, im] = csqrt(this.re, this.im);
    return new Complex(re, im);
  }

  /** Integer power by repeated squaring. */
  powi(n) {
    if (!Number.isInteger(n)) throw new RangeError('powi needs an integer exponent');
    let base = n < 0 ? this.inv() : this;
    let e = Math.abs(n);
    let out = ONE;
    while (e > 0) {
      if (e & 1) out = out.mul(base);
      base = base.mul(base);
      e >>= 1;
    }
    return out;
  }

  isReal(tol = 0) {
    return Math.abs(this.im) <= tol * Math.max(1, Math.abs(this.re));
  }

  isFinite() {
    return Number.isFinite(this.re) && Number.isFinite(this.im);
  }

  equals(b, tol = 0) {
    b = Complex.from(b);
    return Math.hypot(this.re - b.re, this.im - b.im) <= tol;
  }

  toJSON() {
    return this.im === 0 ? this.re : [this.re, this.im];
  }

  toString(digits = 6) {
    const f = (x) => Number(x.toPrecision(digits)).toString();
    if (this.im === 0) return f(this.re);
    const sign = this.im < 0 ? '-' : '+';
    return `${f(this.re)} ${sign} ${f(Math.abs(this.im))}j`;
  }
}

export const ZERO = new Complex(0, 0);
export const ONE = new Complex(1, 0);
export const I = new Complex(0, 1);

/** Smith's complex division on raw parts. Returns [re, im]. */
export function cdiv(ar, ai, br, bi) {
  if (br === 0 && bi === 0) {
    if (ar === 0 && ai === 0) return [NaN, NaN];
    return [ar === 0 ? 0 : Math.sign(ar) * Infinity, ai === 0 ? 0 : Math.sign(ai) * Infinity];
  }
  if (Math.abs(br) >= Math.abs(bi)) {
    const r = bi / br;
    const d = br + bi * r;
    return [(ar + ai * r) / d, (ai - ar * r) / d];
  }
  const r = br / bi;
  const d = br * r + bi;
  return [(ar * r + ai) / d, (ai * r - ar) / d];
}

/** Principal square root on raw parts. Returns [re, im]. */
export function csqrt(re, im) {
  if (re === 0 && im === 0) return [0, 0];
  const m = Math.hypot(re, im);
  if (re >= 0) {
    const t = Math.sqrt((m + re) / 2);
    return [t, im / (2 * t)];
  }
  const t = Math.sqrt((m - re) / 2);
  return [Math.abs(im) / (2 * t), im < 0 ? -t : t];
}

/**
 * Sort key for roots: real part descending (least stable first), then
 * imaginary part descending, so conjugate pairs sit together with the
 * positive imaginary part first.
 */
export function compareRoots(a, b) {
  if (a.re !== b.re) return b.re - a.re;
  return b.im - a.im;
}
