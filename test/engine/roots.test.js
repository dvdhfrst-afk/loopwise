import test from 'node:test';
import assert from 'node:assert/strict';
import { roots, rootClusters } from '../../src/roots.js';
import * as P from '../../src/poly.js';
import { closeRoots, rng } from '../helpers.js';

test('linear and quadratic cases', () => {
  closeRoots(roots([2, -4]), [2], 0);
  closeRoots(roots([1, 3, 2]), [-1, -2], 1e-15);
  closeRoots(roots([1, 2, 5]), [[-1, 2], [-1, -2]], 1e-15);
  // No cancellation for widely separated real roots.
  const r = roots([1, 1e8, 1]);
  closeRoots(r, [-1e8, -1e-8], 1e-15);
  assert.deepEqual(roots([1, 2, 1]).map((z) => [z.re, z.im]), [[-1, 0], [-1, 0]]);
});

test('exact zero roots are split off', () => {
  const r = roots([1, 3, 2, 0, 0]);
  assert.equal(r.filter((z) => z.re === 0 && z.im === 0).length, 2);
  closeRoots(r, [0, 0, -1, -2], 1e-14);
  assert.deepEqual(roots([5]), []);
  assert.throws(() => roots([0, 0]), RangeError);
  assert.throws(() => roots([1, NaN]), RangeError);
});

test('repeated real roots come back exactly repeated', () => {
  for (const m of [2, 3, 4, 5, 6]) {
    const p = P.pow([1, 1], m);
    const r = roots(p);
    assert.equal(r.length, m);
    for (const z of r) {
      assert.ok(Math.abs(z.re + 1) < 1e-12, `(s+1)^${m}: ${z.re}`);
      assert.equal(z.im, 0);
    }
    const c = rootClusters(p);
    assert.equal(c.length, 1);
    assert.equal(c[0].multiplicity, m);
  }
});

test('mixed multiplicities', () => {
  const p = P.mul(P.pow([1, 1], 3), P.pow([1, 2], 2)); // (s+1)^3 (s+2)^2
  const c = rootClusters(p);
  const byMult = Object.fromEntries(c.map((x) => [x.multiplicity, x.root.re]));
  assert.ok(Math.abs(byMult[3] + 1) < 1e-12);
  assert.ok(Math.abs(byMult[2] + 2) < 1e-12);
});

test('repeated complex pairs', () => {
  const p = P.pow([1, 2, 5], 2); // ((s+1)^2 + 4)^2
  const c = rootClusters(p);
  assert.equal(c.length, 2);
  for (const x of c) {
    assert.equal(x.multiplicity, 2);
    assert.ok(Math.abs(x.root.re + 1) < 1e-12);
    assert.ok(Math.abs(Math.abs(x.root.im) - 2) < 1e-12);
  }
  const pj = P.pow([1, 0, 1], 3); // (s^2 + 1)^3
  const r = roots(pj);
  assert.equal(r.length, 6);
  for (const z of r) {
    assert.ok(Math.abs(z.re) < 1e-12);
    assert.ok(Math.abs(Math.abs(z.im) - 1) < 1e-12);
  }
});

test('close but distinct roots stay distinct', () => {
  const want = [1, 1.001, 1.002];
  const r = roots(P.fromRoots(want));
  closeRoots(r, want, 1e-8);
  const c = rootClusters(P.fromRoots(want));
  assert.equal(c.length, 3);
  // A pair 1e-4 apart in a higher degree polynomial.
  const want2 = [-0.5, -0.5001, -3, [-1, 2], [-1, -2]];
  closeRoots(roots(P.fromRoots(want2)), want2, 1e-8);
});

test('Wilkinson polynomial of degree 12', () => {
  const want = Array.from({ length: 12 }, (_, i) => i + 1);
  const r = roots(P.fromRoots(want));
  closeRoots(r, want, 1e-7);
  for (const z of r) assert.equal(z.im, 0);
});

test('roots spread over many decades', () => {
  const want = [-1e-4, -1e-2, -1, -1e2, -1e4, [-50, 300], [-50, -300]];
  const r = roots(P.fromRoots(want));
  // relative accuracy per root
  for (const w of want) {
    const wr = Array.isArray(w) ? w[0] : w;
    const wi = Array.isArray(w) ? w[1] : 0;
    const m = Math.hypot(wr, wi);
    const best = Math.min(...r.map((z) => Math.hypot(z.re - wr, z.im - wi)));
    assert.ok(best <= 1e-9 * m, `root ${wr}+${wi}j off by ${best}`);
  }
});

test('roots of unity of degree 40', () => {
  const p = [1, ...new Array(39).fill(0), -1];
  const r = roots(p);
  assert.equal(r.length, 40);
  for (const z of r) assert.ok(Math.abs(z.abs() - 1) < 1e-13);
  const angles = r.map((z) => Math.atan2(z.im, z.re)).sort((a, b) => a - b);
  for (let i = 1; i < angles.length; i++) assert.ok(Math.abs(angles[i] - angles[i - 1] - Math.PI / 20) < 1e-11);
});

test('results are conjugate symmetric', () => {
  const rand = rng(7);
  for (let trial = 0; trial < 20; trial++) {
    const n = 3 + Math.floor(rand() * 10);
    const p = [1, ...Array.from({ length: n }, () => rand() * 4 - 2)];
    const r = roots(p);
    assert.equal(r.length, n);
    const pos = r.filter((z) => z.im > 0);
    const neg = r.filter((z) => z.im < 0);
    assert.equal(pos.length, neg.length);
    for (const z of pos) assert.ok(neg.some((w) => w.re === z.re && w.im === -z.im), 'exact conjugate');
    // Residual check relative to the coefficient scale.
    for (const z of r) {
      const v = P.evalAt(p, z).abs();
      let bound = 0;
      for (const c of p) bound = bound * z.abs() + Math.abs(c);
      assert.ok(v <= 1e-11 * bound, `residual ${v} vs ${bound}`);
    }
  }
});

test('random polynomials with known roots, degree up to 16', () => {
  const rand = rng(42);
  for (let trial = 0; trial < 25; trial++) {
    const want = [];
    const n = 2 + Math.floor(rand() * 8);
    for (let k = 0; k < n; k++) {
      if (rand() < 0.5) want.push(-(0.1 + rand() * 10));
      else {
        const re = -(0.1 + rand() * 5);
        const im = 0.1 + rand() * 10;
        want.push([re, im], [re, -im]);
      }
    }
    closeRoots(roots(P.fromRoots(want)), want, 1e-7, `trial ${trial}`);
  }
});

test('sorted least stable first', () => {
  const r = roots(P.fromRoots([-3, 2, [-1, 1], [-1, -1]]));
  assert.deepEqual(r.map((z) => [z.re, z.im]).map(([a, b]) => [Math.round(a * 1e9) / 1e9, Math.round(b * 1e9) / 1e9]), [[2, 0], [-1, 1], [-1, -1], [-3, 0]]);
});
