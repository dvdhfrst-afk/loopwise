// The editor's mapping between form fields and project JSON.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  PID_FIELDS,
  polyText,
  parsePolyField,
  parseNumberField,
  editorFromProject,
  applyField,
  convertPid,
  tidy,
  SLIDER_STEPS,
  sliderRange,
  sliderToValue,
  valueToSlider,
  newProject,
  slugify,
  isSystemName,
} from '../../web/lib/state.js';
import { loadProject, validateProject } from '../../src/project.js';
import { Pid } from '../../src/pid.js';
import { EXAMPLES, close } from '../helpers.js';

const example = (f) => JSON.parse(fs.readFileSync(path.join(EXAMPLES, f), 'utf8'));

test('polynomial fields keep expressions and join lists', () => {
  assert.equal(polyText([1, 2.5, 0]), '1 2.5 0');
  assert.equal(polyText('(s + 1)^2'), '(s + 1)^2');
  assert.equal(polyText(undefined), '');
  assert.deepEqual(parsePolyField('1 3 2'), { value: [1, 3, 2] });
  assert.deepEqual(parsePolyField('[1, -0.5]'), { value: [1, -0.5] });
  assert.deepEqual(parsePolyField(' 2e-3 1 '), { value: [0.002, 1] });
  assert.deepEqual(parsePolyField('(s + 1)(s + 2)'), { value: '(s + 1)(s + 2)' });
  assert.deepEqual(parsePolyField('z - 0.5', 'z'), { value: 'z - 0.5' });
  assert.match(parsePolyField('').error, /coefficients/);
  assert.match(parsePolyField('(s + 1').error, /expected "\)"/);
  assert.ok(parsePolyField('z + 1', 's').error, 'z is not the variable of a continuous system');
});

test('number fields', () => {
  assert.deepEqual(parseNumberField('2.5'), { value: 2.5 });
  assert.deepEqual(parseNumberField(' -3 '), { value: -3 });
  assert.deepEqual(parseNumberField('', { optional: true }), { value: null });
  assert.equal(parseNumberField('').error, 'enter a number');
  assert.match(parseNumberField('abc').error, /not a number/);
  assert.match(parseNumberField('0', { positive: true }).error, /greater than zero/);
  assert.match(parseNumberField('-1', { min: 0 }).error, /at least 0/);
  assert.equal(parseNumberField('Infinity').error, '"Infinity" is not a number');
});

test('the editor shows plant, controller and loop settings of a loop', () => {
  const ed = editorFromProject(example('dc-motor.json'));
  assert.equal(ed.hasLoop, true);
  assert.equal(ed.plant.kind, 'tf');
  assert.equal(ed.plant.name, 'motor');
  assert.equal(ed.controller.kind, 'pid');
  assert.equal(ed.controller.form, 'parallel');
  assert.deepEqual(Object.keys(ed.controller.fields), ['kp', 'ki', 'kd', 'tf', 'b', 'c']);
  assert.equal(ed.controller.fields.kp, '100');
  assert.equal(ed.controller.fields.b, '0.5');
  assert.equal(ed.loop.sampleTime, '0.001');
  assert.equal(ed.loop.min, '-12');
  assert.equal(ed.loop.max, '12');
  assert.equal(ed.focus, null);
});

test('the editor shows the first system of a project without a loop', () => {
  const ed = editorFromProject(example('mass-spring.json'));
  assert.equal(ed.hasLoop, false);
  assert.equal(ed.focus.name, 'msd');
  assert.equal(ed.plant, null);
  const other = editorFromProject({ systems: { g: { type: 'zpk', zeros: [], poles: [-1], gain: 1 } } });
  assert.equal(other.focus.kind, 'other');
  assert.equal(other.focus.type, 'zpk');
});

test('a gain controller and a standard PID map to their own fields', () => {
  const ed = editorFromProject(example('position-type1.json'));
  assert.equal(ed.controller.kind, 'gain');
  assert.equal(ed.controller.value, '200');
  const zn = editorFromProject(example('third-order-pid.json'));
  assert.equal(zn.controller.form, 'standard');
  assert.deepEqual(Object.keys(zn.controller.fields), ['kp', 'ti', 'td', 'n', 'b', 'c']);
  assert.equal(zn.controller.fields.n, '10');
  assert.deepEqual(
    PID_FIELDS.standard.filter((f) => f.slider).map((f) => f.key),
    ['kp', 'ti', 'td'],
  );
});

test('applyField writes a field into a copy of the project', () => {
  const obj = newProject();
  const r = applyField(obj, 'plant', 'den', '1 3 2');
  assert.deepEqual(r.project.systems.process.den, [1, 3, 2]);
  assert.equal(obj.systems.process.den, '(s + 1)(0.2 s + 1)', 'the original is untouched');
  const kp = applyField(r.project, 'controller', 'kp', '7.5');
  assert.equal(kp.project.systems.pid.kp, 7.5);
  loadProject(kp.project);
});

test('applyField reports bad input instead of writing it', () => {
  const obj = newProject();
  assert.match(applyField(obj, 'plant', 'den', '(s + 1').error, /expected/);
  assert.match(applyField(obj, 'controller', 'kp', 'fast').error, /not a number/);
  assert.match(applyField(obj, 'controller', 'tf', '-1').error, /at least 0/);
  assert.match(applyField(obj, 'controller', 'zz', '1').error, /unknown PID field/);
  assert.match(applyField(obj, 'loop', 'sampleTime', '0').error, /greater than zero/);
  assert.match(applyField(obj, 'sensor', 'num', '1').error, /no sensor system/);
  assert.match(applyField(obj, 'loop', 'colour', '1').error, /unknown loop field/);
});

test('actuator limits are added, checked and removed', () => {
  let obj = newProject();
  obj = applyField(obj, 'loop', 'max', '5').project;
  assert.deepEqual(obj.loop.limits, { max: 5 });
  obj = applyField(obj, 'loop', 'min', '-5').project;
  assert.deepEqual(obj.loop.limits, { max: 5, min: -5 });
  assert.match(applyField(obj, 'loop', 'min', '6').error, /below the upper limit/);
  obj = applyField(obj, 'loop', 'max', '').project;
  obj = applyField(obj, 'loop', 'min', '').project;
  assert.equal(obj.loop.limits, undefined);
});

test('sample times switch a loop between continuous and sampled', () => {
  let obj = applyField(newProject(), 'loop', 'sampleTime', '0.05').project;
  assert.equal(obj.loop.sampleTime, 0.05);
  assert.equal(loadProject(obj).openLoop().ts, 0.05);
  obj = applyField(obj, 'loop', 'discretization', 'zoh').project;
  assert.equal(obj.loop.discretization, 'zoh');
  obj = applyField(obj, 'loop', 'sampleTime', '').project;
  assert.equal(obj.loop.sampleTime, undefined);
  assert.equal(loadProject(obj).openLoop().ts, 0);
  // A discrete system parses its fields in z.
  const d = { loopwise: 1, systems: { g: { type: 'tf', num: [0.5], den: [1, -0.5], ts: 0.1 } } };
  const r = applyField(d, 'focus', 'den', 'z - 0.9');
  assert.equal(r.project.systems.g.den, 'z - 0.9');
  assert.match(applyField(d, 'focus', 'den', 's + 1').error, /uses z/);
  const c = applyField(d, 'focus', 'ts', '').project;
  assert.equal(c.systems.g.ts, undefined);
});

test('convertPid keeps the controller and changes its form', () => {
  const obj = newProject();
  obj.systems.pid = { type: 'pid', form: 'parallel', kp: 2, ki: 1, kd: 0.5, tf: 0 };
  const std = convertPid(obj, 'controller', 'standard').project.systems.pid;
  assert.deepEqual(std, { type: 'pid', form: 'standard', kp: 2, ti: 2, td: 0.25 });
  // Series: kc (1 + 1/(ti s))(1 + td s) with kc^2 - kp kc + kd ki = 0.
  const ser = convertPid(obj, 'controller', 'series').project.systems.pid;
  close(ser.kc, 1 + Math.SQRT1_2, { rtol: 1e-11 });
  close(ser.ti, 1 + Math.SQRT1_2, { rtol: 1e-11 });
  close(ser.td, 1 - Math.SQRT1_2, { rtol: 1e-10 });
  const back = Pid.fromSpec(ser).toForm('parallel');
  close(back.kp, 2, { rtol: 1e-11 });
  close(back.ki, 1, { rtol: 1e-11 });
  close(back.kd, 0.5, { rtol: 1e-11 });
  obj.systems.pid.tf = 0.05;
  assert.equal(convertPid(obj, 'controller', 'standard').project.systems.pid.n, 5);
});

test('convertPid refuses what it cannot convert', () => {
  const obj = newProject();
  assert.match(convertPid(obj, 'controller', 'ideal').error, /unknown form/);
  assert.match(convertPid(obj, 'plant', 'standard').error, /not a PID/);
  // A PI controller has no real series form when kp^2 < 4 kd ki; here kd = 0 so it does.
  obj.systems.pid = { type: 'pid', kp: 1, ki: 1, kd: 1 };
  assert.ok(convertPid(obj, 'controller', 'series').error, 'complex zeros have no series form');
});

test('tidy rounds to twelve significant digits', () => {
  assert.equal(tidy(0.1 + 0.2), 0.3);
  assert.equal(tidy(1.8137993642342178), 1.81379936423);
  assert.equal(tidy('x'), 'x');
  assert.equal(tidy(Infinity), Infinity);
});

test('gain sliders are logarithmic, two decades each side, with zero at the left', () => {
  assert.deepEqual(sliderRange(4.8), { lo: 0.01, hi: 100 });
  assert.deepEqual(sliderRange(200), { lo: 1, hi: 1e4 });
  assert.deepEqual(sliderRange(0), { lo: 1e-3, hi: 10 });
  const r = sliderRange(4.8);
  assert.equal(sliderToValue(0, r), 0);
  assert.equal(sliderToValue(1, r), 0.01);
  assert.equal(sliderToValue(SLIDER_STEPS, r), 100);
  assert.equal(sliderToValue((SLIDER_STEPS + 1) / 2, r), 1);
  assert.equal(valueToSlider(0, r), 0);
  assert.equal(valueToSlider(1e9, r), SLIDER_STEPS);
  assert.equal(valueToSlider(1e-9, r), 1);
  // A round trip lands within one slider step (four digits shown).
  for (const v of [0.0123, 0.5, 4.8, 77]) {
    const back = sliderToValue(valueToSlider(v, r), r);
    assert.ok(Math.abs(Math.log10(back / v)) <= 4 / (SLIDER_STEPS - 1) / 2 + 1e-3, `${v} came back as ${back}`);
  }
});

test('a new project is valid and analysable', () => {
  const obj = newProject();
  assert.deepEqual(validateProject(obj).errors, []);
  const p = loadProject(obj);
  assert.ok(p.closedLoop().isStable());
});

test('file names and system names', () => {
  assert.equal(slugify('DC motor speed loop'), 'dc-motor-speed-loop');
  assert.equal(slugify('  PI (fast!) v2 '), 'pi-fast-v2');
  assert.equal(slugify(''), 'project');
  assert.equal(slugify('x'.repeat(100)).length, 60);
  assert.ok(isSystemName('motor'));
  assert.ok(isSystemName('G_1.a-b'));
  assert.ok(!isSystemName('1abc'));
  assert.ok(!isSystemName('closed'));
  assert.ok(!isSystemName('a b'));
});
