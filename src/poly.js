// Polynomials with real coefficients.
//
// A polynomial is a plain array of numbers in DESCENDING powers, the same
// convention as the project files: [1, 3, 2] is s^2 + 3 s + 2. The zero
// polynomial is [0]. Functions never mutate their arguments.

import { Complex } from './complex.js';

/** Largest coefficient magnitude. */
export function maxAbs(p) {
  let m = 0;
  for (const c of p) m = Math.max(m, Math.abs(c));
  return m;
}

/**
 * Remove leading coefficients that are zero, or at most tol times the
 * largest coefficient. The result always has at least one entry.
 */
export function trim(p, tol = 0) {
  const lim = tol > 0 ? tol * maxAbs(p) : 0;
  let i = 0;
  while (i < p.length - 1 && Math.abs(p[i]) <= lim) i++;
  const out = p.slice(i);
  if (out.length === 0) return [0];
  if (out.length === 1 && Math.abs(out[0]) <= lim) return [0];
  return out;
}

export function isZero(p) {
  for (const c of p) if (c !== 0) return false;
  return true;
}

/** Degree after trimming exact leading zeros. The zero polynomial has degree 0. */
export function degree(p) {
  return trim(p).length - 1;
}

/** Leading (highest power) coefficient. */
export function lead(p) {
  return trim(p)[0];
}

export function constant(c) {
  return [c];
}

export function add(a, b) {
  const n = Math.max(a.length, b.length);
  const out = new Array(n).fill(0);
  for (let i = 0; i < a.length; i++) out[n - a.length + i] += a[i];
  for (let i = 0; i < b.length; i++) out[n - b.length + i] += b[i];
  return trim(out);
}

export function sub(a, b) {
  return add(a, scale(b, -1));
}

export function scale(p, k) {
  return p.map((c) => c * k);
}

/** Product (coefficient convolution). */
export function mul(a, b) {
  if (isZero(a) || isZero(b)) return [0];
  const out = new Array(a.length + b.length - 1).fill(0);
  for (let i = 0; i < a.length; i++) {
    if (a[i] === 0) continue;
    for (let j = 0; j < b.length; j++) out[i + j] += a[i] * b[j];
  }
  return trim(out);
}

export function pow(p, n) {
  if (!Number.isInteger(n) || n < 0) throw new RangeError('polynomial power must be a non-negative integer');
  let out = [1];
  let base = p;
  let e = n;
  while (e > 0) {
    if (e & 1) out = mul(out, base);
    base = mul(base, base);
    e >>= 1;
  }
  return out;
}

/**
 * Long division a = q b + r with deg r < deg b.
 * @returns {{q: number[], r: number[]}}
 */
export function divmod(a, b) {
  const bt = trim(b);
  if (isZero(bt)) throw new RangeError('polynomial division by zero');
  const r = trim(a).slice();
  const nb = bt.length;
  if (r.length < nb) return { q: [0], r: trim(r) };
  const q = new Array(r.length - nb + 1).fill(0);
  for (let i = 0; i < q.length; i++) {
    const c = r[i] / bt[0];
    q[i] = c;
    if (c === 0) continue;
    for (let j = 0; j < nb; j++) r[i + j] -= c * bt[j];
  }
  return { q: trim(q), r: trim(r.slice(q.length)) };
}

export function deriv(p) {
  const n = p.length - 1;
  if (n <= 0) return [0];
  const out = new Array(n);
  for (let i = 0; i < n; i++) out[i] = p[i] * (n - i);
  return trim(out);
}

/** Horner evaluation at a real point. */
export function evalReal(p, x) {
  let y = 0;
  for (const c of p) y = y * x + c;
  return y;
}

/** Horner evaluation at a complex point on raw parts. Returns [re, im]. */
export function evalComplex(p, xr, xi) {
  let yr = 0;
  let yi = 0;
  for (const c of p) {
    const t = yr * xr - yi * xi + c;
    yi = yr * xi + yi * xr;
    yr = t;
  }
  return [yr, yi];
}

/** Horner evaluation at a Complex, returning a Complex. */
export function evalAt(p, z) {
  z = Complex.from(z);
  const [re, im] = evalComplex(p, z.re, z.im);
  return new Complex(re, im);
}

/** Divide through so the leading coefficient is 1. */
export function monic(p) {
  const t = trim(p);
  if (isZero(t)) return t;
  return t.map((c) => c / t[0]);
}

export function equal(a, b, tol = 0) {
  const ta = trim(a);
  const tb = trim(b);
  const n = Math.max(ta.length, tb.length);
  const scaleRef = Math.max(maxAbs(ta), maxAbs(tb), tol > 0 ? 0 : 1);
  for (let i = 0; i < n; i++) {
    const x = ta[ta.length - n + i] ?? 0;
    const y = tb[tb.length - n + i] ?? 0;
    if (Math.abs(x - y) > tol * scaleRef) return false;
  }
  return true;
}

/**
 * Build the real polynomial with the given roots (leading coefficient 1).
 * Complex roots must come in conjugate pairs; each pair becomes the real
 * quadratic s^2 - 2 Re(z) s + |z|^2 so the result is exactly real.
 * @param {Array<Complex|number|number[]>} roots
 * @param {number} [tol] relative tolerance for matching conjugates
 */
export function fromRoots(roots, tol = 1e-9) {
  const rs = roots.map((r) => Complex.from(r));
  const upper = [];
  const lower = [];
  let out = [1];
  for (const r of rs) {
    if (r.im === 0) out = mul(out, [1, -r.re]);
    else if (r.im > 0) upper.push(r);
    else lower.push(r);
  }
  if (upper.length !== lower.length) {
    throw new RangeError('complex roots must come in conjugate pairs');
  }
  const used = new Array(lower.length).fill(false);
  for (const u of upper) {
    let best = -1;
    let bestDist = Infinity;
    for (let j = 0; j < lower.length; j++) {
      if (used[j]) continue;
      const d = Math.hypot(u.re - lower[j].re, u.im + lower[j].im);
      if (d < bestDist) {
        bestDist = d;
        best = j;
      }
    }
    if (best < 0 || bestDist > tol * Math.max(1, u.abs())) {
      throw new RangeError(`root ${u.toString()} has no matching conjugate`);
    }
    used[best] = true;
    const re = (u.re + lower[best].re) / 2;
    const im = (u.im - lower[best].im) / 2;
    out = mul(out, [1, -2 * re, re * re + im * im]);
  }
  return out;
}

/**
 * Split p(j w) into real and imaginary polynomials in w:
 * p(j w) = R(w) + j I(w), both with real coefficients (descending in w).
 */
export function imagAxis(p) {
  const n = p.length - 1;
  const re = new Array(n + 1).fill(0);
  const im = new Array(n + 1).fill(0);
  for (let i = 0; i <= n; i++) {
    const k = n - i; // power of s
    const c = p[i];
    switch (k % 4) {
      case 0: re[i] = c; break; // j^0 = 1
      case 1: im[i] = c; break; // j^1 = j
      case 2: re[i] = -c; break; // j^2 = -1
      default: im[i] = -c; break; // j^3 = -j
    }
  }
  return { re: trim(re), im: trim(im) };
}

/**
 * |p(j w)|^2 as a polynomial in x = w^2 (descending in x).
 * Uses p(s) p(-s), which is even in s, then s^2 = -x.
 */
export function magSquared(p) {
  const n = p.length - 1;
  const pm = p.map((c, i) => ((n - i) % 2 === 0 ? c : -c)); // p(-s)
  const e = mul(p, pm); // even polynomial in s, degree 2n
  const m = e.length - 1;
  const out = [];
  for (let i = 0; i <= m; i++) {
    const k = m - i;
    if (k % 2 !== 0) continue;
    const half = k / 2;
    out.push(half % 2 === 0 ? e[i] : -e[i]);
  }
  return trim(out);
}

/**
 * Substitute s = (a v + b) / (c v + d) into p and clear denominators by
 * multiplying with (c v + d)^n, where n >= deg p is given by the caller
 * (pass the same n for a numerator and its denominator).
 * Returns the polynomial in v (descending).
 */
export function mobius(p, n, a, b, c, d) {
  const pt = trim(p);
  const deg = pt.length - 1;
  if (deg > n) throw new RangeError('mobius: n must be at least the degree');
  const num = [a, b];
  const den = [c, d];
  const numPow = [[1]];
  const denPow = [[1]];
  for (let k = 1; k <= n; k++) {
    numPow.push(mul(numPow[k - 1], num));
    denPow.push(mul(denPow[k - 1], den));
  }
  let out = [0];
  for (let i = 0; i <= deg; i++) {
    const k = deg - i; // power of s
    if (pt[i] === 0) continue;
    out = add(out, scale(mul(numPow[k], denPow[n - k]), pt[i]));
  }
  return out;
}

/** Number of exact zero roots (trailing zero coefficients). */
export function zeroRootCount(p) {
  const t = trim(p);
  if (isZero(t)) return 0;
  let k = 0;
  while (k < t.length - 1 && t[t.length - 1 - k] === 0) k++;
  return k;
}

/**
 * Human-readable form, for example "2 s^2 - 0.5 s + 1".
 * @param {number[]} p
 * @param {string} [v] variable name
 * @param {number} [digits] significant digits
 */
export function toString(p, v = 's', digits = 6) {
  const t = trim(p);
  if (isZero(t)) return '0';
  const n = t.length - 1;
  const parts = [];
  for (let i = 0; i <= n; i++) {
    const c = t[i];
    if (c === 0) continue;
    const k = n - i;
    const mag = Math.abs(c);
    const coef = Number(mag.toPrecision(digits)).toString();
    let term;
    if (k === 0) term = coef;
    else {
      const pw = k === 1 ? v : `${v}^${k}`;
      term = mag === 1 ? pw : `${coef} ${pw}`;
    }
    if (parts.length === 0) parts.push(c < 0 ? `-${term}` : term);
    else parts.push(c < 0 ? `- ${term}` : `+ ${term}`);
  }
  return parts.join(' ');
}
