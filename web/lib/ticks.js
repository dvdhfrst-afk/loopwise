// Axis ticks and scales for the plots. Pure functions, tested in Node.

/** A step of 1, 2 or 5 times a power of ten close to span / target. */
export function niceStep(span, target = 6) {
  if (!(span > 0) || !Number.isFinite(span)) return 1;
  const raw = span / Math.max(1, target);
  const e = Math.floor(Math.log10(raw));
  const base = 10 ** e;
  const f = raw / base;
  const m = f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10;
  return m * base;
}

/**
 * Round a domain outward to whole steps and list the ticks inside it.
 * @returns {{min: number, max: number, step: number, ticks: number[]}}
 */
export function linearTicks(min, max, target = 6) {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return { min: 0, max: 1, step: 0.2, ticks: [0, 0.2, 0.4, 0.6, 0.8, 1] };
  if (min > max) [min, max] = [max, min];
  if (min === max) {
    const d = min === 0 ? 1 : Math.abs(min) * 0.1;
    min -= d;
    max += d;
  }
  const step = niceStep(max - min, target);
  const lo = Math.floor(min / step + 1e-9) * step;
  const hi = Math.ceil(max / step - 1e-9) * step;
  const ticks = [];
  const n = Math.round((hi - lo) / step);
  for (let i = 0; i <= n; i++) ticks.push(cleanFloat(lo + i * step, step));
  return { min: cleanFloat(lo, step), max: cleanFloat(hi, step), step, ticks };
}

function cleanFloat(v, step) {
  const digits = Math.max(0, -Math.floor(Math.log10(step)) + 1);
  const r = Number(v.toFixed(Math.min(20, digits)));
  return Object.is(r, -0) ? 0 : r;
}

/**
 * Decade ticks for a logarithmic axis, with minor ticks at 2..9 times each
 * decade. The domain is widened to whole decades.
 * @returns {{min: number, max: number, major: number[], minor: number[]}}
 */
export function logTicks(min, max) {
  if (!(min > 0) || !(max > 0) || !Number.isFinite(min) || !Number.isFinite(max)) return { min: 0.1, max: 10, major: [0.1, 1, 10], minor: [] };
  if (min > max) [min, max] = [max, min];
  let lo = Math.floor(Math.log10(min) + 1e-9);
  let hi = Math.ceil(Math.log10(max) - 1e-9);
  if (hi === lo) hi = lo + 1;
  // Keep at most about eight labelled decades by labelling every k-th one.
  const every = Math.max(1, Math.ceil((hi - lo) / 8));
  const major = [];
  const minor = [];
  for (let e = lo; e <= hi; e++) {
    if ((e - lo) % every === 0) major.push(decade(e));
    else minor.push(decade(e));
    if (e < hi && every === 1) for (let m = 2; m <= 9; m++) minor.push(m * decade(e));
  }
  return { min: decade(lo), max: decade(hi), major, minor };
}

function decade(e) {
  return Number((10 ** e).toPrecision(1));
}

/** Label for a tick value on a linear axis with the given step. */
export function formatTick(v, step) {
  if (v === 0) return '0';
  const av = Math.abs(v);
  if (av >= 1e5 || av < 1e-3) return expLabel(v);
  const decimals = Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
  return v.toFixed(Math.min(decimals, 10));
}

/** Label for a decade on a logarithmic axis. */
export function formatLogTick(v) {
  if (v >= 1e-3 && v < 1e5) return String(Number(v.toPrecision(6)));
  return expLabel(v);
}

function expLabel(v) {
  const e = Math.floor(Math.log10(Math.abs(v)) + 1e-9);
  const m = v / 10 ** e;
  const mm = Math.abs(Math.round(m) - m) < 1e-9 ? String(Math.round(m)) : m.toFixed(1);
  return mm === '1' ? `1e${e}` : `${mm}e${e}`;
}

/** Map a domain onto a pixel range, linearly or in log10. */
export function makeScale(kind, [d0, d1], [r0, r1]) {
  if (kind === 'log') {
    const a = Math.log10(d0);
    const b = Math.log10(d1);
    const k = (r1 - r0) / (b - a || 1);
    const f = (v) => r0 + (Math.log10(v) - a) * k;
    f.invert = (p) => 10 ** (a + (p - r0) / k);
    f.kind = kind;
    f.domain = [d0, d1];
    return f;
  }
  const k = (r1 - r0) / (d1 - d0 || 1);
  const f = (v) => r0 + (v - d0) * k;
  f.invert = (p) => d0 + (p - r0) / k;
  f.kind = 'linear';
  f.domain = [d0, d1];
  return f;
}

/**
 * Smallest and largest finite values across arrays, optionally ignoring
 * values outside [-limit, limit], with a fractional pad on both ends.
 */
export function extent(arrays, { pad = 0.05, limit = Infinity, include = [] } = {}) {
  let lo = Infinity;
  let hi = -Infinity;
  for (const arr of arrays) {
    for (const v of arr) {
      if (!Number.isFinite(v) || Math.abs(v) > limit) continue;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  }
  for (const v of include) {
    if (!Number.isFinite(v)) continue;
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  }
  if (lo === Infinity) return [0, 1];
  const span = hi - lo || Math.max(Math.abs(hi), 1);
  return [lo - pad * span, hi + pad * span];
}
