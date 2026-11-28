// Project files.
//
// A project is a JSON document that names the systems of a design, says
// how they form a feedback loop, lists the analyses to run and the
// requirements the results must meet. See docs/formats.md for the full
// description. This module validates a project (collecting every problem
// with its JSON path), builds the systems and the loop, and writes projects
// back out in a stable, readable layout.

import { Complex } from './complex.js';
import * as P from './poly.js';
import { parsePolynomial } from './expr.js';
import { TransferFunction } from './tf.js';
import { StateSpace } from './ss.js';
import { Pid, FORMS, INTEGRATOR_METHODS, DERIVATIVE_METHODS } from './pid.js';
import { feedback, parallel, series } from './connect.js';
import { c2d, METHODS } from './discretize.js';
import { toTF } from './convert.js';
import { normalizeSignal } from './signals.js';

export const FORMAT_VERSION = 1;
export const SYSTEM_TYPES = ['tf', 'zpk', 'ss', 'pid', 'gain', 'series', 'parallel', 'feedback', 'discretize'];
export const ANALYSIS_TYPES = ['step', 'impulse', 'bode', 'nyquist', 'margins', 'poles', 'errors', 'simulate'];
export const LOOP_TARGETS = ['plant', 'controller', 'sensor', 'prefilter', 'open', 'closed'];

/** Metrics each analysis type exposes to requirements. */
export const METRICS = {
  step: ['riseTime', 'peakTime', 'peak', 'overshoot', 'undershoot', 'settlingTime', 'steadyState', 'steadyStateError'],
  impulse: ['peak', 'peakTime'],
  bode: ['dcGain', 'dcGainDb', 'peakGain', 'peakGainDb', 'peakFrequency', 'bandwidth', 'maxPhase', 'maxPhaseFrequency'],
  nyquist: ['encirclements', 'openLoopUnstable', 'closedLoopUnstable'],
  margins: ['gainMargin', 'gainMarginDb', 'phaseCrossover', 'phaseMargin', 'gainCrossover'],
  poles: ['maxRealPart', 'maxMagnitude', 'minDamping', 'unstablePoles'],
  errors: ['type', 'Kp', 'Kv', 'Ka', 'stepError', 'rampError', 'parabolaError'],
  simulate: ['riseTime', 'peakTime', 'peak', 'overshoot', 'settlingTime', 'finalValue', 'finalError', 'peakOutput', 'peakCommand', 'saturationFraction'],
};

export class ProjectError extends Error {
  /** @param {{path: string, message: string}[]} errors */
  constructor(errors, source = '') {
    const head = errors.slice(0, 5).map((e) => (e.path ? `${e.path}: ${e.message}` : e.message));
    const more = errors.length > 5 ? `\n  ... and ${errors.length - 5} more` : '';
    super(`${source ? source + ': ' : ''}invalid project\n  ${head.join('\n  ')}${more}`);
    this.name = 'ProjectError';
    this.errors = errors;
  }
}

/** Parse project text, reporting JSON syntax errors with a line and column. */
export function parseProjectText(text, source = '') {
  try {
    return JSON.parse(text);
  } catch (err) {
    const m = /position (\d+)/.exec(err.message);
    let where = '';
    if (m) {
      const pos = Number(m[1]);
      const before = text.slice(0, pos);
      const line = before.split('\n').length;
      const col = pos - before.lastIndexOf('\n');
      where = ` at line ${line}, column ${col}`;
    }
    throw new ProjectError([{ path: '', message: `not valid JSON${where}: ${err.message}` }], source);
  }
}

// ---------------------------------------------------------------- validation

class Checker {
  constructor() {
    this.errors = [];
    this.warnings = [];
  }

  error(path, message) {
    this.errors.push({ path, message });
  }

  warn(path, message) {
    this.warnings.push({ path, message });
  }

  number(v, path, { min, max, positive, integer, optional } = {}) {
    if (v === undefined || v === null) {
      if (!optional) this.error(path, 'is required');
      return false;
    }
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      this.error(path, 'must be a finite number');
      return false;
    }
    if (integer && !Number.isInteger(v)) this.error(path, 'must be a whole number');
    else if (positive && !(v > 0)) this.error(path, 'must be greater than zero');
    else if (min !== undefined && v < min) this.error(path, `must be at least ${min}`);
    else if (max !== undefined && v > max) this.error(path, `must be at most ${max}`);
    else return true;
    return false;
  }

  oneOf(v, options, path, optional = true) {
    if (v === undefined || v === null) {
      if (!optional) this.error(path, `is required (one of ${options.join(', ')})`);
      return;
    }
    if (!options.includes(v)) this.error(path, `must be one of ${options.join(', ')} (got ${JSON.stringify(v)})`);
  }

  knownKeys(obj, keys, path) {
    for (const k of Object.keys(obj)) {
      if (!keys.includes(k)) this.warn(path ? `${path}.${k}` : k, 'is not a recognized field and is ignored');
    }
  }
}

const COMMON_SYSTEM_KEYS = ['type', 'description', 'units'];

function checkPolynomial(c, v, path, variable) {
  if (typeof v === 'string') {
    try {
      parsePolynomial(v, { variable });
    } catch (err) {
      c.error(path, err.message);
    }
    return;
  }
  if (!Array.isArray(v) || v.length === 0) {
    c.error(path, 'must be a non-empty array of coefficients (highest power first) or an expression string');
    return;
  }
  v.forEach((x, i) => c.number(x, `${path}[${i}]`));
}

function checkRootList(c, v, path) {
  if (!Array.isArray(v)) {
    c.error(path, 'must be an array of numbers or [re, im] pairs');
    return;
  }
  v.forEach((x, i) => {
    if (typeof x === 'number') c.number(x, `${path}[${i}]`);
    else if (Array.isArray(x) && x.length === 2) {
      c.number(x[0], `${path}[${i}][0]`);
      c.number(x[1], `${path}[${i}][1]`);
    } else c.error(`${path}[${i}]`, 'must be a number or an [re, im] pair');
  });
}

function checkMatrix(c, v, path, { rows, cols } = {}) {
  if (!Array.isArray(v) || (v.length > 0 && !v.every((r) => Array.isArray(r)))) {
    c.error(path, 'must be an array of rows, for example [[0, 1], [-2, -3]]');
    return null;
  }
  const r = v.length;
  const cc = r ? v[0].length : 0;
  for (let i = 0; i < r; i++) {
    if (v[i].length !== cc) {
      c.error(`${path}[${i}]`, `has ${v[i].length} entries but row 0 has ${cc}`);
      return null;
    }
    v[i].forEach((x, j) => c.number(x, `${path}[${i}][${j}]`));
  }
  if (rows !== undefined && r !== rows) c.error(path, `must have ${rows} rows (has ${r})`);
  if (cols !== undefined && r > 0 && cc !== cols) c.error(path, `must have ${cols} columns (has ${cc})`);
  return [r, cc];
}

function checkSystem(c, name, s, path, names) {
  if (!s || typeof s !== 'object' || Array.isArray(s)) {
    c.error(path, 'must be an object with a "type" field');
    return;
  }
  c.oneOf(s.type, SYSTEM_TYPES, `${path}.type`, false);
  if (s.ts !== undefined) c.number(s.ts, `${path}.ts`, { positive: true });
  const variable = s.ts ? 'z' : 's';
  const ref = (v, p) => {
    if (typeof v !== 'string') c.error(p, 'must be the name of another system');
    else if (!names.includes(v)) c.error(p, `refers to "${v}", which is not defined in systems`);
    else if (v === name) c.error(p, 'cannot refer to itself');
  };
  switch (s.type) {
    case 'tf':
      c.knownKeys(s, [...COMMON_SYSTEM_KEYS, 'num', 'den', 'ts'], path);
      checkPolynomial(c, s.num, `${path}.num`, variable);
      checkPolynomial(c, s.den, `${path}.den`, variable);
      break;
    case 'zpk':
      c.knownKeys(s, [...COMMON_SYSTEM_KEYS, 'zeros', 'poles', 'gain', 'ts'], path);
      checkRootList(c, s.zeros ?? [], `${path}.zeros`);
      checkRootList(c, s.poles ?? [], `${path}.poles`);
      c.number(s.gain, `${path}.gain`);
      break;
    case 'ss': {
      c.knownKeys(s, [...COMMON_SYSTEM_KEYS, 'A', 'B', 'C', 'D', 'ts'], path);
      const a = checkMatrix(c, s.A, `${path}.A`);
      const n = a ? a[0] : undefined;
      if (a && a[0] !== a[1] && a[0] > 0) c.error(`${path}.A`, `must be square (is ${a[0]}x${a[1]})`);
      const b = checkMatrix(c, s.B, `${path}.B`, { rows: n });
      checkMatrix(c, s.C, `${path}.C`, { cols: n });
      const d = checkMatrix(c, s.D ?? [[0]], `${path}.D`);
      if (b && d && (b[1] !== 1 || d[0] !== 1 || d[1] !== 1)) {
        c.error(path, 'loopwise analyzes single-input single-output systems: B needs one column and D must be 1x1');
      }
      break;
    }
    case 'pid':
      c.knownKeys(s, [...COMMON_SYSTEM_KEYS, 'form', 'kp', 'ki', 'kd', 'kc', 'ti', 'td', 'tf', 'n', 'b', 'c'], path);
      c.oneOf(s.form ?? 'parallel', FORMS, `${path}.form`);
      try {
        Pid.fromSpec(s);
      } catch (err) {
        c.error(path, err.message);
      }
      break;
    case 'gain':
      c.knownKeys(s, [...COMMON_SYSTEM_KEYS, 'value'], path);
      c.number(s.value, `${path}.value`);
      break;
    case 'series':
    case 'parallel':
      c.knownKeys(s, [...COMMON_SYSTEM_KEYS, 'of'], path);
      if (!Array.isArray(s.of) || s.of.length < 2) c.error(`${path}.of`, 'must list at least two system names');
      else s.of.forEach((v, i) => ref(v, `${path}.of[${i}]`));
      break;
    case 'feedback':
      c.knownKeys(s, [...COMMON_SYSTEM_KEYS, 'forward', 'back', 'sign'], path);
      ref(s.forward, `${path}.forward`);
      if (s.back !== undefined) ref(s.back, `${path}.back`);
      if (s.sign !== undefined && s.sign !== -1 && s.sign !== 1) c.error(`${path}.sign`, 'must be -1 (negative feedback) or 1 (positive)');
      break;
    case 'discretize':
      c.knownKeys(s, [...COMMON_SYSTEM_KEYS, 'of', 'ts', 'method', 'prewarp'], path);
      ref(s.of, `${path}.of`);
      c.number(s.ts, `${path}.ts`, { positive: true });
      c.oneOf(s.method ?? 'zoh', METHODS, `${path}.method`);
      if (s.prewarp !== undefined) c.number(s.prewarp, `${path}.prewarp`, { positive: true });
      break;
    default:
      break;
  }
}

function dependencies(s) {
  if (!s || typeof s !== 'object') return [];
  if (s.type === 'series' || s.type === 'parallel') return Array.isArray(s.of) ? s.of.filter((v) => typeof v === 'string') : [];
  if (s.type === 'feedback') return [s.forward, s.back].filter((v) => typeof v === 'string');
  if (s.type === 'discretize') return typeof s.of === 'string' ? [s.of] : [];
  return [];
}

function findCycle(systems) {
  const state = new Map();
  const stack = [];
  const visit = (n) => {
    if (state.get(n) === 2) return null;
    if (state.get(n) === 1) return stack.slice(stack.indexOf(n)).concat(n);
    state.set(n, 1);
    stack.push(n);
    for (const d of dependencies(systems[n])) {
      if (!(d in systems)) continue;
      const cyc = visit(d);
      if (cyc) return cyc;
    }
    stack.pop();
    state.set(n, 2);
    return null;
  };
  for (const n of Object.keys(systems)) {
    const cyc = visit(n);
    if (cyc) return cyc;
  }
  return null;
}

function checkAnalysis(c, a, path, ctx) {
  if (!a || typeof a !== 'object' || Array.isArray(a)) {
    c.error(path, 'must be an object with a "type" field');
    return;
  }
  c.oneOf(a.type, ANALYSIS_TYPES, `${path}.type`, false);
  if (a.id !== undefined && (typeof a.id !== 'string' || !/^[A-Za-z0-9_.-]+$/.test(a.id))) {
    c.error(`${path}.id`, 'must be a short name made of letters, digits, "-", "_" or "."');
  }
  if (a.of !== undefined) {
    if (typeof a.of !== 'string') c.error(`${path}.of`, 'must be a loop target or a system name');
    else if (LOOP_TARGETS.includes(a.of)) {
      if (!ctx.hasLoop) c.error(`${path}.of`, `"${a.of}" needs a "loop" section`);
      else if ((a.of === 'sensor' || a.of === 'prefilter') && !ctx.loop[a.of]) c.error(`${path}.of`, `the loop has no ${a.of}`);
    } else if (!ctx.names.includes(a.of)) c.error(`${path}.of`, `refers to "${a.of}", which is neither a loop target (${LOOP_TARGETS.join(', ')}) nor a system`);
  } else if (!ctx.hasLoop && a.type !== undefined) {
    c.error(`${path}.of`, 'is required when the project has no loop');
  }
  const common = ['type', 'id', 'of', 'title'];
  switch (a.type) {
    case 'step':
    case 'impulse':
      c.knownKeys(a, [...common, 'tFinal', 'points', 'amplitude', 'riseLimits', 'settleBand'], path);
      c.number(a.tFinal, `${path}.tFinal`, { positive: true, optional: true });
      c.number(a.points, `${path}.points`, { integer: true, min: 2, max: 1e6, optional: true });
      c.number(a.amplitude, `${path}.amplitude`, { optional: true });
      if (a.riseLimits !== undefined) {
        if (!Array.isArray(a.riseLimits) || a.riseLimits.length !== 2) c.error(`${path}.riseLimits`, 'must be [low, high], for example [0.1, 0.9]');
        else if (!(a.riseLimits[0] >= 0 && a.riseLimits[1] <= 1 && a.riseLimits[0] < a.riseLimits[1])) c.error(`${path}.riseLimits`, 'must satisfy 0 <= low < high <= 1');
      }
      if (a.settleBand !== undefined) c.number(a.settleBand, `${path}.settleBand`, { positive: true, max: 0.5 });
      break;
    case 'bode':
    case 'nyquist':
      c.knownKeys(a, [...common, 'wMin', 'wMax', 'points'], path);
      c.number(a.wMin, `${path}.wMin`, { positive: true, optional: true });
      c.number(a.wMax, `${path}.wMax`, { positive: true, optional: true });
      if (a.wMin !== undefined && a.wMax !== undefined && !(a.wMax > a.wMin)) c.error(`${path}.wMax`, 'must be greater than wMin');
      c.number(a.points, `${path}.points`, { integer: true, min: 2, max: 100000, optional: true });
      break;
    case 'margins':
    case 'poles':
    case 'errors':
      c.knownKeys(a, common, path);
      break;
    case 'simulate':
      c.knownKeys(a, ['type', 'id', 'title', 'tFinal', 'dt', 'substeps', 'reference', 'inputDisturbance', 'outputDisturbance', 'limits', 'riseLimits', 'settleBand'], path);
      if (!ctx.hasLoop) c.error(path, 'a simulation needs a "loop" section');
      if (a.of !== undefined) c.error(`${path}.of`, 'does not apply to simulate (it always runs the loop)');
      c.number(a.tFinal, `${path}.tFinal`, { positive: true, optional: true });
      c.number(a.dt, `${path}.dt`, { positive: true, optional: true });
      c.number(a.substeps, `${path}.substeps`, { integer: true, min: 1, max: 100000, optional: true });
      for (const k of ['reference', 'inputDisturbance', 'outputDisturbance']) {
        if (a[k] === undefined) continue;
        try {
          normalizeSignal(a[k], `${path}.${k}`);
        } catch (err) {
          c.error(`${path}.${k}`, err.message.replace(`${path}.${k}`, '').trim() || err.message);
        }
      }
      if (a.limits !== undefined && a.limits !== null) checkLimits(c, a.limits, `${path}.limits`);
      break;
    default:
      break;
  }
}

function checkLimits(c, l, path) {
  if (typeof l !== 'object' || Array.isArray(l)) {
    c.error(path, 'must be an object such as {"min": -10, "max": 10}');
    return;
  }
  c.knownKeys(l, ['min', 'max'], path);
  const okMin = c.number(l.min, `${path}.min`, { optional: true });
  const okMax = c.number(l.max, `${path}.max`, { optional: true });
  if (okMin && okMax && !(l.min < l.max)) c.error(path, 'min must be less than max');
}

/**
 * Validate a parsed project.
 * @returns {{errors: {path: string, message: string}[], warnings: {path: string, message: string}[]}}
 */
export function validateProject(obj) {
  const c = new Checker();
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    c.error('', 'a project must be a JSON object');
    return { errors: c.errors, warnings: c.warnings };
  }
  c.knownKeys(obj, ['loopwise', 'name', 'description', 'systems', 'loop', 'analyses', 'requirements'], '');
  if (obj.loopwise !== undefined && obj.loopwise !== FORMAT_VERSION) {
    c.error('loopwise', `format version ${JSON.stringify(obj.loopwise)} is not supported (this build reads version ${FORMAT_VERSION})`);
  }
  if (obj.name !== undefined && typeof obj.name !== 'string') c.error('name', 'must be a string');
  const systems = obj.systems;
  if (!systems || typeof systems !== 'object' || Array.isArray(systems)) {
    c.error('systems', 'is required: an object mapping names to system descriptions');
    return { errors: c.errors, warnings: c.warnings };
  }
  const names = Object.keys(systems);
  if (names.length === 0) c.error('systems', 'must define at least one system');
  for (const n of names) {
    if (!/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(n)) c.error(`systems.${n}`, 'names must start with a letter or "_" and use letters, digits, "_", "-" or "."');
    if (LOOP_TARGETS.includes(n)) c.error(`systems.${n}`, `"${n}" names a loop target (plant, controller, sensor, prefilter, open, closed); pick another name`);
    checkSystem(c, n, systems[n], `systems.${n}`, names);
  }
  const cyc = findCycle(systems);
  if (cyc) c.error('systems', `systems refer to each other in a cycle: ${cyc.join(' -> ')}`);

  const loop = obj.loop;
  const hasLoop = loop !== undefined && loop !== null;
  if (hasLoop) {
    if (typeof loop !== 'object' || Array.isArray(loop)) c.error('loop', 'must be an object');
    else {
      c.knownKeys(loop, ['plant', 'controller', 'sensor', 'prefilter', 'sampleTime', 'discretization', 'pidMethods', 'limits', 'feedback'], 'loop');
      for (const k of ['plant', 'controller', 'sensor', 'prefilter']) {
        const v = loop[k];
        if (v === undefined || v === null) {
          if (k === 'plant' || k === 'controller') c.error(`loop.${k}`, 'is required');
          continue;
        }
        if (typeof v !== 'string' || !names.includes(v)) c.error(`loop.${k}`, `must name a system (got ${JSON.stringify(v)})`);
      }
      if (loop.sampleTime !== undefined && loop.sampleTime !== null) c.number(loop.sampleTime, 'loop.sampleTime', { positive: true });
      c.oneOf(loop.discretization, ['tustin', 'zoh'], 'loop.discretization');
      if (loop.pidMethods !== undefined) {
        const pm = loop.pidMethods;
        if (typeof pm !== 'object' || pm === null) c.error('loop.pidMethods', 'must be an object such as {"integrator": "backward", "derivative": "backward"}');
        else {
          c.knownKeys(pm, ['integrator', 'derivative'], 'loop.pidMethods');
          c.oneOf(pm.integrator, INTEGRATOR_METHODS, 'loop.pidMethods.integrator');
          c.oneOf(pm.derivative, DERIVATIVE_METHODS, 'loop.pidMethods.derivative');
        }
      }
      if (loop.limits !== undefined && loop.limits !== null) checkLimits(c, loop.limits, 'loop.limits');
      c.oneOf(loop.feedback, ['negative', 'positive'], 'loop.feedback');
    }
  }

  const analyses = obj.analyses ?? [];
  if (!Array.isArray(analyses)) c.error('analyses', 'must be an array');
  else {
    const ctx = { hasLoop, loop: hasLoop ? loop : {}, names };
    analyses.forEach((a, i) => checkAnalysis(c, a, `analyses[${i}]`, ctx));
    const ids = analysisIds(analyses);
    const seen = new Set();
    ids.forEach((id, i) => {
      if (seen.has(id)) c.error(`analyses[${i}].id`, `duplicate analysis id "${id}"`);
      seen.add(id);
    });
    const reqs = obj.requirements ?? [];
    if (!Array.isArray(reqs)) c.error('requirements', 'must be an array');
    else {
      reqs.forEach((r, i) => {
        const p = `requirements[${i}]`;
        if (!r || typeof r !== 'object') {
          c.error(p, 'must be an object');
          return;
        }
        c.knownKeys(r, ['analysis', 'metric', 'min', 'max', 'label'], p);
        const idx = ids.indexOf(r.analysis);
        if (idx < 0) c.error(`${p}.analysis`, `must be the id of an analysis (ids: ${ids.join(', ') || 'none'})`);
        else {
          const type = analyses[idx].type;
          const allowed = METRICS[type] ?? [];
          if (!allowed.includes(r.metric)) c.error(`${p}.metric`, `"${r.metric}" is not a ${type} metric (use ${allowed.join(', ')})`);
        }
        const okMin = c.number(r.min, `${p}.min`, { optional: true });
        const okMax = c.number(r.max, `${p}.max`, { optional: true });
        if (r.min === undefined && r.max === undefined) c.error(p, 'needs a min, a max or both');
        if (okMin && okMax && r.min > r.max) c.error(p, 'min must not exceed max');
      });
    }
  }
  return { errors: c.errors, warnings: c.warnings };
}

/** Analysis ids: the given id, or the type (numbered when a type repeats). */
export function analysisIds(analyses) {
  const counts = {};
  for (const a of analyses) if (a && !a.id && a.type) counts[a.type] = (counts[a.type] ?? 0) + 1;
  const seen = {};
  return analyses.map((a) => {
    if (!a) return '';
    if (a.id) return a.id;
    if (counts[a.type] === 1) return a.type;
    seen[a.type] = (seen[a.type] ?? 0) + 1;
    return `${a.type}-${seen[a.type]}`;
  });
}

// ------------------------------------------------------------------ building

function polyFrom(v, variable) {
  return typeof v === 'string' ? parsePolynomial(v, { variable }) : v;
}

function rootFrom(v) {
  return Array.isArray(v) ? new Complex(v[0], v[1]) : new Complex(v, 0);
}

function buildOne(spec, get) {
  const ts = spec.ts ?? 0;
  const variable = ts > 0 ? 'z' : 's';
  switch (spec.type) {
    case 'tf':
      return new TransferFunction(polyFrom(spec.num, variable), polyFrom(spec.den, variable), { ts });
    case 'zpk':
      return TransferFunction.fromZpk((spec.zeros ?? []).map(rootFrom), (spec.poles ?? []).map(rootFrom), spec.gain, { ts });
    case 'ss':
      return new StateSpace(spec.A, spec.B, spec.C, spec.D ?? [[0]], { ts });
    case 'pid':
      return Pid.fromSpec(spec);
    case 'gain':
      return TransferFunction.gain(spec.value);
    case 'series': {
      let out = asLti(get(spec.of[0]));
      for (let i = 1; i < spec.of.length; i++) out = series(out, asLti(get(spec.of[i])));
      return out;
    }
    case 'parallel': {
      let out = asLti(get(spec.of[0]));
      for (let i = 1; i < spec.of.length; i++) out = parallel(out, asLti(get(spec.of[i])));
      return out;
    }
    case 'feedback':
      return feedback(asLti(get(spec.forward)), spec.back ? asLti(get(spec.back)) : 1, spec.sign ?? -1);
    case 'discretize': {
      const src = asLti(get(spec.of));
      return c2d(src, spec.ts, { method: spec.method ?? 'zoh', prewarp: spec.prewarp });
    }
    default:
      throw new RangeError(`unknown system type ${spec.type}`);
  }
}

/** A PID stands for its continuous transfer function inside connections. */
export function asLti(sys) {
  return sys instanceof Pid ? sys.toTF() : sys;
}

/**
 * A validated, built project.
 */
export class Project {
  constructor(obj) {
    this.raw = obj;
    this.name = obj.name ?? 'untitled';
    this.description = obj.description ?? '';
    this.systems = new Map();
    const errors = [];
    const building = new Set();
    const get = (name) => {
      if (this.systems.has(name)) return this.systems.get(name);
      if (building.has(name)) throw new RangeError(`cycle at ${name}`);
      building.add(name);
      try {
        const sys = buildOne(obj.systems[name], get);
        if (sys.name !== undefined && !(sys instanceof Pid)) sys.name = name;
        this.systems.set(name, sys);
        return sys;
      } finally {
        building.delete(name);
      }
    };
    for (const name of Object.keys(obj.systems)) {
      try {
        get(name);
      } catch (err) {
        if (!(err instanceof RangeError || err instanceof TypeError)) throw err;
        if (!errors.some((e) => e.path === `systems.${name}`)) errors.push({ path: `systems.${name}`, message: err.message });
      }
    }
    if (errors.length) throw new ProjectError(errors);
    this.loop = obj.loop ? normalizeLoop(obj.loop) : null;
    const ids = analysisIds(obj.analyses ?? []);
    this.analyses = (obj.analyses ?? []).map((a, i) => ({ ...a, id: ids[i] }));
    this.requirements = (obj.requirements ?? []).map((r) => ({ ...r }));
    if (this.loop) {
      try {
        this.loopModels();
      } catch (err) {
        if (!(err instanceof RangeError || err instanceof TypeError)) throw err;
        throw new ProjectError([{ path: 'loop', message: err.message }]);
      }
    }
  }

  system(name) {
    if (!this.systems.has(name)) throw new RangeError(`no system named "${name}"`);
    return this.systems.get(name);
  }

  /** The loop's parts as models, discretized when the loop is sampled. */
  loopModels() {
    if (!this.loop) throw new RangeError('the project has no loop');
    if (this._loopModels) return this._loopModels;
    const L = this.loop;
    const plant = asLti(this.system(L.plant));
    const ctrlRaw = this.system(L.controller);
    const sensor = L.sensor ? asLti(this.system(L.sensor)) : null;
    const prefilter = L.prefilter ? asLti(this.system(L.prefilter)) : null;
    const Tc = L.sampleTime;
    if (plant.ts > 0 && !(Tc > 0)) throw new RangeError(`the plant is discrete (ts = ${plant.ts} s); set loop.sampleTime to ${plant.ts}`);
    if (plant.ts > 0 && Math.abs(plant.ts - Tc) > 1e-12 * Tc) throw new RangeError(`loop.sampleTime (${Tc} s) must equal the plant sample time (${plant.ts} s)`);
    if (sensor && sensor.ts > 0 && plant.ts === 0) throw new RangeError('a continuous plant needs a continuous sensor');
    if (prefilter && prefilter.ts > 0 && plant.ts === 0) throw new RangeError('a continuous plant needs a continuous prefilter');
    const pidMethods = { integrator: L.pidMethods.integrator, derivative: L.pidMethods.derivative };
    let ctrlFeedback;
    let ctrlReference;
    if (ctrlRaw instanceof Pid) {
      const refPart = new Pid({ kp: ctrlRaw.kp * ctrlRaw.b, ki: ctrlRaw.ki, kd: ctrlRaw.kd * ctrlRaw.c, tf: ctrlRaw.tf });
      const fb = new Pid({ kp: ctrlRaw.kp, ki: ctrlRaw.ki, kd: ctrlRaw.kd, tf: ctrlRaw.tf });
      if (Tc > 0) {
        ctrlFeedback = fb.discretize(Tc, pidMethods);
        ctrlReference = refPart.discretize(Tc, pidMethods);
      } else {
        ctrlFeedback = fb.toTF();
        ctrlReference = refPart.toTF();
      }
    } else if (Tc > 0) {
      ctrlFeedback = ctrlRaw.ts > 0 ? ctrlRaw : c2d(ctrlRaw, Tc, { method: L.discretization });
      if (ctrlRaw.ts > 0 && Math.abs(ctrlRaw.ts - Tc) > 1e-12 * Tc) throw new RangeError(`the controller sample time (${ctrlRaw.ts} s) differs from loop.sampleTime (${Tc} s)`);
      ctrlReference = ctrlFeedback;
    } else {
      if (ctrlRaw.ts > 0) throw new RangeError('a discrete controller needs loop.sampleTime');
      ctrlFeedback = ctrlRaw;
      ctrlReference = ctrlRaw;
    }
    let plantD = plant;
    let plantSensorD = sensor ? series(plant, sensor) : plant;
    let prefilterD = prefilter;
    if (Tc > 0 && plant.ts === 0) {
      plantD = c2d(plant, Tc, { method: 'zoh' });
      plantSensorD = sensor ? c2d(series(plant, sensor), Tc, { method: 'zoh' }) : plantD;
      prefilterD = prefilter ? c2d(prefilter, Tc, { method: 'zoh' }) : null;
    }
    this._loopModels = {
      plant,
      controller: ctrlRaw,
      sensor,
      prefilter,
      sampleTime: Tc,
      controllerFeedback: toTF(ctrlFeedback),
      controllerReference: toTF(ctrlReference),
      plantDiscrete: toTF(plantD),
      plantSensorDiscrete: toTF(plantSensorD),
      prefilterDiscrete: prefilterD ? toTF(prefilterD) : null,
      sign: L.feedback === 'positive' ? 1 : -1,
    };
    return this._loopModels;
  }

  /** Loop transfer function L = C P H (discrete when the loop is sampled). */
  openLoop() {
    const m = this.loopModels();
    const L = toTF(series(m.controllerFeedback, m.plantSensorDiscrete));
    return m.sign === 1 ? L.negate() : L;
  }

  /**
   * Reference to output, F Cr P / (1 + L) with L = C P H (sampled when the
   * loop is sampled). Cr is the controller's reference path, which differs
   * from its feedback path only through PID setpoint weights.
   *
   * With D_L the denominator and N_L the numerator of L, 1 + L = (D_L + N_L) / D_L
   * and D_L = D_C D_PH. When the reference and feedback paths share the
   * controller denominator and the sensor denominator divides out exactly,
   * T = N_Cr N_P D_H / (D_L + N_L) is formed directly with no spurious
   * pole and zero pairs. Otherwise the full product is cancelled numerically.
   */
  closedLoop() {
    const m = this.loopModels();
    const L = this.openLoop();
    const Cr = m.controllerReference;
    const Cy = m.controllerFeedback;
    const Pd = m.plantDiscrete;
    const PH = m.plantSensorDiscrete;
    const ts = L.ts;
    const charPoly = P.add(L.den, L.num);
    if (P.isZero(charPoly)) throw new RangeError('the closed loop is ill-posed (1 + L is identically zero)');
    // Put the reference path over the feedback path's denominator when it
    // divides it exactly (a setpoint weight of zero drops the derivative
    // filter pole from the reference path, for example).
    let crNum = Cr.num;
    let shared = P.equal(Cr.den, Cy.den, 1e-12);
    if (!shared) {
      const { q, r } = P.divmod(Cy.den, Cr.den);
      if (P.maxAbs(r) <= 1e-12 * P.maxAbs(Cy.den)) {
        crNum = P.mul(Cr.num, q);
        shared = true;
      }
    }
    let num;
    let den;
    let cancel = false;
    if (shared) {
      const { q, r } = P.divmod(PH.den, Pd.den);
      if (P.maxAbs(r) <= 1e-12 * P.maxAbs(PH.den)) {
        num = P.mul(P.mul(crNum, Pd.num), q);
        den = charPoly;
      } else {
        num = P.mul(P.mul(crNum, Pd.num), PH.den);
        den = P.mul(Pd.den, charPoly);
        cancel = true;
      }
    } else {
      num = P.mul(P.mul(Cr.num, Pd.num), L.den);
      den = P.mul(P.mul(Cr.den, Pd.den), charPoly);
      cancel = true;
    }
    let T = new TransferFunction(P.isZero(num) ? [0] : num, den, { ts });
    if (cancel) T = T.minreal(1e-7);
    if (m.prefilterDiscrete) T = toTF(series(m.prefilterDiscrete, T));
    return T;
  }

  /** Resolve an analysis target to a model. */
  target(of) {
    if (of === undefined || of === null) of = this.loop ? 'closed' : Object.keys(this.raw.systems)[0];
    if (LOOP_TARGETS.includes(of)) {
      const m = this.loopModels();
      switch (of) {
        case 'plant':
          return m.plant;
        case 'controller':
          return m.sampleTime > 0 ? m.controllerFeedback : asLti(m.controller);
        case 'sensor':
          return m.sensor;
        case 'prefilter':
          return m.prefilter;
        case 'open':
          return this.openLoop();
        default:
          return this.closedLoop();
      }
    }
    return asLti(this.system(of));
  }

  /** Everything the simulator needs, from the loop section. */
  loopSpec(overrides = {}) {
    const m = this.loopModels();
    const ctrl = m.controller instanceof Pid
      ? { kind: 'pid', pid: m.controller, integrator: this.loop.pidMethods.integrator, derivative: this.loop.pidMethods.derivative }
      : { kind: 'lti', sys: m.controller };
    return {
      plant: m.plant,
      controller: ctrl,
      sensor: m.sensor,
      prefilter: m.prefilter,
      sampleTime: m.sampleTime > 0 ? m.sampleTime : null,
      discretization: this.loop.discretization,
      limits: overrides.limits === undefined ? this.loop.limits : overrides.limits,
      feedbackSign: m.sign,
    };
  }
}

function normalizeLoop(l) {
  return {
    plant: l.plant,
    controller: l.controller,
    sensor: l.sensor ?? null,
    prefilter: l.prefilter ?? null,
    sampleTime: l.sampleTime ?? 0,
    discretization: l.discretization ?? 'tustin',
    pidMethods: { integrator: l.pidMethods?.integrator ?? 'backward', derivative: l.pidMethods?.derivative ?? 'backward' },
    limits: l.limits ?? null,
    feedback: l.feedback ?? 'negative',
  };
}

/**
 * Validate and build. Throws ProjectError listing every problem.
 * @returns {Project}
 */
export function loadProject(obj, source = '') {
  const { errors } = validateProject(obj);
  if (errors.length) throw new ProjectError(errors, source);
  try {
    return new Project(obj);
  } catch (err) {
    if (err instanceof ProjectError && source) throw new ProjectError(err.errors, source);
    throw err;
  }
}

// ------------------------------------------------------------------- writing

/**
 * Serialize a project with two-space indentation, keeping arrays of
 * numbers (coefficients, matrix rows, root pairs) on one line.
 */
export function serializeProject(obj) {
  return format(obj, '') + '\n';
}

function isFlat(v) {
  return Array.isArray(v) && v.every((x) => typeof x === 'number' || (Array.isArray(x) && x.every((y) => typeof y === 'number') && x.length <= 2));
}

function format(v, indent) {
  if (Array.isArray(v)) {
    if (v.length === 0) return '[]';
    if (isFlat(v) && v.every((x) => typeof x === 'number')) return `[${v.map(numText).join(', ')}]`;
    if (isFlat(v)) return `[${v.map((x) => format(x, indent)).join(', ')}]`;
    if (v.every((x) => Array.isArray(x) && x.every((y) => typeof y === 'number'))) {
      const inner = indent + '  ';
      return `[\n${v.map((x) => inner + format(x, inner)).join(',\n')}\n${indent}]`;
    }
    const inner = indent + '  ';
    return `[\n${v.map((x) => inner + format(x, inner)).join(',\n')}\n${indent}]`;
  }
  if (v && typeof v === 'object') {
    const keys = Object.keys(v).filter((k) => v[k] !== undefined);
    if (keys.length === 0) return '{}';
    const inner = indent + '  ';
    return `{\n${keys.map((k) => `${inner}${JSON.stringify(k)}: ${format(v[k], inner)}`).join(',\n')}\n${indent}}`;
  }
  if (typeof v === 'number') return numText(v);
  return JSON.stringify(v);
}

function numText(x) {
  if (!Number.isFinite(x)) return 'null';
  return JSON.stringify(x);
}
