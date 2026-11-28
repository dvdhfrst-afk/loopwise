import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateProject, loadProject, parseProjectText, serializeProject, analysisIds, ProjectError, Project, FORMAT_VERSION,
} from '../../src/project.js';
import { TransferFunction } from '../../src/tf.js';
import { StateSpace } from '../../src/ss.js';
import { Pid } from '../../src/pid.js';
import { feedback, series } from '../../src/connect.js';
import { c2d } from '../../src/discretize.js';
import { close, closeArray } from '../helpers.js';

const minimal = () => ({
  loopwise: 1,
  name: 'test',
  systems: {
    p: { type: 'tf', num: [1], den: [1, 1] },
    c: { type: 'pid', kp: 2, ki: 1 },
  },
  loop: { plant: 'p', controller: 'c' },
});

function errorsOf(obj) {
  return validateProject(obj).errors.map((e) => `${e.path}: ${e.message}`);
}

function sameFreq(a, b, ws = [0.01, 0.3, 2, 9]) {
  for (const w of ws) {
    const x = a.freqAt(w);
    const y = b.freqAt(w);
    assert.ok(Math.hypot(x.re - y.re, x.im - y.im) <= 1e-9 * Math.max(1e-12, x.abs()), `w = ${w}`);
  }
}

test('a minimal project loads', () => {
  const p = loadProject(minimal());
  assert.ok(p instanceof Project);
  assert.equal(p.name, 'test');
  assert.ok(p.system('c') instanceof Pid);
  assert.equal(p.loop.discretization, 'tustin');
  assert.deepEqual(p.loop.pidMethods, { integrator: 'backward', derivative: 'backward' });
  assert.equal(FORMAT_VERSION, 1);
});

test('every system type builds', () => {
  const obj = {
    systems: {
      a: { type: 'tf', num: '2 (s + 3)', den: '(s + 1)(s + 2)' },
      b: { type: 'zpk', zeros: [-3], poles: [-1, -2], gain: 2 },
      c: { type: 'ss', A: [[-1, 0], [0, -2]], B: [[1], [1]], C: [[4, -2]], D: [[0]] },
      k: { type: 'gain', value: 3 },
      ser: { type: 'series', of: ['a', 'k'] },
      par: { type: 'parallel', of: ['a', 'b', 'k'] },
      fb: { type: 'feedback', forward: 'a', back: 'k' },
      pos: { type: 'feedback', forward: 'a', sign: 1 },
      d: { type: 'discretize', of: 'a', ts: 0.1, method: 'tustin', prewarp: 2 },
      dz: { type: 'tf', num: [0.5], den: 'z - 0.5', ts: 0.2 },
      pid: { type: 'pid', form: 'series', kc: 1, ti: 2, td: 0.1, n: 5 },
    },
  };
  assert.deepEqual(errorsOf(obj), []);
  const p = loadProject(obj);
  const a = p.system('a');
  sameFreq(a, p.system('b'));
  sameFreq(a, p.system('c'));
  sameFreq(p.system('ser'), a.scale(3));
  sameFreq(p.system('fb'), feedback(a, 3));
  sameFreq(p.system('pos'), feedback(a, 1, 1));
  assert.ok(p.system('c') instanceof StateSpace);
  assert.equal(p.system('d').ts, 0.1);
  sameFreq(p.system('d'), c2d(a, 0.1, { method: 'tustin', prewarp: 2 }));
  assert.equal(p.system('dz').ts, 0.2);
  assert.equal(p.system('a').name, 'a');
});

test('validation reports every problem with its path', () => {
  const obj = {
    loopwise: 2,
    name: 5,
    systems: {
      bad: { type: 'tf', num: 's +', den: [1, 'x'] },
      'no good': { type: 'gain', value: 1 },
      closed: { type: 'gain', value: 1 },
      m: { type: 'ss', A: [[1, 2]], B: [[1]], C: [[1]], D: [[0]] },
      ref: { type: 'series', of: ['bad', 'missing'] },
      self: { type: 'feedback', forward: 'self' },
      q: { type: 'warp' },
      z: { type: 'zpk', poles: [[1, 2, 3]], gain: 'big' },
      pid: { type: 'pid', form: 'standard', kp: 1, ti: -2 },
    },
    analyses: [{ type: 'bode' }, { type: 'step', of: 'nowhere', points: 1.5 }],
    requirements: [{ analysis: 'bode', metric: 'speed', max: 1 }, { analysis: 'nope' }],
  };
  const errs = errorsOf(obj);
  const has = (re) => assert.ok(errs.some((e) => re.test(e)), `no error matching ${re}\n${errs.join('\n')}`);
  has(/^loopwise: format version 2 is not supported/);
  has(/^name: must be a string/);
  has(/^systems\.bad\.num: .*ends too early/);
  has(/^systems\.bad\.den/);
  has(/^systems\.no good: names must start/);
  has(/^systems\.closed: "closed" names a loop target/);
  has(/^systems\.m\.A: must be square/);
  has(/^systems\.ref\.of\[1\]: refers to "missing"/);
  has(/^systems\.self\.forward: cannot refer to itself/);
  has(/^systems\.q\.type: must be one of/);
  has(/^systems\.z\.poles\[0\]/);
  has(/^systems\.z\.gain: must be a finite number/);
  has(/^systems\.pid: ti must be positive/);
  has(/^analyses\[0\]\.of: is required when the project has no loop/);
  has(/^analyses\[1\]\.of: refers to "nowhere"/);
  has(/^analyses\[1\]\.points: must be a whole number/);
  has(/^requirements\[0\]\.metric: "speed" is not a bode metric/);
  has(/^requirements\[1\]\.analysis: must be the id of an analysis/);
  has(/^requirements\[1\]: needs a min, a max or both/);
});

test('cycles, loops and unknown keys', () => {
  const cyc = {
    systems: {
      a: { type: 'series', of: ['b', 'c'] },
      b: { type: 'feedback', forward: 'a' },
      c: { type: 'gain', value: 1 },
    },
  };
  assert.ok(errorsOf(cyc).some((e) => /cycle: a -> b -> a/.test(e)));
  const loopBad = minimal();
  loopBad.loop = { plant: 'p', sampleTime: -1, discretization: 'magic', feedback: 'sideways', limits: { min: 2, max: 1 }, pidMethods: { integrator: 'rk4' } };
  const errs = errorsOf(loopBad);
  for (const re of [/^loop\.controller: is required/, /^loop\.sampleTime: must be greater than zero/, /^loop\.discretization/, /^loop\.feedback/, /^loop\.limits: min must be less than max/, /^loop\.pidMethods\.integrator/]) {
    assert.ok(errs.some((e) => re.test(e)), `${re}\n${errs.join('\n')}`);
  }
  const extra = minimal();
  extra.colour = 'blue';
  extra.systems.p.poles = [1];
  const v = validateProject(extra);
  assert.deepEqual(v.errors, []);
  assert.deepEqual(v.warnings.map((w) => w.path), ['colour', 'systems.p.poles']);
  const sim = { systems: { g: { type: 'gain', value: 1 } }, analyses: [{ type: 'simulate' }] };
  assert.ok(errorsOf(sim).some((e) => /a simulation needs a "loop" section/.test(e)));
  const noSensor = minimal();
  noSensor.analyses = [{ type: 'bode', of: 'sensor' }];
  assert.ok(errorsOf(noSensor).some((e) => /the loop has no sensor/.test(e)));
});

test('analysis ids: given, by type, or numbered when a type repeats', () => {
  assert.deepEqual(analysisIds([{ type: 'step' }, { type: 'bode' }, { type: 'bode' }, { type: 'step', id: 'mine' }]), ['step', 'bode-1', 'bode-2', 'mine']);
  const dup = minimal();
  dup.analyses = [{ type: 'step', id: 'x' }, { type: 'bode', id: 'x' }];
  assert.ok(errorsOf(dup).some((e) => /duplicate analysis id "x"/.test(e)));
});

test('loop parts: open and closed loops of a continuous design', () => {
  const p = loadProject(minimal());
  const P = p.system('p');
  const C = p.system('c').toTF();
  sameFreq(p.openLoop(), series(C, P));
  sameFreq(p.closedLoop(), feedback(series(C, P), 1));
  // Exact construction: no spurious pole-zero pairs.
  assert.equal(p.closedLoop().order, 2);
  assert.equal(p.target('plant'), P);
  sameFreq(p.target('controller'), C);
  sameFreq(p.target(), p.closedLoop());
});

test('sensor, prefilter and positive feedback', () => {
  const obj = minimal();
  obj.systems.h = { type: 'tf', num: [1], den: [0.1, 1] };
  obj.systems.f = { type: 'tf', num: [1], den: [0.5, 1] };
  obj.loop.sensor = 'h';
  obj.loop.prefilter = 'f';
  const p = loadProject(obj);
  const P = p.system('p');
  const C = p.system('c').toTF();
  const H = p.system('h');
  const F = p.system('f');
  sameFreq(p.openLoop(), series(series(C, P), H));
  sameFreq(p.closedLoop(), series(F, feedback(series(C, P), H)));
  assert.equal(p.closedLoop().order, 4);
  const pos = minimal();
  pos.systems.c = { type: 'gain', value: -0.5 };
  pos.loop.feedback = 'positive';
  const q = loadProject(pos);
  sameFreq(q.closedLoop(), feedback(series(TransferFunction.gain(-0.5), q.system('p')), 1, 1));
  sameFreq(q.openLoop(), series(TransferFunction.gain(0.5), q.system('p')));
});

test('sampled loops discretize the plant with a hold and the controller term by term', () => {
  const obj = minimal();
  obj.loop.sampleTime = 0.05;
  obj.loop.pidMethods = { integrator: 'tustin' };
  const p = loadProject(obj);
  const Pd = c2d(p.system('p'), 0.05);
  const Cd = p.system('c').discretize(0.05, { integrator: 'tustin' });
  sameFreq(p.openLoop(), series(Cd, Pd));
  sameFreq(p.closedLoop(), feedback(series(Cd, Pd), 1));
  assert.equal(p.closedLoop().ts, 0.05);
  // An LTI controller uses loop.discretization.
  const lti = minimal();
  lti.systems.c = { type: 'tf', num: [2, 1], den: [1, 0] };
  lti.loop.sampleTime = 0.05;
  lti.loop.discretization = 'zoh';
  const q = loadProject(lti);
  sameFreq(q.target('controller'), c2d(q.system('c'), 0.05, { method: 'zoh' }));
});

test('setpoint weights change the reference path only', () => {
  const obj = minimal();
  obj.systems.c = { type: 'pid', kp: 2, ki: 1, kd: 0.5, tf: 0.05, b: 0.3, c: 0 };
  const p = loadProject(obj);
  const plain = loadProject(minimal());
  // Same characteristic polynomial (the same loop)...
  closeArray(p.closedLoop().den, loadProject({ ...obj, systems: { ...obj.systems, c: { type: 'pid', kp: 2, ki: 1, kd: 0.5, tf: 0.05 } } }).closedLoop().den, { atol: 1e-12 });
  // ...different zeros, the same DC gain.
  close(p.closedLoop().dcGain(), 1, { atol: 1e-12 });
  close(plain.closedLoop().dcGain(), 1, { atol: 1e-12 });
  const Cr = new Pid({ kp: 0.6, ki: 1 }).toTF();
  const C = p.system('c');
  const L = series(new Pid({ kp: 2, ki: 1, kd: 0.5, tf: 0.05 }).toTF(), p.system('p'));
  const want = { freqAt: (w) => Cr.freqAt(w).mul(p.system('p').freqAt(w)).div(L.freqAt(w).add(1)) };
  sameFreq(p.closedLoop(), want);
  assert.equal(C.b, 0.3);
  // Sampled, too: the reference path drops the filter pole and must still match.
  obj.loop.sampleTime = 0.01;
  const s = loadProject(obj);
  assert.ok(s.closedLoop().isStable());
  assert.equal(s.closedLoop().order, 3);
});

test('loop consistency errors', () => {
  const d = minimal();
  d.systems.p = { type: 'tf', num: [0.1], den: 'z - 0.9', ts: 0.1 };
  assert.throws(() => loadProject(d), /set loop.sampleTime to 0.1/);
  d.loop.sampleTime = 0.2;
  assert.throws(() => loadProject(d), /must equal the plant sample time/);
  d.loop.sampleTime = 0.1;
  const ok = loadProject(d);
  assert.equal(ok.openLoop().ts, 0.1);
  const dc = minimal();
  dc.systems.c = { type: 'tf', num: [1], den: 'z - 1', ts: 0.1 };
  assert.throws(() => loadProject(dc), /needs loop.sampleTime/);
  try {
    loadProject(dc, 'file.json');
  } catch (err) {
    assert.ok(err instanceof ProjectError);
    assert.match(err.message, /^file\.json: invalid project/);
    assert.equal(err.errors[0].path, 'loop');
  }
});

test('JSON text errors give a line and column', () => {
  assert.throws(() => parseProjectText('{\n  "a": 1,\n  "b": }', 'x.json'), (err) => err instanceof ProjectError && /x\.json: invalid project/.test(err.message) && /not valid JSON/.test(err.message));
  try {
    parseProjectText('{\n  "a": 1,\n  "b": }');
  } catch (err) {
    if (/position/.test(err.errors[0].message)) assert.match(err.errors[0].message, /line 3/);
  }
  assert.deepEqual(parseProjectText('{"a": [1, 2]}'), { a: [1, 2] });
});

test('serialization is stable and keeps number arrays on one line', () => {
  const obj = minimal();
  obj.systems.m = { type: 'ss', A: [[0, 1], [-4, -0.4]], B: [[0], [1]], C: [[1, 0]], D: [[0]] };
  obj.systems.z = { type: 'zpk', zeros: [], poles: [[-1, 2], [-1, -2]], gain: 1 };
  const text = serializeProject(obj);
  assert.ok(text.includes('"num": [1]'));
  assert.ok(text.includes('"den": [1, 1]'));
  assert.ok(text.includes('"poles": [[-1, 2], [-1, -2]]'));
  assert.ok(text.includes('"A": [[0, 1], [-4, -0.4]]'));
  assert.ok(text.endsWith('}\n'));
  assert.deepEqual(JSON.parse(text), obj);
  assert.equal(serializeProject(JSON.parse(text)), text);
});
