import test from 'node:test';
import assert from 'node:assert/strict';
import { TransferFunction } from '../../src/tf.js';
import { StateSpace } from '../../src/ss.js';
import { series, parallel, feedback, negate, chain, commonTs } from '../../src/connect.js';
import { tf2ss, ss2tf } from '../../src/convert.js';
import { close, closeArray } from '../helpers.js';

const tf = (n, d, ts) => new TransferFunction(n, d, { ts });

function sameResponse(a, b, ws = [0.01, 0.3, 1, 4, 30]) {
  for (const w of ws) {
    const x = a.freqAt(w);
    const y = b.freqAt(w);
    const s = Math.max(1e-12, x.abs());
    assert.ok(Math.hypot(x.re - y.re, x.im - y.im) <= 1e-9 * s, `w = ${w}: ${x.toString()} vs ${y.toString()}`);
  }
}

const g1 = tf([1, 2], [1, 3, 5]);
const g2 = tf([4], [1, 1]);
const g3 = tf([2, 1], [1, 7]);

test('transfer function algebra', () => {
  const s = series(g1, g2);
  closeArray(s.num, [4, 8], { atol: 1e-14 });
  closeArray(s.den, [1, 4, 8, 5], { atol: 1e-14 });
  const p = parallel(g1, g2);
  sameResponse(p, { freqAt: (w) => g1.freqAt(w).add(g2.freqAt(w)) });
  const f = feedback(g1, g2);
  sameResponse(f, { freqAt: (w) => g1.freqAt(w).div(g2.freqAt(w).mul(g1.freqAt(w)).add(1)) });
  const pf = feedback(g1, 1, 1);
  sameResponse(pf, { freqAt: (w) => g1.freqAt(w).div(g1.freqAt(w).neg().add(1)) });
});

test('state space connections match transfer function connections', () => {
  for (const [a, b] of [[g1, g2], [g3, g1], [g2, g3]]) {
    const sa = tf2ss(a);
    const sb = tf2ss(b, { form: 'observable' });
    sameResponse(series(sa, sb), series(a, b));
    sameResponse(parallel(sa, sb), parallel(a, b));
    sameResponse(feedback(sa, sb), feedback(a, b));
    sameResponse(feedback(sa, sb, 1), feedback(a, b, 1));
    // mixed
    sameResponse(series(a, sb), series(a, b));
    assert.ok(series(a, sb) instanceof StateSpace);
  }
});

test('feedback with direct feedthrough on both sides solves the algebraic loop', () => {
  const a = tf([2, 1], [1, 3]); // D = 2
  const b = tf([0.5, 2], [1, 4]); // D = 0.5
  const ref = feedback(a, b);
  const ss = feedback(tf2ss(a), tf2ss(b));
  sameResponse(ss, ref);
  closeArray(ss2tf(ss).den, ref.den, { atol: 1e-12 });
  // 1 - D1 D2 = 0 with positive feedback is ill-posed.
  assert.throws(() => feedback(tf2ss(tf([1], [1])), tf2ss(tf([1], [1])), 1), /ill-posed/);
  assert.throws(() => feedback(tf([1], [1]), tf([1], [1]), 1), /ill-posed/);
});

test('static gains and plain numbers connect with anything', () => {
  sameResponse(series(2, g1), g1.scale(2));
  sameResponse(feedback(g1, 3), feedback(g1, TransferFunction.gain(3)));
  const d = tf([0.5], [1, -0.5], 0.1);
  const out = series(d, 2);
  assert.equal(out.ts, 0.1);
  assert.equal(commonTs(TransferFunction.gain(2), d), 0.1);
});

test('mixing sample times is refused', () => {
  const d1 = tf([1], [1, -0.5], 0.1);
  const d2 = tf([1], [1, -0.5], 0.2);
  assert.throws(() => series(d1, g1), /continuous/);
  assert.throws(() => parallel(d1, d2), /ts = 0.2/);
  assert.throws(() => feedback(tf2ss(d1), g1), /cannot connect/);
});

test('negate and chain', () => {
  sameResponse(negate(g1), g1.scale(-1));
  sameResponse(negate(tf2ss(g1)), g1.scale(-1));
  sameResponse(chain(g1, g2, g3), series(series(g1, g2), g3));
});

test('connections with static state-space parts', () => {
  const k = StateSpace.gain(2);
  sameResponse(series(k, tf2ss(g1)), g1.scale(2));
  sameResponse(parallel(k, tf2ss(g2)), parallel(TransferFunction.gain(2), g2));
  sameResponse(feedback(tf2ss(g2), k), feedback(g2, 2));
  const kk = series(k, k);
  assert.equal(kk.nStates, 0);
  close(kk.D[0][0], 4, { atol: 0 });
});
