import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePolynomial, parseCoefficients, ExpressionError } from '../../src/expr.js';
import { closeArray } from '../helpers.js';

test('plain sums with implicit multiplication', () => {
  assert.deepEqual(parsePolynomial('s^2 + 2 s + 1'), [1, 2, 1]);
  assert.deepEqual(parsePolynomial('2s'), [2, 0]);
  assert.deepEqual(parsePolynomial('3'), [3]);
  assert.deepEqual(parsePolynomial('-s + 4'), [-1, 4]);
  assert.deepEqual(parsePolynomial('s*s*s'), [1, 0, 0, 0]);
  closeArray(parsePolynomial('s^2 + 2*0.5*4 s + 16'), [1, 4, 16], { atol: 0 });
});

test('products and powers of factors', () => {
  assert.deepEqual(parsePolynomial('(s + 1)^2 (s + 10)'), [1, 12, 21, 10]);
  assert.deepEqual(parsePolynomial('s (s + 2)'), [1, 2, 0]);
  assert.deepEqual(parsePolynomial('10 (s - 1)(s + 1)'), [10, 0, -10]);
  assert.deepEqual(parsePolynomial('(s^2 + 1)^0'), [1]);
  assert.deepEqual(parsePolynomial('-(s - 2)'), [-1, 2]);
});

test('numbers, constants and division by constants', () => {
  closeArray(parsePolynomial('1e-3 s + 2.5E2'), [0.001, 250], { atol: 0 });
  closeArray(parsePolynomial('(2*pi*50)^2'), [(2 * Math.PI * 50) ** 2], { rtol: 1e-15 });
  closeArray(parsePolynomial('s/4 + 1/2'), [0.25, 0.5], { atol: 0 });
  closeArray(parsePolynomial('.5 s'), [0.5, 0], { atol: 0 });
});

test('discrete variable', () => {
  closeArray(parsePolynomial('z - 0.9', { variable: 'z' }), [1, -0.9], { atol: 0 });
  assert.throws(() => parsePolynomial('s + 1', { variable: 'z' }), /not the variable/);
  assert.throws(() => parsePolynomial('z + 1'), /not the variable/);
});

test('errors say where the problem is', () => {
  const bad = [
    ['', /empty/],
    ['s +', /ends too early/],
    ['(s + 1', /expected "\)"/],
    ['s^1.5', /whole number/],
    ['s^-1', /whole number/],
    ['1/s', /denominator/],
    ['s / 0', /division by zero/],
    ['s # 2', /unexpected character/],
    ['foo', /unknown name/],
    ['s^99', /larger than/],
    ['s )', /unexpected/],
  ];
  for (const [text, re] of bad) {
    assert.throws(() => parsePolynomial(text), (err) => err instanceof ExpressionError && re.test(err.message), text);
  }
  try {
    parsePolynomial('s + + * 2');
  } catch (err) {
    assert.match(err.message, /at character \d+/);
  }
});

test('coefficient lists or expressions on the command line', () => {
  assert.deepEqual(parseCoefficients('1 2 1'), [1, 2, 1]);
  assert.deepEqual(parseCoefficients('1, -2, 1'), [1, -2, 1]);
  assert.deepEqual(parseCoefficients('[0.5,1e-3]'), [0.5, 0.001]);
  assert.deepEqual(parseCoefficients('(s+1)^2'), [1, 2, 1]);
  assert.deepEqual(parseCoefficients('4'), [4]);
  assert.deepEqual(parseCoefficients('z - 1', { variable: 'z' }), [1, -1]);
});
