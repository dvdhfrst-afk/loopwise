import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../../src/matrix.js';
import { roots } from '../../src/roots.js';
import { close, closeArray, closeRoots, rng } from '../helpers.js';

function closeMatrix(A, B, tol, msg = '') {
  assert.equal(A.length, B.length, `${msg} rows`);
  const d = M.maxAbsDiff(A, B);
  const s = Math.max(1, M.normInf(B));
  assert.ok(d <= tol * s, `${msg}: max difference ${d} (scale ${s})`);
}

function randomMatrix(rand, n, scale = 1) {
  return Array.from({ length: n }, () => Array.from({ length: n }, () => (rand() * 2 - 1) * scale));
}

/** Truncated Taylor series, only for small norms. */
function expTaylor(A, terms = 40) {
  const n = A.length;
  let out = M.eye(n);
  let term = M.eye(n);
  for (let k = 1; k < terms; k++) {
    term = M.scale(M.mul(term, A), 1 / k);
    out = M.add(out, term);
  }
  return out;
}

test('construction helpers', () => {
  assert.deepEqual(M.eye(2), [[1, 0], [0, 1]]);
  assert.deepEqual(M.transpose([[1, 2, 3]]), [[1], [2], [3]]);
  assert.deepEqual(M.block([[[[1]], [[2]]], [[[3]], [[4]]]]), [[1, 2], [3, 4]]);
  assert.deepEqual(M.slice([[1, 2, 3], [4, 5, 6]], 0, 2, 1, 3), [[2, 3], [5, 6]]);
  assert.deepEqual(M.fromDiag([1, 2]), [[1, 0], [0, 2]]);
  assert.equal(M.trace([[1, 2], [3, 4]]), 5);
  assert.throws(() => M.mul([[1, 2]], [[1, 2]]), RangeError);
  assert.throws(() => M.assertMatrix([[1, 2], [3]]), TypeError);
});

test('norms', () => {
  const A = [[1, -2], [3, 4]];
  assert.equal(M.norm1(A), 6);
  assert.equal(M.normInf(A), 7);
  close(M.normFro(A), Math.sqrt(30), { rtol: 1e-15 });
});

test('LU solve, inverse and determinant', () => {
  const rand = rng(3);
  for (let n = 1; n <= 8; n++) {
    const A = randomMatrix(rand, n);
    const x = Array.from({ length: n }, () => rand());
    const b = M.mulVec(A, x);
    closeArray(M.solve(A, b), x, { atol: 1e-10 });
    closeMatrix(M.mul(A, M.inv(A)), M.eye(n), 1e-10, `inverse ${n}`);
  }
  close(M.det([[4, 7], [2, 6]]), 10, { rtol: 1e-14 });
  close(M.det([[0, 1], [1, 0]]), -1, { rtol: 1e-15 });
  assert.equal(M.det([]), 1);
  assert.throws(() => M.solve([[1, 2], [2, 4]], [1, 1]), /singular/);
  assert.ok(M.rcond([[1, 0], [0, 1e-14]]) < 1e-13);
});

test('pivoting handles a zero leading entry', () => {
  const A = [[0, 2, 1], [1, 1, 1], [2, 1, 0]];
  const x = M.solve(A, [3, 3, 3]);
  closeArray(M.mulVec(A, x), [3, 3, 3], { atol: 1e-14 });
});

test('matrix exponential: diagonal, nilpotent and rotation generators', () => {
  closeMatrix(M.expm([[1, 0], [0, -2]]), [[Math.E, 0], [0, Math.exp(-2)]], 1e-15);
  // Nilpotent: e^N = I + N + N^2/2 exactly.
  const N = [[0, 2, 5], [0, 0, 3], [0, 0, 0]];
  closeMatrix(M.expm(N), [[1, 2, 5 + 3], [0, 1, 3], [0, 0, 1]], 1e-14);
  for (const theta of [1e-6, 0.3, 2, 30, 300]) {
    const E = M.expm([[0, theta], [-theta, 0]]);
    closeMatrix(E, [[Math.cos(theta), Math.sin(theta)], [-Math.sin(theta), Math.cos(theta)]], 2e-13 * Math.max(1, theta), `rotation ${theta}`);
  }
});

test('matrix exponential matches the Taylor series for small norms (each Pade degree)', () => {
  const rand = rng(11);
  for (const scale of [0.002, 0.05, 0.2, 0.5, 1.2]) {
    const A = randomMatrix(rand, 4, scale);
    closeMatrix(M.expm(A), expTaylor(A), 1e-14, `norm scale ${scale}`);
  }
});

test('matrix exponential with scaling and squaring', () => {
  const rand = rng(5);
  for (const scale of [3, 10, 40]) {
    const A = randomMatrix(rand, 5, scale);
    const E = M.expm(A);
    const Einv = M.expm(M.scale(A, -1));
    const P = M.mul(E, Einv);
    // e^A e^-A = I up to the conditioning of e^A
    const cond = M.normInf(E) * M.normInf(Einv);
    assert.ok(M.maxAbsDiff(P, M.eye(5)) <= 1e-13 * cond, `scale ${scale}`);
    // e^(2A) = (e^A)^2
    closeMatrix(M.expm(M.scale(A, 2)), M.mul(E, E), 1e-11 * cond, `doubling ${scale}`);
  }
});

test('matrix exponential of a stiff stable system decays exactly', () => {
  // Eigenvalues -1 and -1000; e^(A t) = V diag(e^(l t)) V^-1
  const V = [[1, 1], [1, -2]];
  const D = [[-1, 0], [0, -1000]];
  const A = M.mul(M.mul(V, D), M.inv(V));
  for (const t of [1e-3, 0.1, 5]) {
    const E = M.expm(M.scale(A, t));
    const want = M.mul(M.mul(V, M.fromDiag([Math.exp(-t), Math.exp(-1000 * t)])), M.inv(V));
    closeMatrix(E, want, 1e-12, `t = ${t}`);
  }
  assert.deepEqual(M.expm([]), []);
});

test('Hessenberg reduction is a similarity transform', () => {
  const rand = rng(21);
  const A = randomMatrix(rand, 6);
  const H = M.hessenberg(A);
  for (let i = 2; i < 6; i++) for (let j = 0; j < i - 1; j++) assert.equal(H[i][j], 0);
  close(M.trace(H), M.trace(A), { atol: 1e-13 });
  close(M.det(H), M.det(A), { rtol: 1e-11 });
});

test('characteristic polynomial of known matrices', () => {
  closeArray(M.charpoly([[0, 1], [-4, -0.4]]), [1, 0.4, 4], { atol: 1e-15 });
  closeArray(M.charpoly([[1, 2, 3], [4, 5, 6], [7, 8, 10]]), [1, -16, -12, 3], { atol: 1e-12 });
  assert.deepEqual(M.charpoly([]), [1]);
  // Companion matrix of a known polynomial.
  const p = [1, 10, 35, 50, 24]; // (s+1)(s+2)(s+3)(s+4)
  const C = [[-10, -35, -50, -24], [1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0]];
  closeArray(M.charpoly(C), p, { atol: 1e-11 });
  closeRoots(roots(M.charpoly(C)), [-1, -2, -3, -4], 1e-10);
});

test('characteristic polynomial gives eigenvalues of a badly scaled matrix', () => {
  // Diagonal similarity of a known matrix with entries spread over 1e12.
  const base = [[-1, 2, 0], [0, -3, 1], [0, 0, -5]];
  const d = [1, 1e6, 1e-6];
  const A = base.map((row, i) => row.map((v, j) => (v * d[j]) / d[i]));
  closeRoots(roots(M.charpoly(A)), [-1, -3, -5], 1e-9);
  const { matrix } = M.balance(A);
  assert.ok(M.normInf(matrix) < M.normInf(A));
});

test('characteristic polynomial matches det(s I - A) at sample points', () => {
  const rand = rng(99);
  const A = randomMatrix(rand, 7, 3);
  const p = M.charpoly(A);
  for (const s of [0.5, -1.3, 2.2]) {
    const want = M.det(M.sub(M.scale(M.eye(7), s), A));
    let got = 0;
    for (const c of p) got = got * s + c;
    close(got, want, { rtol: 1e-9, atol: 1e-9 });
  }
});
