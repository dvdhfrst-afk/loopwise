// Test signals for references and disturbances.
//
// A signal is a plain object:
//   {kind: 'step',  amplitude: 1, start: 0}
//   {kind: 'ramp',  slope: 1, start: 0}
//   {kind: 'pulse', amplitude: 1, start: 0, width: 1}
//   {kind: 'sine',  amplitude: 1, frequency: 1 (rad/s), start: 0, phase: 0 (deg)}
//   {kind: 'none'}
// or an array of such objects, which are added together.

export const KINDS = ['step', 'ramp', 'pulse', 'sine', 'none'];

/** Fill in defaults and check the fields. Throws a RangeError on bad input. */
export function normalizeSignal(spec, where = 'signal') {
  if (spec === null || spec === undefined) return { kind: 'none' };
  if (Array.isArray(spec)) return spec.map((s, i) => normalizeSignal(s, `${where}[${i}]`));
  if (typeof spec === 'number') return { kind: 'step', amplitude: spec, start: 0 };
  if (typeof spec !== 'object') throw new RangeError(`${where} must be an object such as {"kind": "step", "amplitude": 1}`);
  const kind = spec.kind ?? 'step';
  if (!KINDS.includes(kind)) throw new RangeError(`${where}.kind must be one of ${KINDS.join(', ')}`);
  const numField = (name, def, check) => {
    const v = spec[name] ?? def;
    if (typeof v !== 'number' || !Number.isFinite(v)) throw new RangeError(`${where}.${name} must be a finite number`);
    if (check && !check(v)) throw new RangeError(`${where}.${name} is out of range`);
    return v;
  };
  switch (kind) {
    case 'none':
      return { kind };
    case 'step':
      return { kind, amplitude: numField('amplitude', 1), start: numField('start', 0, (v) => v >= 0) };
    case 'ramp':
      return { kind, slope: numField('slope', 1), start: numField('start', 0, (v) => v >= 0) };
    case 'pulse':
      return { kind, amplitude: numField('amplitude', 1), start: numField('start', 0, (v) => v >= 0), width: numField('width', 1, (v) => v > 0) };
    default:
      return {
        kind,
        amplitude: numField('amplitude', 1),
        frequency: numField('frequency', 1, (v) => v > 0),
        start: numField('start', 0, (v) => v >= 0),
        phase: numField('phase', 0),
      };
  }
}

/** Value of a normalized signal at time t. */
export function signalValue(s, t) {
  if (Array.isArray(s)) {
    let v = 0;
    for (const part of s) v += signalValue(part, t);
    return v;
  }
  switch (s.kind) {
    case 'step':
      return t >= s.start ? s.amplitude : 0;
    case 'ramp':
      return t >= s.start ? s.slope * (t - s.start) : 0;
    case 'pulse':
      return t >= s.start && t < s.start + s.width ? s.amplitude : 0;
    case 'sine':
      return t >= s.start ? s.amplitude * Math.sin(s.frequency * (t - s.start) + (s.phase * Math.PI) / 180) : 0;
    default:
      return 0;
  }
}

/** Final (t -> infinity) value of a signal that settles, else NaN. */
export function finalValue(s) {
  if (Array.isArray(s)) {
    let v = 0;
    for (const part of s) v += finalValue(part);
    return v;
  }
  if (s.kind === 'step') return s.amplitude;
  if (s.kind === 'pulse' || s.kind === 'none') return 0;
  if (s.kind === 'ramp') return s.slope === 0 ? 0 : NaN;
  return NaN;
}

/** True when the signal is a single step (or a sum with one step and nothing that moves). */
export function isStep(s) {
  if (Array.isArray(s)) return s.length === 1 && isStep(s[0]);
  return s.kind === 'step';
}

export function describeSignal(s) {
  if (Array.isArray(s)) return s.map(describeSignal).join(' + ');
  switch (s.kind) {
    case 'step':
      return `step ${s.amplitude} at ${s.start} s`;
    case 'ramp':
      return `ramp ${s.slope}/s from ${s.start} s`;
    case 'pulse':
      return `pulse ${s.amplitude} from ${s.start} s for ${s.width} s`;
    case 'sine':
      return `sine ${s.amplitude} at ${s.frequency} rad/s from ${s.start} s`;
    default:
      return 'none';
  }
}
