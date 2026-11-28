// Frequency response: Bode and Nyquist data, peaks and encirclements.
//
// Frequencies are in rad/s throughout. Discrete systems are evaluated on the
// unit circle, z = e^(j w ts), up to the Nyquist frequency pi / ts.
//
// Phase is computed from the factored form, as the sum of the angles of
// (x - zero) minus the sum of the angles of (x - pole), each taken on a
// branch that is continuous along the frequency axis. That gives an
// unwrapped phase that does not depend on how fine the grid is. A factor on
// the boundary (imaginary axis or unit circle) produces the true 180 degree
// jump at its frequency. A negative gain contributes -180 degrees.

import { Complex } from './complex.js';
import * as P from './poly.js';
import { toTF } from './convert.js';
import { roots } from './roots.js';

const DEG = 180 / Math.PI;

export function logspace(a, b, n) {
  if (!(n >= 2)) return Float64Array.of(10 ** a);
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) out[i] = 10 ** (a + ((b - a) * i) / (n - 1));
  return out;
}

/** Natural frequencies (rad/s) of the poles and zeros, excluding the origin. */
export function naturalFrequencies(sys) {
  const tf = toTF(sys);
  const out = [];
  // Roots within rounding of z = 1 (discrete integrators) sit at the origin.
  const floor = tf.ts > 0 ? 1e-7 / tf.ts : 0;
  for (const r of [...tf.poles(), ...tf.zeros()]) {
    const w = tf.ts > 0 ? zToS(r, tf.ts).abs() : r.abs();
    if (w > floor && Number.isFinite(w)) out.push(w);
  }
  return out;
}

function zToS(z, ts) {
  const m = z.abs();
  if (m === 0) return new Complex(Infinity, 0);
  return new Complex(Math.log(m) / ts, Math.atan2(z.im, z.re) / ts);
}

/**
 * Default plotting range: one decade below the slowest and one above the
 * fastest pole or zero, rounded to decades. Discrete systems stop at the
 * Nyquist frequency.
 */
export function frequencyRange(sys) {
  const ws = naturalFrequencies(sys);
  let lo;
  let hi;
  if (ws.length === 0) {
    lo = 0.01;
    hi = 100;
  } else {
    lo = 10 ** (Math.floor(Math.log10(Math.min(...ws))) - 1);
    hi = 10 ** (Math.ceil(Math.log10(Math.max(...ws))) + 1);
  }
  if (sys.ts > 0) {
    const nyq = Math.PI / sys.ts;
    hi = nyq;
    lo = Math.min(lo, nyq / 100);
    const finite = ws.filter((w) => w < nyq);
    if (finite.length) lo = Math.min(lo, 10 ** (Math.floor(Math.log10(Math.min(...finite))) - 1));
  }
  return { wMin: lo, wMax: hi };
}

/**
 * Logarithmic frequency grid with extra points packed around lightly
 * damped poles and zeros, so narrow resonances and notches are resolved.
 * @param {*} sys
 * @param {{wMin?: number, wMax?: number, points?: number}} [opts]
 */
export function frequencyGrid(sys, opts = {}) {
  const range = frequencyRange(sys);
  const wMin = opts.wMin ?? range.wMin;
  let wMax = opts.wMax ?? range.wMax;
  if (sys.ts > 0) wMax = Math.min(wMax, Math.PI / sys.ts);
  if (!(wMin > 0 && wMax > wMin)) throw new RangeError('frequency range must satisfy 0 < wMin < wMax');
  const decades = Math.log10(wMax / wMin);
  const points = opts.points ?? Math.min(4000, Math.max(200, Math.round(100 * decades)));
  if (!(Number.isInteger(points) && points >= 2 && points <= 100000)) throw new RangeError('points must be an integer from 2 to 100000');
  const base = Array.from(logspace(Math.log10(wMin), Math.log10(wMax), points));
  if (opts.exact) return Float64Array.from(base);
  const extra = [];
  const tf = toTF(sys);
  for (const r of [...tf.poles(), ...tf.zeros()]) {
    const s = tf.ts > 0 ? zToS(r, tf.ts) : r;
    const wn = s.abs();
    if (!(wn > 0) || !Number.isFinite(wn) || s.im <= 0) continue;
    const zeta = -s.re / wn;
    if (Math.abs(zeta) >= 0.3) continue;
    const wd = s.im;
    const width = Math.max(Math.abs(zeta), 1e-6) * wn;
    for (let k = -20; k <= 20; k++) {
      const w = wd + (k / 4) * width;
      if (w > wMin && w < wMax) extra.push(w);
    }
  }
  const all = base.concat(extra).sort((a, b) => a - b);
  const out = [];
  for (const w of all) if (out.length === 0 || w > out[out.length - 1] * (1 + 1e-12)) out.push(w);
  return Float64Array.from(out);
}

/**
 * Complex response at each frequency.
 * @returns {{w: Float64Array, re: Float64Array, im: Float64Array}}
 */
export function freqResponse(sys, w) {
  const tf = toTF(sys);
  const n = w.length;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let xr;
    let xi;
    if (tf.ts > 0) {
      xr = Math.cos(w[i] * tf.ts);
      xi = Math.sin(w[i] * tf.ts);
    } else {
      xr = 0;
      xi = w[i];
    }
    const [nr, ni] = P.evalComplex(tf.num, xr, xi);
    const [dr, di] = P.evalComplex(tf.den, xr, xi);
    const g = new Complex(nr, ni).div(new Complex(dr, di));
    re[i] = g.re;
    im[i] = g.im;
  }
  return { w: Float64Array.from(w), re, im };
}

/** Continuous-branch angle of (x - r) where x = j w (continuous) or e^(j w ts). */
function factorAngle(r, w, ts) {
  const a = r.re;
  const b = r.im;
  if (ts > 0) {
    const th = w * ts;
    const m = Math.hypot(a, b);
    const tol = 1e-12 * Math.max(1, m);
    if (m < 1 - tol) {
      // e^(j th) - r = e^(j th) (1 - r e^(-j th)), |r e^(-j th)| < 1
      const ur = a * Math.cos(th) + b * Math.sin(th);
      const ui = b * Math.cos(th) - a * Math.sin(th);
      return th + Math.atan2(-ui, 1 - ur);
    }
    if (m > 1 + tol) {
      // e^(j th) - r = (-r) (1 - e^(j th) / r), |e^(j th) / r| < 1
      const m2 = m * m;
      const vr = (Math.cos(th) * a + Math.sin(th) * b) / m2;
      const vi = (Math.sin(th) * a - Math.cos(th) * b) / m2;
      return Math.atan2(-b, -a) + Math.atan2(-vi, 1 - vr);
    }
    // On the unit circle, r = e^(j phi)
    const phi = Math.atan2(b, a);
    const d = th - phi;
    return (th + phi) / 2 + (d > 0 ? Math.PI / 2 : d < 0 ? -Math.PI / 2 : 0);
  }
  const mag = Math.hypot(a, b);
  if (Math.abs(a) <= 1e-12 * Math.max(1, mag)) {
    const d = w - b;
    return d > 0 ? Math.PI / 2 : d < 0 ? -Math.PI / 2 : 0;
  }
  if (a < 0) return Math.atan2(w - b, -a);
  return Math.PI + Math.atan2(b - w, a);
}

/** Factored data cached per transfer function for phase evaluation. */
function factored(sys) {
  const tf = toTF(sys);
  return { zeros: tf.zeros(), poles: tf.poles(), k: tf.gain(), ts: tf.ts };
}

/** Unwrapped phase in degrees at frequency w. */
export function phaseAt(sys, w, f = factored(sys)) {
  let ph = f.k < 0 ? -Math.PI : 0;
  for (const z of f.zeros) ph += factorAngle(z, w, f.ts);
  for (const p of f.poles) ph -= factorAngle(p, w, f.ts);
  return ph * DEG;
}

/** Magnitude |G| at frequency w. */
export function magnitudeAt(sys, w) {
  return toTF(sys).freqAt(w).abs();
}

/**
 * Bode data.
 * @returns {{w: Float64Array, mag: Float64Array, magDb: Float64Array, phase: Float64Array}}
 */
export function bode(sys, opts = {}) {
  const w = opts.w ? Float64Array.from(opts.w) : frequencyGrid(sys, opts);
  const { re, im } = freqResponse(sys, w);
  const f = factored(sys);
  const n = w.length;
  const mag = new Float64Array(n);
  const magDb = new Float64Array(n);
  const phase = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    mag[i] = Math.hypot(re[i], im[i]);
    magDb[i] = 20 * Math.log10(mag[i]);
    phase[i] = phaseAt(sys, w[i], f);
  }
  return { w, mag, magDb, phase };
}

/**
 * Unwrap a phase sequence in degrees so consecutive samples never jump by
 * more than 180 degrees. For measured or sampled data; bode() does not need it.
 */
export function unwrapDeg(ph) {
  const out = new Float64Array(ph.length);
  if (ph.length === 0) return out;
  out[0] = ph[0];
  let offset = 0;
  for (let i = 1; i < ph.length; i++) {
    const d = ph[i] - ph[i - 1];
    if (d > 180) offset -= 360 * Math.round(d / 360);
    else if (d < -180) offset += 360 * Math.round(-d / 360);
    out[i] = ph[i] + offset;
  }
  return out;
}

/** Nyquist curve for positive frequencies (the negative branch is its mirror image). */
export function nyquist(sys, opts = {}) {
  const w = opts.w ? Float64Array.from(opts.w) : frequencyGrid(sys, opts);
  return freqResponse(sys, w);
}

/**
 * Golden-section search for a maximum of f on [a, b] in log frequency.
 * Returns {w, value}.
 */
function goldenMax(f, a, b, iters = 100) {
  const g = (Math.sqrt(5) - 1) / 2;
  let lo = Math.log(a);
  let hi = Math.log(b);
  let x1 = hi - g * (hi - lo);
  let x2 = lo + g * (hi - lo);
  let f1 = f(Math.exp(x1));
  let f2 = f(Math.exp(x2));
  for (let i = 0; i < iters && hi - lo > 1e-15 * Math.max(1, Math.abs(hi)); i++) {
    if (f1 < f2) {
      lo = x1;
      x1 = x2;
      f1 = f2;
      x2 = lo + g * (hi - lo);
      f2 = f(Math.exp(x2));
    } else {
      hi = x2;
      x2 = x1;
      f2 = f1;
      x1 = hi - g * (hi - lo);
      f1 = f(Math.exp(x1));
    }
  }
  const x = (lo + hi) / 2;
  return { w: Math.exp(x), value: f(Math.exp(x)) };
}

/**
 * Largest gain over frequency, found on the grid and refined between the
 * neighbouring grid points by golden-section search. The low end of the
 * grid stands for DC; a peak at the high end of a continuous system means
 * the gain levels off (biproper) or grows (improper).
 * @returns {{gain: number, gainDb: number, w: number, atEdge: boolean}}
 */
export function peakGain(sys, opts = {}) {
  const w = opts.w ? Float64Array.from(opts.w) : frequencyGrid(sys, opts);
  const tf = toTF(sys);
  const g = (x) => tf.freqAt(x).abs();
  let k = 0;
  let best = -Infinity;
  for (let i = 0; i < w.length; i++) {
    const v = g(w[i]);
    if (v > best || !Number.isFinite(v)) {
      best = v;
      k = i;
      if (!Number.isFinite(v)) break;
    }
  }
  if (!Number.isFinite(best)) return { gain: Infinity, gainDb: Infinity, w: w[k], atEdge: false };
  if (k === 0 || k === w.length - 1) return { gain: best, gainDb: 20 * Math.log10(best), w: w[k], atEdge: true };
  const r = goldenMax(g, w[k - 1], w[k + 1]);
  const gain = Math.max(r.value, best);
  return { gain, gainDb: 20 * Math.log10(gain), w: r.value >= best ? r.w : w[k], atEdge: false };
}

/**
 * Largest (kind 'max') or smallest (kind 'min') unwrapped phase over the
 * grid, refined like peakGain. Used for the phase lead of a compensator.
 */
export function phaseExtremum(sys, kind = 'max', opts = {}) {
  const w = opts.w ? Float64Array.from(opts.w) : frequencyGrid(sys, opts);
  const f = factored(sys);
  const sgn = kind === 'min' ? -1 : 1;
  const h = (x) => sgn * phaseAt(sys, x, f);
  let k = 0;
  let best = -Infinity;
  for (let i = 0; i < w.length; i++) {
    const v = h(w[i]);
    if (v > best) {
      best = v;
      k = i;
    }
  }
  if (k === 0 || k === w.length - 1) return { phase: sgn * best, w: w[k], atEdge: true };
  const r = goldenMax(h, w[k - 1], w[k + 1]);
  return { phase: sgn * Math.max(r.value, best), w: r.value >= best ? r.w : w[k], atEdge: false };
}

/**
 * Nyquist encirclement count for the loop L with feedback sign (default
 * negative). Follows 1 + L (or 1 - L) around the Nyquist contour and counts
 * how many times it winds around the origin, clockwise positive.
 *
 * Continuous: the contour runs up the imaginary axis and closes with a
 * large clockwise semicircle; poles on the axis are passed on the right.
 * Discrete: the contour is the unit circle; poles on it are passed outside.
 * Boundary poles therefore count as stable, which is the usual convention.
 *
 * With P open-loop unstable poles, the closed loop has Z = N + P unstable
 * poles (Nyquist criterion).
 * @returns {{encirclements: number, openLoopUnstable: number, closedLoopUnstable: number, onBoundary: boolean}}
 */
export function encirclements(L, opts = {}) {
  const sign = opts.sign ?? -1;
  const tf = toTF(L);
  // F = 1 - sign L = (D - sign N) / D
  const Fnum = P.sub(tf.den, P.scale(tf.num, sign));
  const Fden = tf.den.slice();
  const evalF = (s) => {
    const [nr, ni] = P.evalComplex(Fnum, s.re, s.im);
    const [dr, di] = P.evalComplex(Fden, s.re, s.im);
    return new Complex(nr, ni).div(new Complex(dr, di));
  };
  const olPoles = tf.poles();
  const clRoots = P.trim(Fnum).length > 1 ? roots(Fnum) : [];
  const discrete = tf.ts > 0;
  const boundary = (r) => (discrete ? Math.abs(r.abs() - 1) <= 1e-9 * Math.max(1, r.abs()) : Math.abs(r.re) <= 1e-9 * Math.max(1, r.abs()));
  const outside = (r) => (discrete ? r.abs() > 1 + 1e-9 * Math.max(1, r.abs()) : r.re > 1e-9 * Math.max(1, r.abs()));
  const P0 = olPoles.filter(outside).length;
  const onBoundary = clRoots.some(boundary) || P.isZero(Fnum);
  if (onBoundary) return { encirclements: NaN, openLoopUnstable: P0, closedLoopUnstable: NaN, onBoundary: true };

  const all = [...olPoles, ...clRoots, ...tf.zeros()];
  const mags = all.map((r) => r.abs()).filter((m) => m > 0);
  const scaleR = Math.max(1, ...mags);
  const axisPoles = olPoles.filter(boundary);
  // Indentation radius: well inside the gap to every other root.
  let gap = Infinity;
  for (const p of axisPoles) {
    for (const r of all) {
      const d = p.sub(r).abs();
      if (d > 1e-12 * scaleR) gap = Math.min(gap, d);
    }
  }
  const eps = Math.min(1e-4 * scaleR, Number.isFinite(gap) ? gap / 1000 : 1e-4 * scaleR);

  // Breakpoints along the boundary (frequency on the imaginary axis, or
  // angle on the unit circle), each tagged so indentations can be placed.
  const cuts = discrete
    ? [...new Set(axisPoles.map((p) => Math.atan2(p.im, p.re)))]
    : [...new Set(axisPoles.map((p) => p.im))];
  const marks = [];
  if (!discrete) {
    const R = 1e4 * scaleR;
    const lo = Math.max(Math.min(...mags, scaleR) * 1e-3, 1e-12);
    const per = Math.ceil(40 * Math.log10(R / lo));
    const ws = logspace(Math.log10(lo), Math.log10(R), per);
    for (const w of ws) {
      marks.push({ x: w, kind: 'grid' });
      marks.push({ x: -w, kind: 'grid' });
    }
    marks.push({ x: 0, kind: 'grid' });
  } else {
    const m = 2048;
    for (let i = 0; i <= m; i++) marks.push({ x: -Math.PI + (2 * Math.PI * i) / m, kind: 'grid' });
  }
  const inside = (x) => cuts.some((c) => Math.abs(x - c) < eps * (1 + 1e-9));
  const pts = marks.filter((mk) => !inside(mk.x));
  for (const c of cuts) {
    pts.push({ x: c - eps, kind: 'pre', cut: c });
    pts.push({ x: c + eps, kind: 'post', cut: c });
  }
  pts.sort((a, b) => a.x - b.x);
  const where = (x) => (discrete ? Complex.polar(1, x) : new Complex(0, x));
  const pieces = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    if (a.kind === 'pre' && b.kind === 'post' && a.cut === b.cut) {
      if (discrete) pieces.push(arc(Complex.polar(1, a.cut), eps, a.cut - Math.PI / 2, a.cut + Math.PI / 2));
      else pieces.push(arc(new Complex(0, a.cut), eps, -Math.PI / 2, Math.PI / 2));
    } else if (discrete) {
      pieces.push(unitArc(a.x, b.x));
    } else {
      pieces.push(line(where(a.x), where(b.x)));
    }
  }
  if (!discrete) {
    const R = pts[pts.length - 1].x;
    pieces.push(arc(new Complex(0, 0), R, Math.PI / 2, -Math.PI / 2));
  }

  let total = 0;
  for (const piece of pieces) total += windAlong(evalF, piece, 0);
  const winding = Math.round(total / (2 * Math.PI));
  // Continuous contour is clockwise: winding (ccw) = -(Z - P).
  // Discrete contour is counterclockwise around the stable region:
  // winding = P_out - Z_out. Both give N = Z - P with N = -winding.
  const N = -winding;
  return { encirclements: N, openLoopUnstable: P0, closedLoopUnstable: N + P0, onBoundary: false };
}

function line(a, b) {
  return (u) => new Complex(a.re + (b.re - a.re) * u, a.im + (b.im - a.im) * u);
}

function arc(c, r, t0, t1) {
  return (u) => {
    const t = t0 + (t1 - t0) * u;
    return new Complex(c.re + r * Math.cos(t), c.im + r * Math.sin(t));
  };
}

function unitArc(t0, t1) {
  return arc(new Complex(0, 0), 1, t0, t1);
}

/** Total change in arg F along a path piece, by adaptive subdivision. */
function windAlong(F, path, depth) {
  return windSegment(F, path, 0, 1, F(path(0)), F(path(1)), depth);
}

function windSegment(F, path, u0, u1, f0, f1, depth) {
  const um = (u0 + u1) / 2;
  const fm = F(path(um));
  const d01 = angleBetween(f0, f1);
  const d0m = angleBetween(f0, fm);
  const dm1 = angleBetween(fm, f1);
  const consistent = Math.abs(d0m + dm1 - d01) < 1e-9 && Math.abs(d0m) < Math.PI / 4 && Math.abs(dm1) < Math.PI / 4;
  if (consistent || depth > 48) return d0m + dm1;
  return windSegment(F, path, u0, um, f0, fm, depth + 1) + windSegment(F, path, um, u1, fm, f1, depth + 1);
}

function angleBetween(a, b) {
  // arg(b / a) in (-pi, pi]
  const re = a.re * b.re + a.im * b.im;
  const im = a.re * b.im - a.im * b.re;
  return Math.atan2(im, re);
}
