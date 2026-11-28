import test from 'node:test';
import assert from 'node:assert/strict';
import { Pid } from '../../src/pid.js';
import { TransferFunction } from '../../src/tf.js';
import { Complex } from '../../src/complex.js';
import { lsim } from '../../src/response.js';
import { close, closeArray, rng } from '../helpers.js';

function sameFreq(a, b, ws = [0.05, 0.5, 2, 20, 300]) {
  for (const w of ws) {
    const x = a.freqAt(w);
    const y = typeof b === 'function' ? b(w) : b.freqAt(w);
    const s = Math.max(1e-12, x.abs());
    assert.ok(Math.hypot(x.re - y.re, x.im - y.im) <= 1e-10 * s, `w = ${w}: ${x.toString()} vs ${y.toString()}`);
  }
}

test('standard form converts to parallel gains', () => {
  const p = Pid.standard({ kp: 2, ti: 0.5, td: 0.1, n: 10 });
  close(p.kp, 2, { atol: 0 });
  close(p.ki, 4, { rtol: 1e-15 });
  close(p.kd, 0.2, { rtol: 1e-15 });
  close(p.tf, 0.01, { rtol: 1e-15 });
  const back = p.toStandard();
  assert.equal(back.form, 'standard');
  close(back.ti, 0.5, { rtol: 1e-15 });
  close(back.td, 0.1, { rtol: 1e-15 });
  close(back.n, 10, { rtol: 1e-13 });
  const pi = Pid.standard({ kp: 1.5, ti: 3 });
  assert.equal(pi.kd, 0);
  assert.equal(pi.toStandard().td, 0);
  assert.equal(Pid.standard({ kp: 1 }).ki, 0);
  assert.equal(Pid.standard({ kp: 1 }).toStandard().ti, null);
});

test('the parallel transfer function is kp + ki / s + kd s / (tf s + 1)', () => {
  const p = new Pid({ kp: 3, ki: 2, kd: 0.5, tf: 0.05 });
  sameFreq(p.toTF(), (w) => {
    const s = new Complex(0, w);
    return new Complex(3, 0).add(new Complex(2, 0).div(s)).add(s.scale(0.5).div(s.scale(0.05).add(1)));
  });
  // The filter only acts on the derivative.
  const pi = new Pid({ kp: 1, ki: 1, tf: 0.5 });
  assert.deepEqual(pi.toTF().den, [1, 0]);
  assert.deepEqual(new Pid({ kp: 4 }).toTF().num, [4]);
  // Unfiltered derivative: improper but usable.
  assert.ok(!new Pid({ kp: 1, kd: 1 }).toTF().isProper());
});

test('series form is the interacting product', () => {
  const kc = 2;
  const ti = 1;
  const td = 0.25;
  const n = 8;
  const f = td / n;
  const p = Pid.series({ kc, ti, td, n });
  const want = new TransferFunction([kc * ti * td, kc * (ti + td), kc], [ti * f, ti, 0]);
  sameFreq(p.toTF(), want);
  const s = p.toSeries();
  close(s.kc, kc, { rtol: 1e-13 });
  close(s.ti, ti, { rtol: 1e-13 });
  close(s.td, td, { rtol: 1e-12 });
  close(s.n, n, { rtol: 1e-11 });
  // No filter: kp = kc (ti + td) / ti, kd = kc td
  const u = Pid.series({ kc: 1, ti: 1, td: 0.25 });
  close(u.kp, 1.25, { rtol: 1e-15 });
  close(u.ki, 1, { rtol: 1e-15 });
  close(u.kd, 0.25, { rtol: 1e-15 });
  const std = u.toStandard();
  close(std.ti, 1.25, { rtol: 1e-15 });
  close(std.td, 0.2, { rtol: 1e-15 });
  // PD only
  const pd = Pid.series({ kc: 2, td: 0.5, n: 5 });
  sameFreq(pd.toTF(), new TransferFunction([2 * 0.5, 2], [0.1, 1]));
  assert.equal(pd.toSeries().ti, null);
});

test('series form needs real zeros', () => {
  const p = Pid.standard({ kp: 1, ti: 1, td: 0.5 }); // ti < 4 td
  assert.throws(() => p.toSeries(), /complex zeros/);
  const edge = Pid.standard({ kp: 1, ti: 1, td: 0.25 }); // ti = 4 td: double zero
  const s = edge.toSeries();
  close(s.ti, 0.5, { rtol: 1e-7 });
  close(s.td, 0.5, { rtol: 1e-7 });
});

test('form conversions round trip for random gains', () => {
  const rand = rng(5);
  for (let i = 0; i < 50; i++) {
    const kp = 0.1 + rand() * 10;
    const ti = 0.05 + rand() * 5;
    const td = rand() * ti * 0.2;
    const n = 2 + rand() * 18;
    const p = Pid.standard({ kp, ti, td, n });
    for (const form of ['parallel', 'standard', 'series']) {
      const q = Pid.fromSpec(p.toForm(form));
      sameFreq(q.toTF(), p.toTF());
    }
  }
});

test('setpoint weights survive conversion and default to 1', () => {
  const p = Pid.standard({ kp: 2, ti: 1, td: 0.1, n: 10, b: 0.5, c: 0 });
  assert.equal(p.b, 0.5);
  assert.equal(p.c, 0);
  assert.deepEqual(p.weights(), { b: 0.5, c: 0 });
  assert.equal(p.toSeries().b, 0.5);
  assert.deepEqual(new Pid({ kp: 1 }).weights(), {});
  assert.deepEqual(new Pid({ kp: 1, ki: 2 }).toJSON(), { type: 'pid', form: 'parallel', kp: 1, ki: 2, kd: 0, tf: 0 });
});

test('discretized terms', () => {
  const ts = 0.1;
  const i = new Pid({ ki: 2 });
  const fwd = i.discretize(ts, { integrator: 'forward' });
  closeArray(fwd.num, [0.2], { rtol: 1e-15 });
  closeArray(fwd.den, [1, -1], { atol: 0 });
  const bwd = i.discretize(ts, { integrator: 'backward' });
  closeArray(bwd.num, [0.2, 0], { rtol: 1e-15 });
  const tus = i.discretize(ts, { integrator: 'tustin' });
  closeArray(tus.num, [0.1, 0.1], { rtol: 1e-14 });
  // Backward filtered derivative: kd (z - 1) / ((tf + ts) z - tf)
  const d = new Pid({ kd: 1, tf: 0.05 }).discretize(ts, { derivative: 'backward' });
  closeArray(d.num, [1 / 0.15, -1 / 0.15], { rtol: 1e-14 });
  closeArray(d.den, [1, -0.05 / 0.15], { rtol: 1e-14 });
  // Low-frequency agreement with the continuous controller.
  const p = new Pid({ kp: 2, ki: 1, kd: 0.3, tf: 0.02 });
  const dz = p.discretize(0.001, { integrator: 'tustin', derivative: 'tustin' });
  const a = dz.freqAt(1);
  const b = p.toTF().freqAt(1);
  assert.ok(Math.hypot(a.re - b.re, a.im - b.im) < 1e-6 * b.abs());
});

test('the sample-by-sample runtime equals the discretized transfer function', () => {
  const rand = rng(11);
  const e = Float64Array.from({ length: 200 }, () => rand() * 2 - 1);
  const p = new Pid({ kp: 1.5, ki: 3, kd: 0.2, tf: 0.04 });
  const ts = 0.01;
  for (const integrator of ['forward', 'backward', 'tustin']) {
    for (const derivative of ['backward', 'tustin', 'forward']) {
      const rt = p.runtime(ts, { integrator, derivative });
      const u = Array.from(e, (v) => rt.step(v, 0));
      const ref = lsim(p.discretize(ts, { integrator, derivative }), e, { dt: ts }).y;
      for (let k = 0; k < e.length; k++) close(u[k], ref[k], { atol: 1e-10 }, `${integrator}/${derivative} k=${k}`);
    }
  }
});

test('runtime weights and terms', () => {
  const p = new Pid({ kp: 2, ki: 10, kd: 1, tf: 0.1, b: 0, c: 0 });
  const rt = p.runtime(0.1);
  const u0 = rt.step(1, 0);
  // b = 0 and c = 0: only the integral sees the setpoint at first.
  assert.equal(rt.terms.p, 0);
  assert.equal(rt.terms.d, 0);
  close(u0, 10 * 0.1 * 1, { atol: 1e-15 });
  // A measured step: proportional kicks, derivative responds through its filter.
  rt.reset();
  rt.step(0, 1);
  close(rt.terms.p, -2, { atol: 0 });
  close(rt.terms.d, -1 / (0.1 + 0.1), { atol: 1e-15 });
});

test('argument checks', () => {
  assert.throws(() => Pid.fromSpec({ form: 'velocity', kp: 1 }), /unknown PID form/);
  assert.throws(() => Pid.standard({ kp: 1, ti: 1, td: 0.1, n: 10, tf: 0.01 }), /not both/);
  assert.throws(() => Pid.standard({ kp: 1, ti: -1 }), /positive/);
  assert.throws(() => Pid.standard({ ti: 1 }), /kp is required/);
  assert.throws(() => new Pid({ kp: NaN }), /finite/);
  assert.throws(() => new Pid({ tf: -1 }), /at least 0/);
  assert.throws(() => new Pid({ kp: 1, ki: -1 }).toStandard(), /same sign/);
  assert.throws(() => new Pid({ ki: 1 }).toStandard(), /nonzero proportional/);
  assert.throws(() => new Pid({ kd: 1 }).discretize(0.1, { derivative: 'forward' }), /filter time/);
  assert.throws(() => new Pid({ kd: 1, tf: 0.01 }).runtime(0.1, { derivative: 'forward' }), /unstable for ts > 2 tf/);
  assert.throws(() => new Pid({ ki: 1 }).runtime(0), /positive/);
  assert.throws(() => new Pid({ ki: 1 }).discretize(0.1, { integrator: 'trapezoid' }), /unknown integrator/);
});
