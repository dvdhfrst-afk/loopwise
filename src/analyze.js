// Run the analyses of a project and check its requirements.
//
// The same functions back the command line, the JSON API and the web UI,
// so all three report identical numbers.

import { toTF } from './convert.js';
import * as F from './freq.js';
import { margins as marginsOf, bandwidth } from './margins.js';
import { errorConstants } from './metrics.js';
import { impulse, stepInfo } from './response.js';
import { simulateLoop } from './sim.js';
import { finalValue, isStep, normalizeSignal, describeSignal } from './signals.js';
import { METRICS } from './project.js';

/** Damping ratio and natural frequency of a pole (continuous or discrete). */
export function poleInfo(p, ts = 0) {
  let s = p;
  if (ts > 0) {
    const m = p.abs();
    if (m === 0) return { re: p.re, im: p.im, wn: Infinity, zeta: 1 };
    s = { re: Math.log(m) / ts, im: Math.atan2(p.im, p.re) / ts };
  }
  const wn = Math.hypot(s.re, s.im);
  const zeta = wn === 0 ? -Math.sign(s.re) || 1 : -s.re / wn;
  return { re: p.re, im: p.im, wn, zeta };
}

/** One-line description of a system for reports. */
export function describeSystem(sys) {
  const tf = toTF(sys);
  return { text: tf.toString(), num: [...tf.num], den: [...tf.den], ts: tf.ts, order: tf.order };
}

function stepAnalysis(project, a) {
  const sys = project.target(a.of);
  const amp = a.amplitude ?? 1;
  const res = stepInfo(sys, { tFinal: a.tFinal, points: a.points, amplitude: amp, riseLimits: a.riseLimits, settleBand: a.settleBand });
  const m = res.metrics;
  const summary = {
    stable: res.stable,
    steadyState: res.final,
    riseTime: m.riseTime,
    peakTime: m.peakTime,
    peak: m.peak,
    overshoot: m.overshoot,
    undershoot: m.undershoot,
    settlingTime: m.settlingTime,
    settled: m.settled,
  };
  const of = a.of ?? (project.loop ? 'closed' : undefined);
  if (of === 'closed') summary.steadyStateError = amp - res.final;
  const warnings = [];
  if (!res.stable) warnings.push('the system is not stable, so steady-state metrics are not defined');
  else if (!m.settled) warnings.push('the response has not settled by the final time; increase tFinal');
  return { data: { t: res.t, y: res.y }, summary, warnings, system: describeSystem(sys) };
}

function impulseAnalysis(project, a) {
  const sys = project.target(a.of);
  const res = impulse(sys, { tFinal: a.tFinal, points: a.points, amplitude: a.amplitude ?? 1 });
  let k = 0;
  for (let i = 1; i < res.y.length; i++) if (Math.abs(res.y[i]) > Math.abs(res.y[k])) k = i;
  return {
    data: { t: res.t, y: res.y },
    summary: { peak: res.y[k], peakTime: res.t[k], directTerm: res.directTerm },
    warnings: res.directTerm ? ['the system has direct feedthrough; its impulse at t = 0 is reported as directTerm'] : [],
    system: describeSystem(sys),
  };
}

function bodeAnalysis(project, a) {
  const sys = project.target(a.of);
  const grid = { wMin: a.wMin, wMax: a.wMax, points: a.points };
  const b = F.bode(sys, grid);
  const tf = toTF(sys);
  const dc = tf.dcGain();
  const pk = F.peakGain(tf, grid);
  const phMax = F.phaseExtremum(tf, 'max', grid);
  const summary = {
    dcGain: dc,
    dcGainDb: 20 * Math.log10(Math.abs(dc)),
    peakGain: pk.gain,
    peakGainDb: pk.gainDb,
    peakFrequency: pk.w,
    peakAtEdge: pk.atEdge,
    bandwidth: bandwidth(tf),
    maxPhase: phMax.phase,
    maxPhaseFrequency: phMax.w,
  };
  return { data: { w: b.w, magDb: b.magDb, phase: b.phase }, summary, warnings: [], system: describeSystem(sys) };
}

function nyquistAnalysis(project, a) {
  const sys = project.target(a.of ?? 'open');
  const ny = F.nyquist(sys, { wMin: a.wMin, wMax: a.wMax, points: a.points });
  const enc = F.encirclements(sys);
  const warnings = [];
  if (enc.onBoundary) warnings.push('the closed loop has poles on the stability boundary; the encirclement count is undefined');
  return {
    data: { w: ny.w, re: ny.re, im: ny.im },
    summary: {
      encirclements: enc.encirclements,
      openLoopUnstable: enc.openLoopUnstable,
      closedLoopUnstable: enc.closedLoopUnstable,
      closedLoopStable: enc.closedLoopUnstable === 0,
    },
    warnings,
    system: describeSystem(sys),
  };
}

function marginsAnalysis(project, a) {
  const sys = project.target(a.of ?? 'open');
  const m = marginsOf(sys);
  const warnings = [];
  if (!m.closedLoopStable) warnings.push('the closed loop is unstable; margins describe how far it is from the boundary, not robustness');
  if (m.allPass) warnings.push('|L| = 1 at every frequency, so there is no isolated gain crossover');
  return {
    data: {},
    summary: {
      gainMargin: m.gainMargin,
      gainMarginDb: m.gainMarginDb,
      phaseCrossover: m.phaseCrossover,
      phaseMargin: m.phaseMargin,
      gainCrossover: m.gainCrossover,
      closedLoopStable: m.closedLoopStable,
      gainMargins: m.gainMargins,
      phaseMargins: m.phaseMargins,
    },
    warnings,
    system: describeSystem(sys),
  };
}

function polesAnalysis(project, a) {
  const sys = project.target(a.of);
  const tf = toTF(sys);
  const ts = tf.ts;
  const clusters = tf.poleClusters();
  const poles = clusters.map((c) => ({ ...poleInfo(c.root, ts), multiplicity: c.multiplicity }));
  const zeros = tf.isZero() ? [] : tf.zeros().map((z) => ({ re: z.re, im: z.im }));
  const stab = tf.stability();
  let maxRe = -Infinity;
  let maxMag = 0;
  let minZeta = Infinity;
  for (const p of poles) {
    maxRe = Math.max(maxRe, p.re);
    maxMag = Math.max(maxMag, Math.hypot(p.re, p.im));
    minZeta = Math.min(minZeta, p.zeta);
  }
  return {
    data: {},
    summary: {
      poles,
      zeros,
      gain: tf.gain(),
      dcGain: tf.dcGain(),
      stable: stab.stable,
      marginal: stab.marginal,
      unstablePoles: stab.unstablePoles,
      maxRealPart: poles.length ? maxRe : NaN,
      maxMagnitude: poles.length ? maxMag : NaN,
      minDamping: poles.length ? minZeta : NaN,
    },
    warnings: [],
    system: describeSystem(sys),
  };
}

function errorsAnalysis(project, a) {
  const sys = toTF(project.target(a.of ?? 'open'));
  const e = errorConstants(sys);
  const cl = marginsOf(sys).closedLoopStable;
  return {
    data: {},
    summary: { ...e, closedLoopStable: cl },
    warnings: cl ? [] : ['the closed loop is unstable, so these steady-state errors are never reached'],
    system: describeSystem(sys),
  };
}

function simulateAnalysis(project, a) {
  const ref = normalizeSignal(a.reference ?? { kind: 'step', amplitude: 1 }, 'reference');
  const loop = project.loopSpec({ limits: a.limits });
  const closed = project.closedLoop();
  let tFinal = a.tFinal;
  if (!tFinal) {
    const start = Array.isArray(ref) ? Math.max(0, ...ref.map((r) => r.start ?? 0)) : ref.start ?? 0;
    tFinal = defaultSimTime(closed) + start;
  }
  // The linear steady state, which saturation does not change for a loop that settles.
  let final;
  const fv = finalValue(ref);
  const stable = closed.stability().stable;
  if (stable && Number.isFinite(fv)) final = closed.dcGain() * fv;
  const sim = simulateLoop(loop, {
    tFinal,
    dt: a.dt,
    substeps: a.substeps,
    reference: ref,
    inputDisturbance: a.inputDisturbance,
    outputDisturbance: a.outputDisturbance,
    final,
    riseLimits: a.riseLimits,
    settleBand: a.settleBand,
  });
  const step = isStep(ref);
  const m = sim.metrics;
  let peakOutput = 0;
  for (const v of sim.y) peakOutput = Math.max(peakOutput, Math.abs(v));
  const summary = {
    reference: describeSignal(ref),
    finalValue: sim.y[sim.y.length - 1],
    finalError: sim.e[sim.e.length - 1],
    peakOutput,
    peakCommand: sim.peakCommand,
    saturationFraction: sim.saturation.fraction,
    saturatedFrom: sim.saturation.first,
    saturatedUntil: sim.saturation.last,
    internalStep: sim.h,
    sampleTime: sim.sampleTime,
  };
  if (step) {
    Object.assign(summary, {
      riseTime: m.riseTime,
      peakTime: m.peakTime,
      peak: m.peak,
      overshoot: m.overshoot,
      settlingTime: m.settlingTime,
    });
  }
  const warnings = [];
  if (!stable) warnings.push('the linear closed loop is unstable');
  if (sim.saturation.fraction > 0) warnings.push(`the actuator is at a limit for ${(100 * sim.saturation.fraction).toFixed(1)}% of the samples`);
  const data = { t: sim.t, r: sim.r, y: sim.y, u: sim.u, uSat: sim.uSat, e: sim.e };
  if (sim.integral) data.integral = sim.integral;
  return { data, summary, warnings, system: describeSystem(closed) };
}

function defaultSimTime(closed) {
  const poles = closed.poles();
  let slow = Infinity;
  for (const p of poles) {
    const sigma = closed.ts > 0 ? -Math.log(Math.max(p.abs(), 1e-300)) / closed.ts : -p.re;
    if (sigma > 0) slow = Math.min(slow, sigma);
  }
  if (!Number.isFinite(slow)) return 10;
  const t = 8 / slow;
  const e = Math.floor(Math.log10(t));
  const base = 10 ** e;
  for (const m of [1, 2, 5, 10]) if (m * base >= t) return m * base;
  return 10 * base;
}

const RUNNERS = {
  step: stepAnalysis,
  impulse: impulseAnalysis,
  bode: bodeAnalysis,
  nyquist: nyquistAnalysis,
  margins: marginsAnalysis,
  poles: polesAnalysis,
  errors: errorsAnalysis,
  simulate: simulateAnalysis,
};

/** Run one analysis description against a project. */
export function runAnalysis(project, a) {
  const run = RUNNERS[a.type];
  if (!run) throw new RangeError(`unknown analysis type '${a.type}'`);
  const of = a.type === 'simulate' ? 'loop' : a.of ?? defaultTarget(project, a.type);
  const head = { id: a.id ?? a.type, type: a.type, of, title: a.title ?? '' };
  try {
    return { ...head, ok: true, ...run(project, { ...a, of: a.type === 'simulate' ? undefined : of }) };
  } catch (err) {
    if (!(err instanceof RangeError || err instanceof TypeError)) throw err;
    return { ...head, ok: false, error: err.message, data: {}, summary: {}, warnings: [] };
  }
}

function defaultTarget(project, type) {
  if (!project.loop) return Object.keys(project.raw.systems)[0];
  return type === 'margins' || type === 'nyquist' || type === 'errors' ? 'open' : 'closed';
}

/** The analyses to run when a project lists none. */
export function defaultAnalyses(project) {
  if (project.loop) {
    return [
      { type: 'step', id: 'step', of: 'closed' },
      { type: 'bode', id: 'bode', of: 'open' },
      { type: 'margins', id: 'margins', of: 'open' },
      { type: 'nyquist', id: 'nyquist', of: 'open' },
    ];
  }
  const first = Object.keys(project.raw.systems)[0];
  return [
    { type: 'step', id: 'step', of: first },
    { type: 'bode', id: 'bode', of: first },
    { type: 'poles', id: 'poles', of: first },
  ];
}

/**
 * Compare results with the project's requirements.
 * @returns {{label: string, analysis: string, metric: string, value: number, min?: number, max?: number, pass: boolean}[]}
 */
export function checkRequirements(project, results) {
  const out = [];
  for (const r of project.requirements) {
    const res = results.find((x) => x.id === r.analysis);
    const value = res && res.ok ? metricValue(res, r.metric) : NaN;
    let pass = Number.isFinite(value) || value === Infinity || value === -Infinity;
    if (r.min !== undefined && !(value >= r.min)) pass = false;
    if (r.max !== undefined && !(value <= r.max)) pass = false;
    if (Number.isNaN(value)) pass = false;
    out.push({
      label: r.label ?? `${r.analysis}.${r.metric}`,
      analysis: r.analysis,
      metric: r.metric,
      value,
      min: r.min,
      max: r.max,
      pass,
    });
  }
  return out;
}

function metricValue(res, metric) {
  if (res.type === 'simulate' && metric === 'finalValue') return res.summary.finalValue;
  const v = res.summary[metric];
  if (typeof v === 'boolean') return v ? 1 : 0;
  return typeof v === 'number' ? v : NaN;
}

/**
 * Run every analysis of a project (or its defaults) and its requirements.
 * @param {import('./project.js').Project} project
 * @param {{only?: string[]}} [opts]
 */
export function runProject(project, opts = {}) {
  let list = project.analyses.length ? project.analyses : defaultAnalyses(project);
  if (opts.only && opts.only.length) {
    const unknown = opts.only.filter((id) => !list.some((a) => a.id === id));
    if (unknown.length) throw new RangeError(`no analysis with id ${unknown.map((u) => `"${u}"`).join(', ')} (ids: ${list.map((a) => a.id).join(', ')})`);
    list = list.filter((a) => opts.only.includes(a.id));
  }
  const results = list.map((a) => runAnalysis(project, a));
  const requirements = opts.only && opts.only.length ? [] : checkRequirements(project, results);
  return {
    name: project.name,
    description: project.description,
    results,
    requirements,
    passed: requirements.every((r) => r.pass) && results.every((r) => r.ok),
  };
}

/**
 * The numbers the UI metrics panel shows for a loop: margins of L, step
 * metrics and bandwidth of the closed loop, steady-state error constants
 * and the closed-loop poles.
 */
export function loopSummary(project, opts = {}) {
  const L = project.openLoop();
  const T = project.closedLoop();
  const m = marginsOf(L);
  const st = stepInfo(T, { tFinal: opts.tFinal, points: opts.points ?? 600 });
  const e = errorConstants(L);
  return {
    sampled: L.ts > 0,
    sampleTime: L.ts,
    open: describeSystem(L),
    closed: describeSystem(T),
    margins: {
      gainMargin: m.gainMargin,
      gainMarginDb: m.gainMarginDb,
      phaseCrossover: m.phaseCrossover,
      phaseMargin: m.phaseMargin,
      gainCrossover: m.gainCrossover,
    },
    closedLoopStable: m.closedLoopStable,
    closedLoopPoles: T.poleClusters().map((c) => ({ ...poleInfo(c.root, T.ts), multiplicity: c.multiplicity })),
    step: { ...st.metrics, t: st.t, y: st.y },
    bandwidth: bandwidth(T),
    errors: e,
  };
}

export { METRICS };
