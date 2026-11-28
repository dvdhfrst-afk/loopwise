// Polynomial root finding.
//
// Method: simultaneous Aberth-Ehrlich iteration on a scaled copy of the
// polynomial, started from Newton polygon estimates of the root moduli.
// After convergence, approximations are grouped with inclusion disks
// (each disk is guaranteed to hold a root and a connected group of k disks
// holds exactly k roots). A group of several approximations is a repeated
// or tightly clustered root; its mean is far better conditioned than the
// individual members, so the group is replaced by the mean and the mean is
// refined with Newton steps on the matching derivative.
//
// The result is exactly conjugate-symmetric: real roots have im === 0 and
// complex roots are returned as exact conjugate pairs.

import { Complex, compareRoots } from './complex.js';
import { trim, isZero } from './poly.js';

const EPS = Number.EPSILON;

/**
 * All roots of a real polynomial (descending coefficients).
 * Repeated roots are returned once per multiplicity.
 * @param {number[]} p
 * @param {{maxIter?: number}} [opts]
 * @returns {Complex[]}
 */
export function roots(p, opts = {}) {
  const out = [];
  for (const c of rootClusters(p, opts)) {
    for (let k = 0; k < c.multiplicity; k++) out.push(c.root);
  }
  return out.sort(compareRoots);
}

/**
 * Roots grouped by multiplicity.
 * @param {number[]} p
 * @param {{maxIter?: number}} [opts]
 * @returns {{root: Complex, multiplicity: number, radius: number, converged: boolean}[]}
 */
export function rootClusters(p, opts = {}) {
  if (!Array.isArray(p) || p.some((c) => !Number.isFinite(c))) {
    throw new RangeError('polynomial coefficients must be finite numbers');
  }
  let t = trim(p);
  if (isZero(t)) throw new RangeError('the zero polynomial has no isolated roots');
  const clusters = [];
  // Exact zero roots.
  let zeros = 0;
  while (t.length > 1 && t[t.length - 1] === 0) {
    t = t.slice(0, -1);
    zeros++;
  }
  if (zeros > 0) clusters.push({ root: new Complex(0, 0), multiplicity: zeros, radius: 0, converged: true });
  const n = t.length - 1;
  if (n === 0) return clusters;
  const a = t.map((c) => c / t[0]); // monic
  if (n === 1) {
    clusters.push({ root: new Complex(-a[1], 0), multiplicity: 1, radius: 0, converged: true });
    return clusters;
  }
  if (n === 2) {
    for (const c of quadratic(a[1], a[2])) clusters.push(c);
    return clusters;
  }

  // Scale s = sigma * t so the constant term has modulus 1.
  const logSigma = Math.log(Math.abs(a[n])) / n;
  const sigma = Math.exp(logSigma);
  const q = new Array(n + 1);
  for (let i = 0; i <= n; i++) {
    const k = n - i; // power of t
    q[i] = a[i] * Math.exp((k - n) * logSigma);
  }

  const z = initialGuesses(q);
  const converged = aberth(q, z, opts.maxIter ?? 400 + 40 * n);
  const groups = groupByInclusion(q, z);

  const scaledClusters = [];
  for (const g of groups) {
    const members = g.map((i) => z[i]);
    let re = 0;
    let im = 0;
    for (const m of members) {
      re += m[0];
      im += m[1];
    }
    re /= members.length;
    im /= members.length;
    let radius = 0;
    for (const m of members) radius = Math.max(radius, Math.hypot(m[0] - re, m[1] - im));
    const m = members.length;
    let center = [re, im];
    if (m === 1) center = polish(q, center);
    else center = polishCluster(q, center, m, Math.max(radius, 1e-12) * 4);
    scaledClusters.push({ center, multiplicity: m, radius: radius + inclusionRadius(q, z, g), converged });
  }

  // Exact conjugate symmetry.
  for (const c of symmetrize(scaledClusters)) {
    clusters.push({
      root: new Complex(c.center[0] * sigma, c.center[1] * sigma),
      multiplicity: c.multiplicity,
      radius: c.radius * sigma,
      converged: c.converged,
    });
  }
  clusters.sort((x, y) => compareRoots(x.root, y.root));
  return clusters;
}

/** Roots of the monic quadratic s^2 + b s + c without cancellation. */
function quadratic(b, c) {
  const disc = b * b - 4 * c;
  if (disc > 0) {
    const sq = Math.sqrt(disc);
    const qv = -(b + (b >= 0 ? sq : -sq)) / 2;
    const r1 = qv;
    const r2 = c / qv;
    return [
      { root: new Complex(r1, 0), multiplicity: 1, radius: 0, converged: true },
      { root: new Complex(r2, 0), multiplicity: 1, radius: 0, converged: true },
    ];
  }
  if (disc === 0) {
    return [{ root: new Complex(-b / 2, 0), multiplicity: 2, radius: 0, converged: true }];
  }
  const re = -b / 2;
  const im = Math.sqrt(-disc) / 2;
  return [
    { root: new Complex(re, im), multiplicity: 1, radius: 0, converged: true },
    { root: new Complex(re, -im), multiplicity: 1, radius: 0, converged: true },
  ];
}

/**
 * Starting points from the upper convex hull of (k, log|q_k|), the Newton
 * polygon. Each hull edge from power k1 to k2 says (k2 - k1) roots have
 * modulus near (|q_k1| / |q_k2|)^(1 / (k2 - k1)).
 */
function initialGuesses(q) {
  const n = q.length - 1;
  const pts = [];
  for (let k = 0; k <= n; k++) {
    const c = q[n - k];
    if (c !== 0) pts.push([k, Math.log(Math.abs(c))]);
  }
  const hull = [];
  for (const pt of pts) {
    while (hull.length >= 2) {
      const [x1, y1] = hull[hull.length - 2];
      const [x2, y2] = hull[hull.length - 1];
      // Keep only left turns (upper hull scanning left to right).
      if ((x2 - x1) * (pt[1] - y1) - (y2 - y1) * (pt[0] - x1) >= 0) hull.pop();
      else break;
    }
    hull.push(pt);
  }
  const z = [];
  const offset = 0.7;
  for (let e = 0; e + 1 < hull.length; e++) {
    const [k1, l1] = hull[e];
    const [k2, l2] = hull[e + 1];
    const cnt = k2 - k1;
    const u = Math.exp((l1 - l2) / cnt);
    for (let j = 0; j < cnt; j++) {
      const ang = (2 * Math.PI * j) / cnt + (2 * Math.PI * k1) / n + offset;
      z.push([u * Math.cos(ang), u * Math.sin(ang)]);
    }
  }
  return z;
}

/**
 * Value of q(z)/q'(z) and a rounding bound for |q(z)|, relative to the
 * evaluation that was used. For |z| > 1 the reversed polynomial is used,
 * which keeps the evaluation well scaled.
 */
function newtonRatio(q, zr, zi) {
  const n = q.length - 1;
  const mod = Math.hypot(zr, zi);
  if (mod <= 1) {
    let pr = q[0];
    let pi = 0;
    let dr = 0;
    let di = 0;
    let bound = Math.abs(q[0]);
    for (let k = 1; k <= n; k++) {
      let t = dr * zr - di * zi + pr;
      di = dr * zi + di * zr + pi;
      dr = t;
      t = pr * zr - pi * zi + q[k];
      pi = pr * zi + pi * zr;
      pr = t;
      bound = bound * mod + Math.abs(q[k]);
    }
    const ratio = complexDiv(pr, pi, dr, di);
    return { ratio, small: Math.hypot(pr, pi) <= 4 * n * EPS * bound };
  }
  // y = 1/z, R(y) = sum q_{n-k} y^k reversed.
  const [yr, yi] = complexDiv(1, 0, zr, zi);
  const ym = 1 / mod;
  let pr = q[n];
  let pi = 0;
  let dr = 0;
  let di = 0;
  let bound = Math.abs(q[n]);
  for (let k = n - 1; k >= 0; k--) {
    let t = dr * yr - di * yi + pr;
    di = dr * yi + di * yr + pi;
    dr = t;
    t = pr * yr - pi * yi + q[k];
    pi = pr * yi + pi * yr;
    pr = t;
    bound = bound * ym + Math.abs(q[k]);
  }
  // q'(z)/q(z) = y (n - y R'(y)/R(y))
  const [rr, ri] = complexDiv(dr, di, pr, pi); // R'/R
  const tr = n - (yr * rr - yi * ri);
  const ti = -(yr * ri + yi * rr);
  const fr = yr * tr - yi * ti;
  const fi = yr * ti + yi * tr;
  const ratio = complexDiv(1, 0, fr, fi);
  return { ratio, small: Math.hypot(pr, pi) <= 4 * n * EPS * bound };
}

function complexDiv(ar, ai, br, bi) {
  if (br === 0 && bi === 0) return [Infinity, 0];
  if (Math.abs(br) >= Math.abs(bi)) {
    const r = bi / br;
    const d = br + bi * r;
    return [(ar + ai * r) / d, (ai - ar * r) / d];
  }
  const r = br / bi;
  const d = br * r + bi;
  return [(ar * r + ai) / d, (ai * r - ar) / d];
}

/** Aberth-Ehrlich iteration in Gauss-Seidel form. Mutates z. */
function aberth(q, z, maxIter) {
  const n = z.length;
  const done = new Array(n).fill(false);
  for (let it = 0; it < maxIter; it++) {
    let active = 0;
    for (let i = 0; i < n; i++) {
      if (done[i]) continue;
      const [zr, zi] = z[i];
      const { ratio, small } = newtonRatio(q, zr, zi);
      if (small) {
        done[i] = true;
        continue;
      }
      active++;
      let sr = 0;
      let si = 0;
      for (let j = 0; j < n; j++) {
        if (j === i) continue;
        const [inv0, inv1] = complexDiv(1, 0, zr - z[j][0], zi - z[j][1]);
        sr += inv0;
        si += inv1;
      }
      let [nr, ni] = ratio;
      if (!Number.isFinite(nr) || !Number.isFinite(ni)) {
        // Derivative vanished: nudge the point and try again next sweep.
        z[i] = [zr + 1e-3 * (1 + Math.abs(zr)), zi + 1e-3 * (1 + Math.abs(zi))];
        continue;
      }
      // w = N / (1 - N * S)
      const dr = 1 - (nr * sr - ni * si);
      const di = -(nr * si + ni * sr);
      const [wr, wi] = complexDiv(nr, ni, dr, di);
      if (Number.isFinite(wr) && Number.isFinite(wi)) z[i] = [zr - wr, zi - wi];
      else z[i] = [zr - nr, zi - ni];
    }
    if (active === 0) return true;
  }
  return false;
}

/** log of the inclusion radius n |q(z_i)| / prod |z_i - z_j|, with a rounding allowance. */
function logRadius(q, z, i) {
  const n = q.length - 1;
  const [zr, zi] = z[i];
  const mod = Math.hypot(zr, zi);
  let pr = q[0];
  let pi = 0;
  let bound = Math.abs(q[0]);
  for (let k = 1; k <= n; k++) {
    const t = pr * zr - pi * zi + q[k];
    pi = pr * zi + pi * zr;
    pr = t;
    bound = bound * mod + Math.abs(q[k]);
  }
  const num = Math.hypot(pr, pi) + 4 * n * EPS * bound;
  let logProd = 0;
  for (let j = 0; j < z.length; j++) {
    if (j === i) continue;
    const d = Math.hypot(zr - z[j][0], zi - z[j][1]);
    if (d === 0) return Infinity;
    logProd += Math.log(d);
  }
  return Math.log(n) + Math.log(num) - logProd;
}

/** Group approximations whose inclusion disks overlap (union-find). */
function groupByInclusion(q, z) {
  const n = z.length;
  const r = z.map((_, i) => Math.exp(Math.min(logRadius(q, z, i), 700)));
  const parent = z.map((_, i) => i);
  const find = (i) => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const d = Math.hypot(z[i][0] - z[j][0], z[i][1] - z[j][1]);
      if (d <= r[i] + r[j]) parent[find(i)] = find(j);
    }
  }
  const map = new Map();
  for (let i = 0; i < n; i++) {
    const root = find(i);
    if (!map.has(root)) map.set(root, []);
    map.get(root).push(i);
  }
  const groups = [];
  for (const g of map.values()) {
    if (g.length === 1) {
      groups.push(g);
      continue;
    }
    // A group that is wide compared with its own modulus is not one cluster
    // (poor convergence or genuinely separate roots with huge disks): keep
    // its members apart rather than averaging distinct roots together.
    let cr = 0;
    let ci = 0;
    for (const i of g) {
      cr += z[i][0];
      ci += z[i][1];
    }
    cr /= g.length;
    ci /= g.length;
    let span = 0;
    for (const i of g) span = Math.max(span, Math.hypot(z[i][0] - cr, z[i][1] - ci));
    if (span <= 0.05 * Math.max(Math.hypot(cr, ci), 1e-3)) groups.push(g);
    else for (const i of g) groups.push([i]);
  }
  return groups;
}

function inclusionRadius(q, z, g) {
  let r = 0;
  for (const i of g) r = Math.max(r, Math.exp(Math.min(logRadius(q, z, i), 700)));
  return Number.isFinite(r) ? r : 0;
}

/** Up to three Newton steps on q, kept only while the residual drops. */
function polish(q, c) {
  let best = c;
  let bestRes = residual(q, c);
  for (let k = 0; k < 3; k++) {
    const { ratio } = newtonRatio(q, best[0], best[1]);
    if (!Number.isFinite(ratio[0]) || !Number.isFinite(ratio[1])) break;
    const next = [best[0] - ratio[0], best[1] - ratio[1]];
    const res = residual(q, next);
    if (!(res < bestRes)) break;
    best = next;
    bestRes = res;
  }
  return best;
}

/**
 * A root of multiplicity m of q is a simple root of the (m-1)-th derivative.
 * Newton on that derivative from the cluster mean; accept the result only
 * while it stays inside the cluster.
 */
function polishCluster(q, c, m, maxMove) {
  let d = q.slice();
  for (let k = 1; k < m; k++) d = derivDesc(d);
  let best = c;
  for (let k = 0; k < 4; k++) {
    const { ratio } = newtonRatio(d.map((v) => v / d[0]), best[0], best[1]);
    if (!Number.isFinite(ratio[0]) || !Number.isFinite(ratio[1])) break;
    const next = [best[0] - ratio[0], best[1] - ratio[1]];
    if (Math.hypot(next[0] - c[0], next[1] - c[1]) > maxMove) break;
    best = next;
    if (Math.hypot(ratio[0], ratio[1]) <= 4 * EPS * Math.max(1, Math.hypot(best[0], best[1]))) break;
  }
  return best;
}

function derivDesc(p) {
  const n = p.length - 1;
  const out = [];
  for (let i = 0; i < n; i++) out.push(p[i] * (n - i));
  return out;
}

function residual(q, c) {
  let pr = q[0];
  let pi = 0;
  for (let k = 1; k < q.length; k++) {
    const t = pr * c[0] - pi * c[1] + q[k];
    pi = pr * c[1] + pi * c[0];
    pr = t;
  }
  return Math.hypot(pr, pi);
}

/**
 * Make the cluster list exactly conjugate-symmetric. Clusters whose
 * imaginary part is within their radius (or rounding level) of the axis
 * become real; the rest are matched with their nearest mirror image and
 * averaged into exact pairs.
 */
function symmetrize(cs) {
  const out = [];
  const upper = [];
  const lower = [];
  for (const c of cs) {
    const [re, im] = c.center;
    const tol = Math.max(c.radius, 64 * EPS * Math.max(1, Math.hypot(re, im)));
    if (Math.abs(im) <= tol) out.push({ ...c, center: [re, 0] });
    else if (im > 0) upper.push(c);
    else lower.push(c);
  }
  const used = new Array(lower.length).fill(false);
  for (const u of upper) {
    let best = -1;
    let bestD = Infinity;
    for (let j = 0; j < lower.length; j++) {
      if (used[j] || lower[j].multiplicity !== u.multiplicity) continue;
      const d = Math.hypot(u.center[0] - lower[j].center[0], u.center[1] + lower[j].center[1]);
      if (d < bestD) {
        bestD = d;
        best = j;
      }
    }
    if (best < 0) {
      // No partner: the polynomial is real, so this must be a real root
      // with a poorly resolved imaginary part.
      out.push({ ...u, center: [u.center[0], 0] });
      continue;
    }
    used[best] = true;
    const l = lower[best];
    const re = (u.center[0] + l.center[0]) / 2;
    const im = (u.center[1] - l.center[1]) / 2;
    const radius = Math.max(u.radius, l.radius);
    out.push({ center: [re, im], multiplicity: u.multiplicity, radius, converged: u.converged && l.converged });
    out.push({ center: [re, -im], multiplicity: u.multiplicity, radius, converged: u.converged && l.converged });
  }
  for (let j = 0; j < lower.length; j++) {
    if (!used[j]) out.push({ ...lower[j], center: [lower[j].center[0], 0] });
  }
  return out;
}
