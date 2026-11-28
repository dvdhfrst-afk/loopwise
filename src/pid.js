// PID controllers.
//
// Three forms are supported, all with a first-order filter on the
// derivative action:
//
//   parallel   C = kp + ki / s + kd s / (tf s + 1)
//   standard   C = kp (1 + 1 / (ti s) + td s / (tf s + 1)),   tf = td / n
//   series     C = kc (ti s + 1) (td s + 1) / (ti s (tf s + 1)),  tf = td / n
//              (interacting form; the filter acts on the lead term)
//
// Integral action is off when ki = 0 (parallel) or ti is null (standard,
// series). The filter may be given as n (tf = td / n) or directly as tf.
// tf = 0 means an unfiltered derivative, which is improper on its own but
// is still usable in frequency analysis and in sampled implementations.
//
// The parallel gains are the canonical representation. Conversions between
// the forms are exact; series form exists only when the PID zeros are real.
//
// Setpoint weights b (proportional) and c (derivative) shape the response to
// the reference without changing the loop: u = kp (b r - y) + ki int(r - y)
// + kd d/dt (c r - y). They default to 1 (error feedback on all terms).

import * as P from './poly.js';
import { TransferFunction } from './tf.js';
import { parallel } from './connect.js';
import { substituteTF } from './discretize.js';

export const FORMS = ['parallel', 'standard', 'series'];
export const INTEGRATOR_METHODS = ['forward', 'backward', 'tustin'];
export const DERIVATIVE_METHODS = ['backward', 'tustin', 'forward'];

function num(v, name, { allowNull = false, min = -Infinity, positive = false } = {}) {
  if (v === null || v === undefined) {
    if (allowNull) return null;
    throw new RangeError(`${name} is required`);
  }
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new RangeError(`${name} must be a finite number`);
  if (positive && !(v > 0)) throw new RangeError(`${name} must be positive`);
  if (v < min) throw new RangeError(`${name} must be at least ${min}`);
  return v;
}

export class Pid {
  /**
   * @param {{kp?: number, ki?: number, kd?: number, tf?: number, b?: number, c?: number}} g parallel gains
   */
  constructor(g = {}) {
    this.kp = num(g.kp ?? 0, 'kp');
    this.ki = num(g.ki ?? 0, 'ki');
    this.kd = num(g.kd ?? 0, 'kd');
    this.tf = num(g.tf ?? 0, 'tf', { min: 0 });
    this.b = num(g.b ?? 1, 'b');
    this.c = num(g.c ?? 1, 'c');
    Object.freeze(this);
  }

  static parallel(g) {
    return new Pid(g);
  }

  /** Standard (ideal, ISA) form. */
  static standard({ kp, ti = null, td = 0, n = null, tf = null, b, c }) {
    kp = num(kp, 'kp');
    ti = num(ti, 'ti', { allowNull: true, positive: true });
    td = num(td ?? 0, 'td', { min: 0 });
    const filt = filterTime(td, n, tf);
    return new Pid({ kp, ki: ti === null ? 0 : kp / ti, kd: kp * td, tf: filt, b, c });
  }

  /** Series (interacting) form. */
  static series({ kc, ti = null, td = 0, n = null, tf = null, b, c }) {
    kc = num(kc, 'kc');
    ti = num(ti, 'ti', { allowNull: true, positive: true });
    td = num(td ?? 0, 'td', { min: 0 });
    const f = filterTime(td, n, tf);
    if (ti === null) {
      // kc (td s + 1) / (f s + 1) = kc + kc (td - f) s / (f s + 1)
      return new Pid({ kp: kc, ki: 0, kd: kc * (td - f), tf: f, b, c });
    }
    const ki = kc / ti;
    const kp = (kc * (ti + td - f)) / ti;
    const kd = kc * td - kp * f;
    return new Pid({ kp, ki, kd, tf: f, b, c });
  }

  /** Build from a project description {form, ...gains}. */
  static fromSpec(spec) {
    const form = spec.form ?? 'parallel';
    if (form === 'parallel') return Pid.parallel(spec);
    if (form === 'standard') return Pid.standard(spec);
    if (form === 'series') return Pid.series(spec);
    throw new RangeError(`unknown PID form '${form}' (use ${FORMS.join(', ')})`);
  }

  get hasIntegral() {
    return this.ki !== 0;
  }

  get hasDerivative() {
    return this.kd !== 0;
  }

  toParallel() {
    return { form: 'parallel', kp: this.kp, ki: this.ki, kd: this.kd, tf: this.tf, ...this.weights() };
  }

  /** Standard form. Needs kp != 0 and gains of consistent sign. */
  toStandard() {
    const { kp, ki, kd, tf } = this;
    if (kp === 0) throw new RangeError('standard form needs a nonzero proportional gain');
    const ti = ki === 0 ? null : kp / ki;
    if (ti !== null && ti <= 0) throw new RangeError('standard form needs kp and ki of the same sign (ti would be negative)');
    const td = kd / kp;
    if (td < 0) throw new RangeError('standard form needs kp and kd of the same sign (td would be negative)');
    const out = { form: 'standard', kp, ti, td };
    if (tf > 0) {
      if (td > 0) out.n = td / tf;
      else out.tf = tf;
    }
    return { ...out, ...this.weights() };
  }

  /**
   * Series form, keeping the same filter time. Exists only when the
   * numerator kd' s^2 + kp' s + ki has real roots, i.e. ti >= 4 td in
   * standard-form terms when there is no filter.
   */
  toSeries() {
    const { kp, ki, kd, tf } = this;
    const n2 = kp * tf + kd;
    const n1 = kp + ki * tf;
    const n0 = ki;
    let kc;
    let ti;
    let td;
    if (n0 === 0) {
      if (kp === 0) throw new RangeError('series form needs a nonzero proportional gain');
      kc = kp;
      ti = null;
      td = kd / kp + tf;
    } else {
      const sum = n1 / n0; // ti + td
      const prod = n2 / n0; // ti * td
      const disc = sum * sum - 4 * prod;
      if (disc < -1e-12 * sum * sum) {
        throw new RangeError('series form needs real PID zeros; this controller has complex zeros (ti < 4 td in standard form)');
      }
      const sq = Math.sqrt(Math.max(0, disc));
      ti = (sum + sq) / 2;
      td = (sum - sq) / 2;
      if (Math.abs(td) <= 1e-15 * Math.abs(ti)) td = 0;
      if (!(ti > 0) || td < 0) throw new RangeError('series form needs positive ti and non-negative td');
      kc = n0 * ti;
    }
    if (td < 0) throw new RangeError('series form needs a non-negative td');
    const out = { form: 'series', kc, ti, td };
    if (tf > 0) {
      if (td > 0) out.n = td / tf;
      else out.tf = tf;
    }
    return { ...out, ...this.weights() };
  }

  toForm(form) {
    if (form === 'parallel') return this.toParallel();
    if (form === 'standard') return this.toStandard();
    if (form === 'series') return this.toSeries();
    throw new RangeError(`unknown PID form '${form}'`);
  }

  weights() {
    const w = {};
    if (this.b !== 1) w.b = this.b;
    if (this.c !== 1) w.c = this.c;
    return w;
  }

  /** Continuous transfer function from error to command. */
  toTF() {
    const { kp, ki, kd } = this;
    const tf = kd === 0 ? 0 : this.tf; // the filter only acts on the derivative
    // [kp s (tf s + 1) + ki (tf s + 1) + kd s^2] / [s (tf s + 1)]
    let numP = [0];
    let den;
    if (ki !== 0) {
      numP = P.add(P.mul([kp, 0], [tf, 1]), P.add(P.scale([tf, 1], ki), [kd, 0, 0]));
      den = P.mul([1, 0], [tf, 1]);
    } else {
      numP = P.add(P.scale([tf, 1], kp), [kd, 0]);
      den = [tf, 1];
    }
    const t = P.trim(numP);
    return new TransferFunction(P.isZero(t) ? [0] : t, P.trim(den));
  }

  /**
   * Discrete transfer function, discretizing the integral and the filtered
   * derivative term by term:
   *   integrator  forward ki ts / (z - 1), backward ki ts z / (z - 1),
   *               tustin  ki ts (z + 1) / (2 (z - 1))
   *   derivative  the same substitutions applied to kd s / (tf s + 1)
   */
  discretize(ts, opts = {}) {
    const im = opts.integrator ?? 'backward';
    const dm = opts.derivative ?? 'backward';
    checkMethods(im, dm, this.tf);
    let out = TransferFunction.gain(this.kp, { ts });
    if (this.ki !== 0) out = parallel(out, substituteTF(new TransferFunction([this.ki], [1, 0]), ts, eulerCoeffs(im, ts)));
    if (this.kd !== 0) out = parallel(out, substituteTF(new TransferFunction([this.kd, 0], [this.tf, 1]), ts, eulerCoeffs(dm, ts)));
    return out;
  }

  /** A stateful discrete implementation for simulation. */
  runtime(ts, opts = {}) {
    return new PidRuntime(this, ts, opts);
  }

  toJSON() {
    return { type: 'pid', ...this.toParallel() };
  }
}

function filterTime(td, n, tf) {
  if (n !== null && n !== undefined && tf !== null && tf !== undefined) throw new RangeError('give the derivative filter as n or as tf, not both');
  if (tf !== null && tf !== undefined) return num(tf, 'tf', { min: 0 });
  if (n === null || n === undefined) return 0;
  n = num(n, 'n', { positive: true });
  return td / n;
}

function eulerCoeffs(method, ts) {
  if (method === 'forward') return [1, -1, 0, ts];
  if (method === 'backward') return [1, -1, ts, 0];
  if (method === 'tustin') return [2 / ts, -2 / ts, 1, 1];
  throw new RangeError(`unknown method '${method}'`);
}

function checkMethods(im, dm, tf) {
  if (!INTEGRATOR_METHODS.includes(im)) throw new RangeError(`unknown integrator method '${im}' (use ${INTEGRATOR_METHODS.join(', ')})`);
  if (!DERIVATIVE_METHODS.includes(dm)) throw new RangeError(`unknown derivative method '${dm}' (use ${DERIVATIVE_METHODS.join(', ')})`);
  if (dm === 'forward' && !(tf > 0)) throw new RangeError('a forward Euler derivative needs a filter time tf > 0');
}

/**
 * Sample-by-sample PID. step(r, y) returns the unlimited command for the
 * current sample. The integrator keeps integrating whatever happens to the
 * command downstream.
 */
export class PidRuntime {
  constructor(pid, ts, opts = {}) {
    if (!(ts > 0)) throw new RangeError('PID sample time must be positive');
    this.pid = pid;
    this.ts = ts;
    this.integrator = opts.integrator ?? 'backward';
    this.derivative = opts.derivative ?? 'backward';
    checkMethods(this.integrator, this.derivative, pid.tf);
    if (this.derivative === 'forward' && ts > 2 * pid.tf) {
      throw new RangeError(`a forward Euler derivative is unstable for ts > 2 tf (ts = ${ts}, tf = ${pid.tf})`);
    }
    this.reset();
  }

  reset() {
    this.i = 0;
    this.d = 0;
    this.ePrev = 0;
    this.edPrev = 0;
    this.terms = { p: 0, i: 0, d: 0 };
  }

  step(r, y) {
    const { kp, ki, kd, tf, b, c } = this.pid;
    const ts = this.ts;
    const e = r - y;
    const ep = b * r - y;
    const ed = c * r - y;
    const p = kp * ep;
    if (ki !== 0) {
      if (this.integrator === 'forward') this.i += ki * ts * this.ePrev;
      else if (this.integrator === 'backward') this.i += ki * ts * e;
      else this.i += (ki * ts * (e + this.ePrev)) / 2;
    }
    if (kd !== 0) {
      const de = ed - this.edPrev;
      if (this.derivative === 'backward') this.d = (tf * this.d + kd * de) / (tf + ts);
      else if (this.derivative === 'tustin') this.d = ((2 * tf - ts) * this.d + 2 * kd * de) / (2 * tf + ts);
      else this.d = ((tf - ts) * this.d + kd * de) / tf;
    }
    this.ePrev = e;
    this.edPrev = ed;
    this.terms = { p, i: this.i, d: this.d };
    return p + this.i + this.d;
  }
}
