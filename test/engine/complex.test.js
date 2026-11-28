import test from 'node:test';
import assert from 'node:assert/strict';
import { Complex, cdiv, csqrt, compareRoots } from '../../src/complex.js';
import { close } from '../helpers.js';

test('basic arithmetic', () => {
  const a = new Complex(1, 2);
  const b = new Complex(-3, 0.5);
  assert.deepEqual(a.add(b), new Complex(-2, 2.5));
  assert.deepEqual(a.sub(b), new Complex(4, 1.5));
  assert.deepEqual(a.mul(b), new Complex(-3 - 1, 0.5 - 6));
  const q = a.div(b);
  const back = q.mul(b);
  close(back.re, 1, { atol: 1e-15 });
  close(back.im, 2, { atol: 1e-15 });
  assert.deepEqual(a.conj(), new Complex(1, -2));
  assert.deepEqual(a.neg(), new Complex(-1, -2));
  assert.equal(a.abs2(), 5);
});

test('coercion from numbers, pairs and objects', () => {
  assert.deepEqual(Complex.from(3), new Complex(3, 0));
  assert.deepEqual(Complex.from([1, -2]), new Complex(1, -2));
  assert.deepEqual(Complex.from({ re: 4, im: 5 }), new Complex(4, 5));
  assert.throws(() => Complex.from('x'), TypeError);
});

test('Smith division avoids overflow and handles zero', () => {
  const [re, im] = cdiv(1e300, 1e300, 1e300, 1e300);
  close(re, 1, { atol: 1e-15 });
  close(im, 0, { atol: 1e-15 });
  const [r2, i2] = cdiv(1, 0, 1e-300, 1e-300);
  close(r2, 0.5e300, { rtol: 1e-14 });
  close(i2, -0.5e300, { rtol: 1e-14 });
  const [r3, i3] = cdiv(1, 1, 0, 0);
  assert.equal(r3, Infinity);
  assert.equal(i3, Infinity);
  assert.ok(Number.isNaN(cdiv(0, 0, 0, 0)[0]));
});

test('square root takes the principal branch without cancellation', () => {
  for (const [re, im] of [[4, 0], [-4, 0], [0, 2], [0, -2], [-1e-20, 1], [3, -4], [-3, 4]]) {
    const [sr, si] = csqrt(re, im);
    assert.ok(sr >= 0, 'real part non-negative');
    const sq = new Complex(sr, si).mul(new Complex(sr, si));
    close(sq.re, re, { atol: 1e-14 });
    close(sq.im, im, { atol: 1e-14 });
  }
  const [r, i] = csqrt(-4, -0);
  assert.equal(r, 0);
  assert.equal(i, 2);
});

test('exp, log, polar and powers agree', () => {
  const z = new Complex(0.3, -1.2);
  const back = z.exp().log();
  close(back.re, z.re, { atol: 1e-15 });
  close(back.im, z.im, { atol: 1e-15 });
  const p = Complex.polar(2, Math.PI / 3);
  close(p.abs(), 2, { rtol: 1e-15 });
  close(p.arg(), Math.PI / 3, { rtol: 1e-15 });
  const c = new Complex(1, 1);
  const c8 = c.powi(8);
  close(c8.re, 16, { atol: 1e-12 });
  close(c8.im, 0, { atol: 1e-12 });
  const cinv = c.powi(-2);
  close(cinv.re, 0, { atol: 1e-15 });
  close(cinv.im, -0.5, { atol: 1e-15 });
  assert.throws(() => c.powi(0.5), RangeError);
});

test('formatting and JSON', () => {
  assert.equal(new Complex(1.5, -2).toString(), '1.5 - 2j');
  assert.equal(new Complex(2, 0).toString(), '2');
  assert.deepEqual(new Complex(1, 2).toJSON(), [1, 2]);
  assert.equal(new Complex(7, 0).toJSON(), 7);
});

test('root ordering puts the least stable first and pairs together', () => {
  const rs = [new Complex(-2, 0), new Complex(-1, -1), new Complex(0.5, 0), new Complex(-1, 1)];
  rs.sort(compareRoots);
  assert.deepEqual(rs.map((r) => [r.re, r.im]), [[0.5, 0], [-1, 1], [-1, -1], [-2, 0]]);
});
