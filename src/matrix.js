// Small dense matrices.
//
// A matrix is an array of row arrays of numbers: [[1, 2], [3, 4]].
// Vectors are plain arrays. The sizes here are the sizes of control
// problems (a handful to a few dozen states), so the routines favor clarity
// and numerical care over blocking or cache tricks. Nothing mutates its
// arguments unless the name says so.

export function zeros(r, c = r) {
  const out = new Array(r);
  for (let i = 0; i < r; i++) out[i] = new Array(c).fill(0);
  return out;
}

export function eye(n) {
  const out = zeros(n, n);
  for (let i = 0; i < n; i++) out[i][i] = 1;
  return out;
}

export function clone(A) {
  return A.map((row) => row.slice());
}

export function rows(A) {
  return A.length;
}

export function cols(A) {
  return A.length === 0 ? 0 : A[0].length;
}

export function size(A) {
  return [rows(A), cols(A)];
}

/** Check that A is a well-formed matrix of finite numbers. Throws otherwise. */
export function assertMatrix(A, name = 'matrix') {
  if (!Array.isArray(A)) throw new TypeError(`${name} must be an array of rows`);
  const c = A.length ? A[0].length : 0;
  for (let i = 0; i < A.length; i++) {
    if (!Array.isArray(A[i]) || A[i].length !== c) throw new TypeError(`${name} rows must all have ${c} entries`);
    for (const v of A[i]) if (typeof v !== 'number' || !Number.isFinite(v)) throw new TypeError(`${name} entries must be finite numbers`);
  }
  return A;
}

export function fromDiag(d) {
  const out = zeros(d.length, d.length);
  for (let i = 0; i < d.length; i++) out[i][i] = d[i];
  return out;
}

export function diag(A) {
  const n = Math.min(rows(A), cols(A));
  const out = new Array(n);
  for (let i = 0; i < n; i++) out[i] = A[i][i];
  return out;
}

export function transpose(A) {
  const r = rows(A);
  const c = cols(A);
  const out = zeros(c, r);
  for (let i = 0; i < r; i++) for (let j = 0; j < c; j++) out[j][i] = A[i][j];
  return out;
}

export function add(A, B) {
  checkSame(A, B, 'add');
  return A.map((row, i) => row.map((v, j) => v + B[i][j]));
}

export function sub(A, B) {
  checkSame(A, B, 'sub');
  return A.map((row, i) => row.map((v, j) => v - B[i][j]));
}

export function scale(A, k) {
  return A.map((row) => row.map((v) => v * k));
}

/** A + k I */
export function addIdentity(A, k) {
  const out = clone(A);
  for (let i = 0; i < out.length; i++) out[i][i] += k;
  return out;
}

export function mul(A, B) {
  const r = rows(A);
  const n = cols(A);
  if (n !== rows(B)) throw new RangeError(`mul: ${r}x${n} times ${rows(B)}x${cols(B)}`);
  const c = cols(B);
  const out = zeros(r, c);
  for (let i = 0; i < r; i++) {
    const Ai = A[i];
    const Oi = out[i];
    for (let k = 0; k < n; k++) {
      const a = Ai[k];
      if (a === 0) continue;
      const Bk = B[k];
      for (let j = 0; j < c; j++) Oi[j] += a * Bk[j];
    }
  }
  return out;
}

export function mulVec(A, x) {
  const r = rows(A);
  if (cols(A) !== x.length) throw new RangeError('mulVec: size mismatch');
  const out = new Array(r).fill(0);
  for (let i = 0; i < r; i++) {
    let s = 0;
    const Ai = A[i];
    for (let k = 0; k < x.length; k++) s += Ai[k] * x[k];
    out[i] = s;
  }
  return out;
}

export function trace(A) {
  let s = 0;
  for (let i = 0; i < rows(A); i++) s += A[i][i];
  return s;
}

export function norm1(A) {
  let m = 0;
  for (let j = 0; j < cols(A); j++) {
    let s = 0;
    for (let i = 0; i < rows(A); i++) s += Math.abs(A[i][j]);
    m = Math.max(m, s);
  }
  return m;
}

export function normInf(A) {
  let m = 0;
  for (const row of A) {
    let s = 0;
    for (const v of row) s += Math.abs(v);
    m = Math.max(m, s);
  }
  return m;
}

export function normFro(A) {
  let s = 0;
  for (const row of A) for (const v of row) s += v * v;
  return Math.sqrt(s);
}

export function maxAbsDiff(A, B) {
  checkSame(A, B, 'maxAbsDiff');
  let m = 0;
  for (let i = 0; i < rows(A); i++) for (let j = 0; j < cols(A); j++) m = Math.max(m, Math.abs(A[i][j] - B[i][j]));
  return m;
}

/** Horizontal concatenation [A B ...]. */
export function hstack(...mats) {
  const r = rows(mats[0]);
  for (const M of mats) if (rows(M) !== r) throw new RangeError('hstack: row counts differ');
  const out = [];
  for (let i = 0; i < r; i++) out.push([].concat(...mats.map((M) => M[i])));
  return out;
}

/** Vertical concatenation [A; B; ...]. */
export function vstack(...mats) {
  const c = cols(mats.find((M) => rows(M) > 0) ?? mats[0]);
  const out = [];
  for (const M of mats) {
    if (rows(M) > 0 && cols(M) !== c) throw new RangeError('vstack: column counts differ');
    for (const row of M) out.push(row.slice());
  }
  return out;
}

/** Block matrix from a grid of matrices, for example block([[A, B], [C, D]]). */
export function block(grid) {
  return vstack(...grid.map((row) => hstack(...row)));
}

/** Rows r0..r1-1 and columns c0..c1-1. */
export function slice(A, r0, r1, c0, c1) {
  const out = [];
  for (let i = r0; i < r1; i++) out.push(A[i].slice(c0, c1));
  return out;
}

export function column(v) {
  return v.map((x) => [x]);
}

export function rowVector(v) {
  return [v.slice()];
}

/**
 * LU factorization with partial pivoting, P A = L U, stored compactly.
 * @returns {{lu: number[][], perm: number[], sign: number, singular: boolean, n: number}}
 */
export function lu(A) {
  const n = rows(A);
  if (cols(A) !== n) throw new RangeError('lu: matrix must be square');
  const a = clone(A);
  const perm = Array.from({ length: n }, (_, i) => i);
  let sign = 1;
  let singular = false;
  const scaleRef = Math.max(normInf(A), Number.MIN_VALUE);
  for (let k = 0; k < n; k++) {
    let p = k;
    let best = Math.abs(a[k][k]);
    for (let i = k + 1; i < n; i++) {
      const v = Math.abs(a[i][k]);
      if (v > best) {
        best = v;
        p = i;
      }
    }
    if (best <= Number.EPSILON * scaleRef * n * 1e-3 || best === 0) {
      singular = true;
      if (best === 0) continue;
    }
    if (p !== k) {
      [a[p], a[k]] = [a[k], a[p]];
      [perm[p], perm[k]] = [perm[k], perm[p]];
      sign = -sign;
    }
    const piv = a[k][k];
    for (let i = k + 1; i < n; i++) {
      const f = a[i][k] / piv;
      if (f === 0) continue;
      a[i][k] = f;
      const ai = a[i];
      const ak = a[k];
      for (let j = k + 1; j < n; j++) ai[j] -= f * ak[j];
    }
  }
  return { lu: a, perm, sign, singular, n };
}

/** Solve A x = b (b a vector) or A X = B (B a matrix) from an LU factorization. */
export function luSolve(F, b) {
  if (Array.isArray(b[0])) {
    const X = transpose(b).map((col) => luSolve(F, col));
    return transpose(X);
  }
  const { lu: a, perm, n } = F;
  const x = new Array(n);
  for (let i = 0; i < n; i++) x[i] = b[perm[i]];
  for (let i = 0; i < n; i++) {
    let s = x[i];
    for (let j = 0; j < i; j++) s -= a[i][j] * x[j];
    x[i] = s;
  }
  for (let i = n - 1; i >= 0; i--) {
    let s = x[i];
    for (let j = i + 1; j < n; j++) s -= a[i][j] * x[j];
    if (a[i][i] === 0) throw new RangeError('matrix is singular');
    x[i] = s / a[i][i];
  }
  return x;
}

/** Solve A X = B. Throws a RangeError when A is singular to working precision. */
export function solve(A, B) {
  const F = lu(A);
  if (F.singular) throw new RangeError('matrix is singular to working precision');
  return luSolve(F, B);
}

export function inv(A) {
  return solve(A, eye(rows(A)));
}

export function det(A) {
  const n = rows(A);
  if (n === 0) return 1;
  const F = lu(A);
  let d = F.sign;
  for (let i = 0; i < n; i++) d *= F.lu[i][i];
  return d;
}

/** Reciprocal condition number estimate in the 1-norm (exact inverse, small matrices only). */
export function rcond(A) {
  try {
    const Ai = inv(A);
    const k = norm1(A) * norm1(Ai);
    return k === 0 ? 0 : 1 / k;
  } catch {
    return 0;
  }
}

// Pade coefficients for the matrix exponential (Higham 2005, Table 10.4).
const PADE = {
  3: [120, 60, 12, 1],
  5: [30240, 15120, 3360, 420, 30, 1],
  7: [17297280, 8648640, 1995840, 277200, 25200, 1512, 56, 1],
  9: [17643225600, 8821612800, 2075673600, 302702400, 30270240, 2162160, 110880, 3960, 90, 1],
  13: [
    64764752532480000, 32382376266240000, 7771770303897600, 1187353796428800, 129060195264000,
    10559470521600, 670442572800, 33522128640, 1323241920, 40840800, 960960, 16380, 182, 1,
  ],
};
// Largest 1-norm for which each degree meets double precision backward error.
const THETA = { 3: 1.495585217958292e-2, 5: 2.539398330063230e-1, 7: 9.504178996162932e-1, 9: 2.097847961257068, 13: 5.371920351148152 };

/**
 * Matrix exponential by scaling and squaring with a Pade approximant
 * (Higham, "The scaling and squaring method for the matrix exponential
 * revisited", 2005). The degree is the cheapest of 3, 5, 7, 9 and 13 that
 * meets double precision for the 1-norm of A; otherwise A is scaled by 2^-s
 * until degree 13 applies and the result is squared s times.
 */
export function expm(A) {
  const n = rows(A);
  if (n === 0) return [];
  if (cols(A) !== n) throw new RangeError('expm: matrix must be square');
  const nrm = norm1(A);
  if (!Number.isFinite(nrm)) throw new RangeError('expm: matrix has non-finite entries');
  for (const m of [3, 5, 7, 9]) {
    if (nrm <= THETA[m]) return padeLow(A, m);
  }
  const s = Math.max(0, Math.ceil(Math.log2(nrm / THETA[13])));
  const As = s > 0 ? scale(A, 2 ** -s) : A;
  let X = pade13(As);
  for (let k = 0; k < s; k++) X = mul(X, X);
  return X;
}

function combine(terms, n) {
  // sum of c_k * M_k, terms = [[c, M], ...], M null means identity
  const out = zeros(n, n);
  for (const [c, M] of terms) {
    if (M === null) {
      for (let i = 0; i < n; i++) out[i][i] += c;
    } else {
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) out[i][j] += c * M[i][j];
    }
  }
  return out;
}

function padeLow(A, m) {
  const n = rows(A);
  const b = PADE[m];
  const A2 = mul(A, A);
  const pows = [null, A2];
  for (let k = 2; 2 * k <= m - 1; k++) pows.push(mul(pows[k - 1], A2));
  // pows[k] = A^(2k), pows[0] = I
  const oddTerms = [];
  const evenTerms = [];
  for (let k = 0; 2 * k <= m; k++) {
    evenTerms.push([b[2 * k], pows[k]]);
    if (2 * k + 1 <= m) oddTerms.push([b[2 * k + 1], pows[k]]);
  }
  const U = mul(A, combine(oddTerms, n));
  const V = combine(evenTerms, n);
  return solve(sub(V, U), add(V, U));
}

function pade13(A) {
  const n = rows(A);
  const b = PADE[13];
  const A2 = mul(A, A);
  const A4 = mul(A2, A2);
  const A6 = mul(A4, A2);
  const U1 = combine([[b[13], A6], [b[11], A4], [b[9], A2]], n);
  const U2 = combine([[b[7], A6], [b[5], A4], [b[3], A2], [b[1], null]], n);
  const U = mul(A, add(mul(A6, U1), U2));
  const V1 = combine([[b[12], A6], [b[10], A4], [b[8], A2]], n);
  const V2 = combine([[b[6], A6], [b[4], A4], [b[2], A2], [b[0], null]], n);
  const V = add(mul(A6, V1), V2);
  return solve(sub(V, U), add(V, U));
}

/**
 * Diagonal similarity scaling (Parlett and Reinsch) that evens out row and
 * column norms. Returns the balanced matrix and the scale factors d, with
 * balanced = D^-1 A D.
 */
export function balance(A) {
  const n = rows(A);
  const a = clone(A);
  const d = new Array(n).fill(1);
  const RADIX = 2;
  let changed = true;
  let sweeps = 0;
  while (changed && sweeps < 100) {
    changed = false;
    sweeps++;
    for (let i = 0; i < n; i++) {
      let c = 0;
      let r = 0;
      for (let j = 0; j < n; j++) {
        if (j === i) continue;
        c += Math.abs(a[j][i]);
        r += Math.abs(a[i][j]);
      }
      if (c === 0 || r === 0) continue;
      let g = r / RADIX;
      let f = 1;
      const s = c + r;
      while (c < g) {
        f *= RADIX;
        c *= RADIX * RADIX;
      }
      g = r * RADIX;
      while (c > g) {
        f /= RADIX;
        c /= RADIX * RADIX;
      }
      if ((c + r) / f < 0.95 * s) {
        changed = true;
        d[i] *= f;
        for (let j = 0; j < n; j++) a[i][j] /= f;
        for (let j = 0; j < n; j++) a[j][i] *= f;
      }
    }
  }
  return { matrix: a, d };
}

/** Reduce to upper Hessenberg form by Householder similarity transforms. */
export function hessenberg(A) {
  const n = rows(A);
  if (cols(A) !== n) throw new RangeError('hessenberg: matrix must be square');
  const H = clone(A);
  for (let k = 0; k < n - 2; k++) {
    const m = n - k - 1;
    const v = new Array(m);
    let alpha = 0;
    for (let i = 0; i < m; i++) {
      v[i] = H[k + 1 + i][k];
      alpha += v[i] * v[i];
    }
    alpha = Math.sqrt(alpha);
    if (alpha === 0) continue;
    if (v[0] > 0) alpha = -alpha;
    v[0] -= alpha;
    let vv = 0;
    for (let i = 0; i < m; i++) vv += v[i] * v[i];
    if (vv === 0) continue;
    const beta = 2 / vv;
    for (let j = k; j < n; j++) {
      let s = 0;
      for (let i = 0; i < m; i++) s += v[i] * H[k + 1 + i][j];
      s *= beta;
      for (let i = 0; i < m; i++) H[k + 1 + i][j] -= s * v[i];
    }
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let j = 0; j < m; j++) s += H[i][k + 1 + j] * v[j];
      s *= beta;
      for (let j = 0; j < m; j++) H[i][k + 1 + j] -= s * v[j];
    }
    H[k + 1][k] = alpha;
    for (let i = k + 2; i < n; i++) H[i][k] = 0;
  }
  return H;
}

/**
 * Characteristic polynomial det(s I - A), descending coefficients.
 * The matrix is balanced and reduced to Hessenberg form, then the
 * determinant recursion for Hessenberg matrices is applied, which is far
 * better behaved than the Faddeev-LeVerrier recurrence.
 */
export function charpoly(A) {
  const n = rows(A);
  if (n === 0) return [1];
  if (cols(A) !== n) throw new RangeError('charpoly: matrix must be square');
  const H = hessenberg(balance(A).matrix);
  const p = [[1]];
  for (let k = 1; k <= n; k++) {
    // 1-based recursion on the leading k x k block.
    let pk = polyMul([1, -H[k - 1][k - 1]], p[k - 1]);
    let prod = 1;
    for (let i = k - 1; i >= 1; i--) {
      prod *= H[i][i - 1];
      if (prod === 0) break;
      const c = H[i - 1][k - 1] * prod;
      if (c !== 0) pk = polySubScaled(pk, p[i - 1], c);
    }
    p.push(pk);
  }
  return p[n];
}

function polyMul(a, b) {
  const out = new Array(a.length + b.length - 1).fill(0);
  for (let i = 0; i < a.length; i++) for (let j = 0; j < b.length; j++) out[i + j] += a[i] * b[j];
  return out;
}

function polySubScaled(a, b, c) {
  const out = a.slice();
  const off = a.length - b.length;
  for (let i = 0; i < b.length; i++) out[off + i] -= c * b[i];
  return out;
}

function checkSame(A, B, op) {
  if (rows(A) !== rows(B) || cols(A) !== cols(B)) {
    throw new RangeError(`${op}: ${rows(A)}x${cols(A)} and ${rows(B)}x${cols(B)} differ in size`);
  }
}
