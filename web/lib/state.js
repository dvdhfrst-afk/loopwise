// The editor's view of a project: which fields the side panel shows, how
// they map back into the project JSON, and the scale of the gain sliders.
// Pure functions over plain objects, tested in Node.

import { parseCoefficients, ExpressionError } from '../../src/expr.js';
import { Pid, FORMS } from '../../src/pid.js';
import { LOOP_TARGETS } from '../../src/project.js';

export const PID_FIELDS = {
  parallel: [
    { key: 'kp', label: 'Proportional gain kp', slider: true },
    { key: 'ki', label: 'Integral gain ki', unit: '1/s', slider: true },
    { key: 'kd', label: 'Derivative gain kd', unit: 's', slider: true },
    { key: 'tf', label: 'Derivative filter tf', unit: 's' },
  ],
  standard: [
    { key: 'kp', label: 'Gain kp', slider: true },
    { key: 'ti', label: 'Integral time ti', unit: 's', slider: true, optional: true },
    { key: 'td', label: 'Derivative time td', unit: 's', slider: true },
    { key: 'n', label: 'Filter ratio n = td / tf', optional: true },
  ],
  series: [
    { key: 'kc', label: 'Gain kc', slider: true },
    { key: 'ti', label: 'Integral time ti', unit: 's', slider: true, optional: true },
    { key: 'td', label: 'Derivative time td', unit: 's', slider: true },
    { key: 'n', label: 'Filter ratio n = td / tf', optional: true },
  ],
};

export const WEIGHT_FIELDS = [
  { key: 'b', label: 'Setpoint weight b (proportional)' },
  { key: 'c', label: 'Setpoint weight c (derivative)' },
];

/** Text for a polynomial field: expressions stay as typed, arrays become lists. */
export function polyText(v) {
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) return v.map((x) => String(x)).join(' ');
  return '';
}

/**
 * Parse a polynomial field. Plain coefficient lists are stored as arrays,
 * anything else as the expression text (so it stays readable in the file).
 * @returns {{value?: number[]|string, error?: string}}
 */
export function parsePolyField(text, variable = 's') {
  const t = String(text ?? '').trim();
  if (!t) return { error: 'enter coefficients such as "1 2 1" or an expression such as "(s + 1)^2"' };
  try {
    const coeffs = parseCoefficients(t, { variable });
    if (/^[\s\d.,eE+\-[\]]+$/.test(t)) return { value: coeffs };
    return { value: t };
  } catch (err) {
    if (err instanceof ExpressionError || err instanceof RangeError) return { error: err.message };
    throw err;
  }
}

/** Parse an optional number field ("" means not set). */
export function parseNumberField(text, { optional = false, positive = false, min } = {}) {
  const t = String(text ?? '').trim();
  if (!t) return optional ? { value: null } : { error: 'enter a number' };
  const v = Number(t);
  if (!Number.isFinite(v)) return { error: `"${t}" is not a number` };
  if (positive && !(v > 0)) return { error: 'must be greater than zero' };
  if (min !== undefined && v < min) return { error: `must be at least ${min}` };
  return { value: v };
}

function numText(v) {
  return v === null || v === undefined ? '' : String(v);
}

/** Describe one system for the editor. Types the panel cannot edit are read-only. */
function systemEditor(name, spec) {
  if (!spec) return null;
  const base = { name, type: spec.type, ts: numText(spec.ts) };
  switch (spec.type) {
    case 'tf':
      return { ...base, kind: 'tf', num: polyText(spec.num), den: polyText(spec.den) };
    case 'gain':
      return { ...base, kind: 'gain', value: numText(spec.value) };
    case 'pid': {
      const form = spec.form ?? 'parallel';
      const fields = {};
      for (const f of PID_FIELDS[form]) fields[f.key] = numText(spec[f.key] ?? (f.optional ? null : 0));
      if (form === 'parallel') fields.tf = numText(spec.tf ?? 0);
      for (const w of WEIGHT_FIELDS) fields[w.key] = numText(spec[w.key] ?? 1);
      return { ...base, kind: 'pid', form, fields };
    }
    default:
      return { ...base, kind: 'other' };
  }
}

/**
 * Everything the side panel shows for a project.
 */
export function editorFromProject(obj) {
  const systems = obj.systems ?? {};
  const loop = obj.loop ?? null;
  const ed = {
    name: obj.name ?? 'untitled',
    hasLoop: !!loop,
    plant: null,
    controller: null,
    sensor: null,
    focus: null,
    loop: null,
  };
  if (loop) {
    ed.plant = systemEditor(loop.plant, systems[loop.plant]);
    ed.controller = systemEditor(loop.controller, systems[loop.controller]);
    ed.sensor = loop.sensor ? systemEditor(loop.sensor, systems[loop.sensor]) : null;
    ed.loop = {
      sampleTime: numText(loop.sampleTime),
      min: numText(loop.limits?.min),
      max: numText(loop.limits?.max),
      discretization: loop.discretization ?? 'tustin',
    };
  } else {
    const first = Object.keys(systems)[0];
    ed.focus = systemEditor(first, systems[first]);
  }
  return ed;
}

/**
 * Write one edited field back into a copy of the project. Returns
 * {project} or {error} with a message for the field.
 * @param {object} obj project
 * @param {'plant'|'controller'|'sensor'|'focus'|'loop'} part
 * @param {string} key field name
 * @param {string} text field text
 */
export function applyField(obj, part, key, text) {
  const out = structuredClone(obj);
  if (part === 'loop') {
    const loop = out.loop;
    if (key === 'sampleTime') {
      const r = parseNumberField(text, { optional: true, positive: true });
      if (r.error) return { error: r.error };
      if (r.value === null) delete loop.sampleTime;
      else loop.sampleTime = r.value;
    } else if (key === 'min' || key === 'max') {
      const r = parseNumberField(text, { optional: true });
      if (r.error) return { error: r.error };
      const limits = { ...(loop.limits ?? {}) };
      if (r.value === null) delete limits[key];
      else limits[key] = r.value;
      if (limits.min !== undefined && limits.max !== undefined && !(limits.min < limits.max)) return { error: 'the lower limit must be below the upper limit' };
      if (Object.keys(limits).length) loop.limits = limits;
      else delete loop.limits;
    } else if (key === 'discretization') {
      loop.discretization = text;
    } else return { error: `unknown loop field ${key}` };
    return { project: out };
  }
  const name = part === 'focus' ? Object.keys(out.systems)[0] : out.loop?.[part];
  const spec = out.systems[name];
  if (!spec) return { error: `no ${part} system` };
  const variable = spec.ts ? 'z' : 's';
  if (key === 'num' || key === 'den') {
    const r = parsePolyField(text, variable);
    if (r.error) return { error: r.error };
    spec[key] = r.value;
  } else if (key === 'ts') {
    const r = parseNumberField(text, { optional: true, positive: true });
    if (r.error) return { error: r.error };
    if (r.value === null) delete spec.ts;
    else spec.ts = r.value;
  } else if (key === 'value') {
    const r = parseNumberField(text);
    if (r.error) return { error: r.error };
    spec.value = r.value;
  } else if (spec.type === 'pid') {
    const field = [...PID_FIELDS[spec.form ?? 'parallel'], ...WEIGHT_FIELDS].find((f) => f.key === key);
    if (!field) return { error: `unknown PID field ${key}` };
    const r = parseNumberField(text, { optional: field.optional, min: ['tf', 'td', 'n'].includes(key) ? 0 : undefined });
    if (r.error) return { error: r.error };
    if (r.value === null) delete spec[key];
    else spec[key] = r.value;
    try {
      Pid.fromSpec(spec);
    } catch (err) {
      return { error: err.message };
    }
  } else return { error: `unknown field ${key}` };
  return { project: out };
}

/** Rewrite a PID system in another form, keeping the same controller. */
export function convertPid(obj, part, form) {
  if (!FORMS.includes(form)) return { error: `unknown form ${form}` };
  const out = structuredClone(obj);
  const name = part === 'focus' ? Object.keys(out.systems)[0] : out.loop?.[part];
  const spec = out.systems[name];
  if (!spec || spec.type !== 'pid') return { error: 'not a PID system' };
  try {
    const converted = Pid.fromSpec(spec).toForm(form);
    const keep = { type: 'pid' };
    if (spec.description) keep.description = spec.description;
    for (const [k, v] of Object.entries(converted)) if (v !== null && v !== undefined) keep[k] = tidy(v);
    out.systems[name] = keep;
    return { project: out };
  } catch (err) {
    return { error: err.message };
  }
}

/** Twelve significant digits: enough to round-trip, short enough to read. */
export function tidy(v) {
  return typeof v === 'number' && Number.isFinite(v) ? Number(v.toPrecision(12)) : v;
}

// ------------------------------------------------------------------ sliders

export const SLIDER_STEPS = 1000;

/**
 * Logarithmic slider range around a value: two decades either side,
 * rounded to whole decades. Position 0 means zero (the term is off).
 */
export function sliderRange(value) {
  const v = Math.abs(value);
  if (!(v > 0) || !Number.isFinite(v)) return { lo: 1e-3, hi: 10 };
  const e = Math.floor(Math.log10(v));
  return { lo: 10 ** (e - 2), hi: 10 ** (e + 2) };
}

export function sliderToValue(pos, range) {
  if (pos <= 0) return 0;
  const f = (pos - 1) / (SLIDER_STEPS - 1);
  const v = 10 ** (Math.log10(range.lo) + f * (Math.log10(range.hi) - Math.log10(range.lo)));
  return Number(v.toPrecision(4));
}

export function valueToSlider(v, range) {
  if (!(v > 0)) return 0;
  const f = (Math.log10(v) - Math.log10(range.lo)) / (Math.log10(range.hi) - Math.log10(range.lo));
  return Math.min(SLIDER_STEPS, Math.max(1, Math.round(1 + f * (SLIDER_STEPS - 1))));
}

// ------------------------------------------------------------------ projects

/** A small starting project: a lag with a PI controller. */
export function newProject() {
  return {
    loopwise: 1,
    name: 'New loop',
    description: '',
    systems: {
      process: { type: 'tf', num: [1], den: '(s + 1)(0.2 s + 1)' },
      pid: { type: 'pid', form: 'parallel', kp: 2, ki: 1, kd: 0, tf: 0 },
    },
    loop: { plant: 'process', controller: 'pid' },
  };
}

/** A file name for a project title: lower case, letters, digits and dashes. */
export function slugify(title) {
  const s = String(title ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return s || 'project';
}

/** True when a system name is usable (not a loop target, safe characters). */
export function isSystemName(n) {
  return /^[A-Za-z_][A-Za-z0-9_.-]*$/.test(n) && !LOOP_TARGETS.includes(n);
}
