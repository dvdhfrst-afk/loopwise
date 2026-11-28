import test from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../../src/poly.js';
import { Complex } from '../../src/complex.js';
import { close, closeArray } from '../helpers.js';

test('trim, degree and zero handling', () => {
  assert.deepEqual(P.trim([0, 0, 1, 2]), [1, 2]);
  assert.deepEqual(P.trim([0, 0]), [0]);
  assert.deepEqual(P.trim([1e-20, 1, 2], 1e-15), [1, 2]);
  assert.equal(P.degree([0, 3, 0, 1]), 2);
  assert.equal(P.degree([0]), 0);
  assert.ok(P.isZero([0, 0]));
  assert.equal(P.lead([0, -2, 1]), -2);
});

test('add, sub, scale and mul', () => {
  assert.deepEqual(P.add([1, 2, 3], [4, 5]), [1, 6, 8]);
  assert.deepEqual(P.sub([1, 2], [1, 2]), [0]);
  assert.deepEqual(P.scale([1, -2], 3), [3, -6]);
  assert.deepEqual(P.mul([1, 1], [1, -1]), [1, 0, -1]);
  assert.deepEqual(P.mul([1, 2, 1], [0]), [0]);
  assert.deepEqual(P.pow([1, 1], 4), [1, 4, 6, 4, 1]);
  assert.deepEqual(P.pow([2, 3], 0), [1]);
  assert.throws(() => P.pow([1, 1], -1), RangeError);
});

test('long division reconstructs the dividend', () => {
  const a = [3, -2, 5, 7, -1, 4];
  const b = [2, 0, -1];
  const { q, r } = P.divmod(a, b);
  assert.ok(r.length < b.length);
  closeArray(P.add(P.mul(q, b), r), a, { atol: 1e-14 });
  assert.deepEqual(P.divmod([1, 2], [1, 0, 0]), { q: [0], r: [1, 2] });
  assert.throws(() => P.divmod([1], [0]), RangeError);
  const exact = P.divmod(P.mul([1, 3], [1, -2, 5]), [1, 3]);
  closeArray(exact.q, [1, -2, 5], { atol: 1e-15 });
  assert.deepEqual(exact.r, [0]);
});

test('derivative and evaluation', () => {
  assert.deepEqual(P.deriv([4, 3, 2, 1]), [12, 6, 2]);
  assert.deepEqual(P.deriv([5]), [0]);
  assert.equal(P.evalReal([1, -3, 2], 2), 0);
  assert.equal(P.evalReal([2, 0, 1], -3), 19);
  const [re, im] = P.evalComplex([1, 0, 1], 0, 1); // j^2 + 1
  close(re, 0, { atol: 1e-16 });
  close(im, 0, { atol: 1e-16 });
  const v = P.evalAt([1, 2, 5], new Complex(-1, 2)); // root
  close(v.abs(), 0, { atol: 1e-14 });
});

test('fromRoots builds exactly real polynomials from conjugate pairs', () => {
  const p = P.fromRoots([-1, [-2, 3], [-2, -3], 0.5]);
  closeArray(p, P.mul(P.mul([1, 1], [1, 4, 13]), [1, -0.5]), { atol: 1e-14 });
  for (const c of p) assert.equal(typeof c, 'number');
  assert.deepEqual(P.fromRoots([]), [1]);
  assert.throws(() => P.fromRoots([[1, 2]]), /conjugate/);
  assert.throws(() => P.fromRoots([[1, 2], [1, -2.5]]), /conjugate/);
});

test('imaginary axis split matches direct evaluation', () => {
  const p = [2, -1, 3, 0.5, -4, 1.25];
  const { re, im } = P.imagAxis(p);
  for (const w of [0, 0.3, 1, 2.7, 10]) {
    const [er, ei] = P.evalComplex(p, 0, w);
    close(P.evalReal(re, w), er, { atol: 1e-12, rtol: 1e-12 });
    close(P.evalReal(im, w), ei, { atol: 1e-12, rtol: 1e-12 });
  }
});

test('magnitude squared on the imaginary axis is a polynomial in w^2', () => {
  const p = [1, 0.4, 4, 2];
  const m = P.magSquared(p);
  for (const w of [0, 0.5, 1.3, 7]) {
    const [er, ei] = P.evalComplex(p, 0, w);
    close(P.evalReal(m, w * w), er * er + ei * ei, { rtol: 1e-12, atol: 1e-12 });
  }
});

test('mobius substitution clears denominators', () => {
  // s = (z - 1) / (z + 1) into s^2 + 3 s + 2 with n = 2:
  // (z-1)^2 + 3 (z-1)(z+1) + 2 (z+1)^2 = 6 z^2 + 2 z + 0
  const out = P.mobius([1, 3, 2], 2, 1, -1, 1, 1);
  closeArray(out, [6, 2, 0], { atol: 1e-14 });
  // Check numerically for a general case.
  const p = [0.5, -2, 3, 1];
  const [a, b, c, d] = [2, -1, 0.5, 3];
  const q = P.mobius(p, 4, a, b, c, d);
  for (const v of [0.1, 1.7, -2.2]) {
    const s = (a * v + b) / (c * v + d);
    close(P.evalReal(q, v), P.evalReal(p, s) * (c * v + d) ** 4, { rtol: 1e-12 });
  }
  assert.throws(() => P.mobius([1, 0, 0], 1, 1, 0, 0, 1), RangeError);
});

test('monic, equal and zero root count', () => {
  assert.deepEqual(P.monic([2, 4, 6]), [1, 2, 3]);
  assert.ok(P.equal([1, 2, 3], [0, 1, 2, 3 + 1e-13], 1e-12));
  assert.ok(!P.equal([1, 2, 3], [1, 2, 3.1], 1e-6));
  assert.equal(P.zeroRootCount([1, 2, 0, 0]), 2);
  assert.equal(P.zeroRootCount([1, 2]), 0);
});

test('pretty printing', () => {
  assert.equal(P.toString([1, -3, 2]), 's^2 - 3 s + 2');
  assert.equal(P.toString([-2, 0, 0.5], 'z'), '-2 z^2 + 0.5');
  assert.equal(P.toString([0]), '0');
  assert.equal(P.toString([1, 0]), 's');
  assert.equal(P.toString([1 / 3], 's', 3), '0.333');
});
