import test from 'node:test';
import assert from 'node:assert/strict';
import { TransferFunction } from '../../src/tf.js';
import { Complex } from '../../src/complex.js';
import { close, closeArray, closeRoots } from '../helpers.js';

const tf = (n, d, ts) => new TransferFunction(n, d, { ts });

test('construction normalizes to a monic denominator', () => {
  const g = tf([0.01], [0.005, 0.06, 0.1001]);
  closeArray(g.den, [1, 12, 20.02], { rtol: 1e-15 });
  closeArray(g.num, [2], { rtol: 1e-15 });
  assert.ok(tf([2, 4], [2, 6]).equals(tf([1, 2], [1, 3])));
  assert.equal(tf([0, 0, 1], [1, 1]).num.length, 1);
  assert.throws(() => tf([1], [0, 0]), /denominator is zero/);
  assert.throws(() => tf([1, NaN], [1]), TypeError);
  assert.throws(() => tf([1], [1], -1), RangeError);
});

test('order, relative degree and properness', () => {
  const g = tf([1, 2], [1, 3, 2]);
  assert.equal(g.order, 2);
  assert.equal(g.relativeDegree, 1);
  assert.ok(g.isProper() && g.isStrictlyProper());
  assert.ok(tf([1, 0], [1, 1]).isProper());
  assert.ok(!tf([1, 0], [1, 1]).isStrictlyProper());
  assert.ok(!tf([1, 0, 0], [1, 1]).isProper());
  assert.equal(tf([0], [1, 1]).relativeDegree, Infinity);
});

test('poles, zeros and gain', () => {
  const g = TransferFunction.fromZpk([-1], [-2, [-1, 3], [-1, -3]], 5);
  closeRoots(g.poles(), [-2, [-1, 3], [-1, -3]], 1e-12);
  closeRoots(g.zeros(), [-1], 1e-14);
  close(g.gain(), 5, { rtol: 1e-15 });
  assert.deepEqual(tf([0], [1, 1]).zeros(), []);
  // The cached lists are copies.
  const p = g.poles();
  p.pop();
  assert.equal(g.poles().length, 3);
});

test('DC gain with cancellation at the origin and at z = 1', () => {
  close(tf([3], [1, 2, 6]).dcGain(), 0.5, { rtol: 1e-15 });
  close(tf([1, 0], [1, 2, 0]).dcGain(), 0.5, { rtol: 1e-15 });
  assert.equal(tf([1], [1, 1, 0]).dcGain(), Infinity);
  assert.equal(tf([-1], [1, 1, 0]).dcGain(), -Infinity);
  assert.equal(tf([1, 0], [1, 1]).dcGain(), 0);
  close(tf([0.2], [1, -0.8], 0.1).dcGain(), 1, { rtol: 1e-14 });
  close(tf([1, -1], [1, -1.5, 0.5], 0.1).dcGain(), 2, { rtol: 1e-12 });
});

test('evaluation and frequency response', () => {
  const g = tf([1], [1, 1]);
  const v = g.freqAt(1);
  close(v.re, 0.5, { rtol: 1e-15 });
  close(v.im, -0.5, { rtol: 1e-15 });
  const d = tf([1], [1, -0.5], 0.1);
  const w = 2;
  const z = Complex.polar(1, w * 0.1);
  const want = new Complex(1, 0).div(z.sub(0.5));
  const got = d.freqAt(w);
  close(got.re, want.re, { rtol: 1e-14 });
  close(got.im, want.im, { rtol: 1e-14 });
  assert.equal(tf([1], [1, 0]).evaluate(0).re, Infinity);
});

test('stability classification', () => {
  assert.deepEqual(tf([1], [1, 3, 2]).stability(), { stable: true, marginal: false, unstablePoles: 0, boundaryPoles: 0, repeatedBoundary: false });
  const integ = tf([1], [1, 1, 0]).stability();
  assert.ok(!integ.stable && integ.marginal);
  const double = tf([1], [1, 0, 0]).stability();
  assert.ok(!double.stable && !double.marginal && double.repeatedBoundary);
  assert.equal(tf([1], [1, -1]).stability().unstablePoles, 1);
  assert.ok(tf([1], [1, 0, 4]).stability().marginal);
  assert.ok(tf([1], [1, -0.9], 0.1).isStable());
  assert.equal(tf([1], [1, -1.1], 0.1).stability().unstablePoles, 1);
  assert.ok(tf([1], [1, -1], 0.1).stability().marginal);
});

test('minreal cancels coincident poles and zeros', () => {
  const g = tf([1, 3, 2], [1, 6, 11, 6]); // (s+1)(s+2) / ((s+1)(s+2)(s+3))
  const m = g.minreal();
  assert.equal(m.order, 1);
  closeArray(m.den, [1, 3], { rtol: 1e-10 });
  closeArray(m.num, [1], { rtol: 1e-10 });
  const h = tf([1, 5], [1, 3, 2]);
  assert.equal(h.minreal(), h);
});

test('scaling, negation, naming and JSON', () => {
  const g = tf([2], [1, 1]).scale(3).negate().withName('g');
  closeArray(g.num, [-6], { atol: 0 });
  assert.equal(g.name, 'g');
  assert.deepEqual(tf([1], [1, 2], 0.5).toJSON(), { type: 'tf', num: [1], den: [1, 2], ts: 0.5 });
  assert.equal(tf([1, 0], [1, 2, 1]).toString(), '(s) / (s^2 + 2 s + 1)');
  assert.equal(tf([3], [1]).toString(), '3');
  assert.equal(TransferFunction.variable(0.1).toString(), 'z');
  assert.ok(TransferFunction.gain(2).isProper());
});
