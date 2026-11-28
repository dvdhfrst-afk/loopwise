// Shared test helpers.
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const EXAMPLES = path.join(ROOT, 'examples');

/** |a - b| <= atol + rtol * |b| */
export function close(a, b, { atol = 0, rtol = 1e-9 } = {}, msg = '') {
  if (a === b) return;
  const ok = Math.abs(a - b) <= atol + rtol * Math.abs(b);
  assert.ok(ok, `${msg ? msg + ': ' : ''}expected ${b}, got ${a} (diff ${Math.abs(a - b)}, atol ${atol}, rtol ${rtol})`);
}

/** Element-wise close for arrays. */
export function closeArray(a, b, tol = {}, msg = '') {
  assert.equal(a.length, b.length, `${msg} length`);
  for (let i = 0; i < a.length; i++) close(a[i], b[i], tol, `${msg}[${i}]`);
}

/** Compare complex root lists irrespective of order. */
export function closeRoots(got, want, tol = 1e-9, msg = 'roots') {
  assert.equal(got.length, want.length, `${msg}: count`);
  const used = new Array(got.length).fill(false);
  for (const w of want) {
    const wr = Array.isArray(w) ? w[0] : typeof w === 'number' ? w : w.re;
    const wi = Array.isArray(w) ? w[1] : typeof w === 'number' ? 0 : w.im;
    let best = -1;
    let bestD = Infinity;
    for (let i = 0; i < got.length; i++) {
      if (used[i]) continue;
      const d = Math.hypot(got[i].re - wr, got[i].im - wi);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    const scale = Math.max(1, Math.hypot(wr, wi));
    assert.ok(bestD <= tol * scale, `${msg}: no root near ${wr} + ${wi}j (closest is ${bestD} away)`);
    used[best] = true;
  }
}

/** Deterministic pseudo-random numbers (mulberry32). */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A writable stream stand-in that collects text. */
export function sink() {
  const parts = [];
  return {
    write(s) {
      parts.push(String(s));
      return true;
    },
    get text() {
      return parts.join('');
    },
  };
}
