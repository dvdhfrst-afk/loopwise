// Step response metrics.
//
// Definitions (all relative to the output change dy = final - initial):
//   rise time      time from the first crossing of initial + lo*dy to the
//                  first crossing of initial + hi*dy (lo, hi default 10%, 90%)
//   peak, peak time  largest excursion in the direction of dy and its time
//   overshoot      (peak - final) / |dy| in percent, 0 if the peak stays below
//   undershoot     largest excursion against dy before the rise, in percent
//   settling time  time after which |y - final| stays within band * |dy|
//                  (band defaults to 2%)
//
// The metrics work on samples. When an exact evaluator of the response is
// supplied (continuous systems), crossing times and the peak are refined to
// near machine precision between samples. Without one, crossings are
// linearly interpolated and the peak is the largest sample.

export const DEFAULTS = Object.freeze({ riseLimits: [0.1, 0.9], settleBand: 0.02 });

/**
 * @param {ArrayLike<number>} t sample times (increasing)
 * @param {ArrayLike<number>} y samples
 * @param {{final?: number, initial?: number, riseLimits?: number[], settleBand?: number,
 *          interpolate?: boolean, refine?: {value: (t:number)=>number, slope?: (t:number)=>number}}} [opts]
 */
export function stepMetrics(t, y, opts = {}) {
  const n = y.length;
  if (n === 0 || t.length !== n) throw new RangeError('stepMetrics needs matching, non-empty t and y');
  const [lo, hi] = opts.riseLimits ?? DEFAULTS.riseLimits;
  const band = opts.settleBand ?? DEFAULTS.settleBand;
  if (!(lo >= 0 && hi <= 1 && lo < hi)) throw new RangeError('rise limits must satisfy 0 <= low < high <= 1');
  if (!(band > 0 && band < 1)) throw new RangeError('settling band must be between 0 and 1');
  const initial = opts.initial ?? y[0];
  const final = opts.final ?? y[n - 1];
  const interpolate = opts.interpolate ?? true;
  const refine = opts.refine ?? null;
  const dy = final - initial;
  const out = {
    initial,
    final,
    riseTime: NaN,
    riseStart: NaN,
    riseEnd: NaN,
    peak: NaN,
    peakTime: NaN,
    overshoot: NaN,
    undershoot: NaN,
    settlingTime: NaN,
    settled: false,
  };
  if (!Number.isFinite(final)) return out;
  if (dy === 0 || Math.abs(dy) <= 1e-14 * Math.max(Math.abs(final), Math.abs(initial))) {
    out.peak = maxIn(y, 1);
    out.overshoot = 0;
    out.undershoot = 0;
    return out;
  }
  const dir = Math.sign(dy);
  const g = (k) => dir * (y[k] - initial); // progress in the step direction
  const mag = Math.abs(dy);

  // Rise: first crossings of lo and hi.
  const tLo = firstCrossing(t, y, (k) => g(k) - lo * mag, interpolate, refine && ((tt) => dir * (refine.value(tt) - initial) - lo * mag));
  const tHi = firstCrossing(t, y, (k) => g(k) - hi * mag, interpolate, refine && ((tt) => dir * (refine.value(tt) - initial) - hi * mag));
  out.riseStart = tLo;
  out.riseEnd = tHi;
  out.riseTime = tHi - tLo;

  // Peak in the step direction.
  let kp = 0;
  for (let k = 1; k < n; k++) if (g(k) > g(kp)) kp = k;
  let peakT = t[kp];
  let peakY = y[kp];
  if (refine && refine.slope && kp > 0 && kp < n - 1) {
    const r = refinePeak(t[kp - 1], t[kp + 1], refine, dir);
    if (r && dir * (r.y - peakY) >= 0) {
      peakT = r.t;
      peakY = r.y;
    }
  } else if (interpolate && kp > 0 && kp < n - 1 && !refine) {
    // Parabola through the three samples around the largest one.
    const r = parabolicPeak(t[kp - 1], t[kp], t[kp + 1], y[kp - 1], y[kp], y[kp + 1]);
    if (r && dir * (r.y - peakY) >= 0) {
      peakT = r.t;
      peakY = r.y;
    }
  }
  out.peak = peakY;
  out.peakTime = peakT;
  out.overshoot = Math.max(0, (dir * (peakY - final)) / mag) * 100;

  // Undershoot: wrong-way excursion before the response first gets going.
  let minG = 0;
  const stop = Number.isFinite(tLo) ? tLo : t[n - 1];
  for (let k = 0; k < n && t[k] <= stop; k++) minG = Math.min(minG, g(k));
  out.undershoot = minG < 0 ? (-minG / mag) * 100 : 0;

  // Settling: last sample outside the band.
  const tol = band * mag;
  let last = -1;
  for (let k = 0; k < n; k++) if (Math.abs(y[k] - final) > tol) last = k;
  if (last === n - 1) {
    out.settled = false;
    out.settlingTime = NaN;
  } else if (last === -1) {
    out.settled = true;
    out.settlingTime = t[0];
  } else {
    out.settled = true;
    if (!interpolate) out.settlingTime = t[last + 1];
    else {
      const above = y[last] > final;
      const level = above ? final + tol : final - tol;
      const f = (k) => (above ? y[k] - level : level - y[k]);
      let ts = t[last] + (t[last + 1] - t[last]) * (f(last) / (f(last) - f(last + 1)));
      if (refine) {
        const h = (tt) => (above ? refine.value(tt) - level : level - refine.value(tt));
        const r = bisect(h, t[last], t[last + 1]);
        if (Number.isFinite(r)) ts = r;
      }
      out.settlingTime = ts;
    }
  }
  return out;
}

function maxIn(y, dir) {
  let m = -Infinity;
  for (const v of y) m = Math.max(m, dir * v);
  return dir * m;
}

/** First time f crosses from negative to non-negative. */
function firstCrossing(t, y, f, interpolate, exact) {
  const n = y.length;
  if (f(0) >= 0) return t[0];
  for (let k = 1; k < n; k++) {
    const b = f(k);
    if (b >= 0) {
      if (!interpolate) return t[k];
      const a = f(k - 1);
      const lin = t[k - 1] + ((t[k] - t[k - 1]) * -a) / (b - a);
      if (exact) {
        const r = bisect(exact, t[k - 1], t[k]);
        if (Number.isFinite(r)) return r;
      }
      return lin;
    }
  }
  return NaN;
}

/**
 * Root of f on [a, b] with f(a), f(b) of opposite signs (or zero), by
 * bisection mixed with secant steps (Illinois method). Returns NaN when the
 * bracket does not hold.
 */
export function bisect(f, a, b, tol = 0) {
  let fa = f(a);
  let fb = f(b);
  if (fa === 0) return a;
  if (fb === 0) return b;
  if (Math.sign(fa) === Math.sign(fb)) return NaN;
  let side = 0;
  for (let it = 0; it < 200; it++) {
    let c = (a * fb - b * fa) / (fb - fa);
    if (!(c > Math.min(a, b) && c < Math.max(a, b))) c = (a + b) / 2;
    const fc = f(c);
    if (fc === 0) return c;
    if (Math.sign(fc) === Math.sign(fb)) {
      b = c;
      fb = fc;
      if (side === -1) fa /= 2;
      side = -1;
    } else {
      a = c;
      fa = fc;
      if (side === 1) fb /= 2;
      side = 1;
    }
    const width = Math.abs(b - a);
    if (width <= Math.max(tol, 4 * Number.EPSILON * Math.max(Math.abs(a), Math.abs(b), 1e-300))) break;
  }
  return Math.abs(fa) < Math.abs(fb) ? a : b;
}

function refinePeak(a, b, refine, dir) {
  const s = (tt) => dir * refine.slope(tt);
  const sa = s(a);
  const sb = s(b);
  let tp;
  if (sa > 0 && sb < 0) tp = bisect(s, a, b);
  else return null;
  if (!Number.isFinite(tp)) return null;
  return { t: tp, y: refine.value(tp) };
}

/** Vertex of the parabola through three points. */
export function parabolicPeak(t0, t1, t2, y0, y1, y2) {
  const d0 = (y1 - y0) / (t1 - t0);
  const d1 = (y2 - y1) / (t2 - t1);
  const a = (d1 - d0) / (t2 - t0);
  if (a === 0) return null;
  const b = d0 - a * (t0 + t1);
  const tv = -b / (2 * a);
  if (!(tv >= t0 && tv <= t2)) return null;
  const yv = y0 + (tv - t0) * (d0 + a * (tv - t1));
  return { t: tv, y: yv };
}

/**
 * Steady-state error constants of a loop transfer function L (unity
 * feedback) and the resulting errors for unit step, ramp and parabola.
 * Continuous: Kp = lim L(s), Kv = lim s L(s), Ka = lim s^2 L(s) as s -> 0.
 * Discrete: the same with (z - 1) / ts in place of s, as z -> 1.
 * @param {import('./tf.js').TransferFunction} L
 */
export function errorConstants(L) {
  const discrete = L.ts > 0;
  const x0 = discrete ? 1 : 0;
  // System type: number of poles at s = 0 (z = 1) not cancelled by zeros.
  let num = L.num.slice();
  let den = L.den.slice();
  let type = 0;
  const atPoint = (p) => {
    let s = 0;
    let v = 0;
    for (let i = 0; i < p.length; i++) {
      v = v * x0 + p[i];
      s = s * Math.abs(x0) + Math.abs(p[i]);
    }
    return Math.abs(v) <= 1e-10 * Math.max(s, 1e-300);
  };
  const divOut = (p) => {
    // synthetic division by (x - x0)
    const q = [];
    let acc = 0;
    for (let i = 0; i < p.length - 1; i++) {
      acc = acc * x0 + p[i];
      q.push(acc);
    }
    return q.length ? q : [0];
  };
  for (let guard = 0; guard < 64 && den.length > 1 && atPoint(den); guard++) {
    if (num.length > 1 && atPoint(num)) {
      num = divOut(num);
      den = divOut(den);
      continue;
    }
    den = divOut(den);
    type++;
  }
  const evalAt = (p) => p.reduce((acc, c) => acc * x0 + c, 0);
  const k0 = evalAt(num) / evalAt(den); // L(s) s^type at s -> 0, up to the ts factor
  const tsFactor = discrete ? L.ts : 1;
  const constants = { type, Kp: 0, Kv: 0, Ka: 0 };
  // lim s^m L = k0 * lim s^(m - type) with s = (z-1)/ts giving ts^-(...)
  const limit = (m) => {
    if (m < type) return Infinity * Math.sign(k0 || 1);
    if (m > type) return 0;
    return k0 / tsFactor ** type;
  };
  constants.Kp = limit(0);
  constants.Kv = limit(1);
  constants.Ka = limit(2);
  return {
    ...constants,
    stepError: 1 / (1 + constants.Kp),
    rampError: constants.Kv === 0 ? Infinity : 1 / constants.Kv,
    parabolaError: constants.Ka === 0 ? Infinity : 1 / constants.Ka,
  };
}
