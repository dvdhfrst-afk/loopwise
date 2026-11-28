// State-space models  x' = A x + B u,  y = C x + D u  (continuous), or
// x[k+1] = A x[k] + B u[k],  y[k] = C x[k] + D u[k]  (discrete, sample time ts).
//
// The class holds multi-input multi-output matrices. Analysis in loopwise is
// single-input single-output, so the evaluation helpers take an input and an
// output index (both default to 0).

import { Complex } from './complex.js';
import * as M from './matrix.js';
import { rootClusters, roots } from './roots.js';
import { classifyPoles } from './tf.js';

export class StateSpace {
  /**
   * @param {number[][]} A n x n
   * @param {number[][]} B n x m
   * @param {number[][]} C p x n
   * @param {number[][]} D p x m
   * @param {{ts?: number, name?: string}} [opts]
   */
  constructor(A, B, C, D, opts = {}) {
    A = toMatrix(A, 'A');
    B = toMatrix(B, 'B');
    C = toMatrix(C, 'C');
    D = toMatrix(D, 'D');
    const n = A.length;
    if (n > 0 && A[0].length !== n) throw new RangeError('A must be square');
    const p = D.length;
    const m = p > 0 ? D[0].length : B.length > 0 ? B[0].length : 0;
    if (p === 0 || m === 0) throw new RangeError('D must have at least one row and one column (use [[0]] for no feedthrough)');
    if (B.length !== n) throw new RangeError(`B must have ${n} rows (one per state)`);
    for (const row of B) if (row.length !== m) throw new RangeError(`B must have ${m} columns (one per input)`);
    if (C.length !== p && !(n === 0 && C.length === 0)) throw new RangeError(`C must have ${p} rows (one per output)`);
    for (const row of C) if (row.length !== n) throw new RangeError(`C must have ${n} columns (one per state)`);
    const ts = opts.ts ?? 0;
    if (!(typeof ts === 'number' && Number.isFinite(ts) && ts >= 0)) {
      throw new RangeError('sample time must be zero (continuous) or a positive number of seconds');
    }
    this.A = A;
    this.B = B;
    this.C = C.length === p ? C : Array.from({ length: p }, () => []);
    this.D = D;
    this.ts = ts;
    this.name = opts.name ?? '';
    this._clusters = null;
  }

  get kind() {
    return 'ss';
  }

  get isDiscrete() {
    return this.ts > 0;
  }

  get nStates() {
    return this.A.length;
  }

  get nInputs() {
    return this.D[0].length;
  }

  get nOutputs() {
    return this.D.length;
  }

  get order() {
    return this.A.length;
  }

  isSiso() {
    return this.nInputs === 1 && this.nOutputs === 1;
  }

  poleClusters() {
    if (!this._clusters) this._clusters = this.nStates === 0 ? [] : rootClusters(M.charpoly(this.A));
    return this._clusters;
  }

  /** Eigenvalues of A, through the characteristic polynomial. */
  poles() {
    return this.nStates === 0 ? [] : roots(M.charpoly(this.A));
  }

  stability() {
    return classifyPoles(this.poleClusters(), this.ts > 0);
  }

  isStable() {
    return this.stability().stable;
  }

  /**
   * C (x I - A)^-1 B + D at a complex point x, for one input and output.
   * The complex system is solved as a real system of twice the size.
   */
  evaluate(x, input = 0, output = 0) {
    x = Complex.from(x);
    const n = this.nStates;
    const d = this.D[output][input];
    if (n === 0) return new Complex(d, 0);
    const big = M.zeros(2 * n, 2 * n);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const a = (i === j ? x.re : 0) - this.A[i][j];
        big[i][j] = a;
        big[i + n][j + n] = a;
      }
      big[i][i + n] = -x.im;
      big[i + n][i] = x.im;
    }
    const rhs = new Array(2 * n).fill(0);
    for (let i = 0; i < n; i++) rhs[i] = this.B[i][input];
    const F = M.lu(big);
    if (F.singular) {
      return new Complex(Infinity, 0);
    }
    const sol = M.luSolve(F, rhs);
    let re = d;
    let im = 0;
    for (let i = 0; i < n; i++) {
      re += this.C[output][i] * sol[i];
      im += this.C[output][i] * sol[i + n];
    }
    return new Complex(re, im);
  }

  freqAt(w, input = 0, output = 0) {
    if (this.ts > 0) return this.evaluate(Complex.polar(1, w * this.ts), input, output);
    return this.evaluate(new Complex(0, w), input, output);
  }

  /**
   * Steady-state gain -C A^-1 B + D (continuous) or C (I - A)^-1 B + D
   * (discrete). Infinity when A (or I - A) is singular.
   */
  dcGain(input = 0, output = 0) {
    const n = this.nStates;
    const d = this.D[output][input];
    if (n === 0) return d;
    const K = this.ts > 0 ? M.sub(M.eye(n), this.A) : M.scale(this.A, -1);
    const F = M.lu(K);
    if (F.singular) return Infinity;
    const x = M.luSolve(F, this.B.map((row) => row[input]));
    let y = d;
    for (let i = 0; i < n; i++) y += this.C[output][i] * x[i];
    return y;
  }

  withName(name) {
    return new StateSpace(this.A, this.B, this.C, this.D, { ts: this.ts, name });
  }

  toJSON() {
    const out = { type: 'ss', A: M.clone(this.A), B: M.clone(this.B), C: M.clone(this.C), D: M.clone(this.D) };
    if (this.ts > 0) out.ts = this.ts;
    return out;
  }

  toString(digits = 6) {
    const f = (v) => Number(v.toPrecision(digits)).toString();
    const show = (name, X) => `${name} =\n` + (X.length === 0 ? '  (empty)\n' : X.map((r) => '  ' + r.map(f).join('  ')).join('\n') + '\n');
    return show('A', this.A) + show('B', this.B) + show('C', this.C) + show('D', this.D) + (this.ts > 0 ? `ts = ${this.ts}\n` : '');
  }

  static gain(k, opts = {}) {
    return new StateSpace([], [], [[]], [[k]], opts);
  }
}

function toMatrix(X, name) {
  if (typeof X === 'number') return [[X]];
  if (!Array.isArray(X)) throw new TypeError(`${name} must be a matrix (array of rows)`);
  if (X.length > 0 && !Array.isArray(X[0])) {
    // A flat array is taken as a single row.
    X = [X];
  }
  for (const row of X) {
    if (!Array.isArray(row)) throw new TypeError(`${name} must be a matrix (array of rows)`);
    for (const v of row) {
      if (typeof v !== 'number' || !Number.isFinite(v)) throw new TypeError(`${name} entries must be finite numbers`);
    }
  }
  return X.map((row) => row.slice());
}
