import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fmt, fmtEng, fmtFixed, fmtComplex, fmtPercent, fmtData, textTable } from '../../src/format.js';
import { encodeValue, stringifyResult, decodeValue, decodeNumber } from '../../src/jsonout.js';
import { csv, resultToCsv, textReport, systemLine } from '../../src/report.js';
import { loadProject } from '../../src/project.js';
import { runProject } from '../../src/analyze.js';
import { Complex } from '../../src/complex.js';
import { Pid } from '../../src/pid.js';
import { TransferFunction } from '../../src/tf.js';
import { EXAMPLES } from '../helpers.js';

test('significant-digit formatting', () => {
  assert.equal(fmt(38.66828), '38.67');
  assert.equal(fmt(0.1), '0.1');
  assert.equal(fmt(1234567), '1.235e6');
  assert.equal(fmt(0.0000123), '1.23e-5');
  assert.equal(fmt(Infinity), 'inf');
  assert.equal(fmt(-Infinity), '-inf');
  assert.equal(fmt(NaN), 'n/a');
  assert.equal(fmt(null), 'n/a');
  assert.equal(fmt(0), '0');
  assert.equal(fmt(-2.5), '-2.5');
  assert.equal(fmt('text'), 'text');
});

test('engineering, fixed, complex and percent formatting', () => {
  assert.equal(fmtEng(0.0123, 's'), '12.3 ms');
  assert.equal(fmtEng(1e-6, 's'), '1 us');
  assert.equal(fmtEng(2500, 'Hz'), '2.5 kHz');
  assert.equal(fmtEng(0.9995, 's'), '1 s');
  assert.equal(fmtEng(0, 's'), '0 s');
  assert.equal(fmtEng(NaN, 's'), 'n/a s');
  assert.equal(fmtFixed(-0.001), '0.00');
  assert.equal(fmtFixed(54.9029), '54.90');
  assert.equal(fmtComplex(-1, 1.7320508), '-1 + 1.732j');
  assert.equal(fmtComplex(-1, -2), '-1 - 2j');
  assert.equal(fmtComplex(-1, 2, 4, true), '-1 +/- 2j');
  assert.equal(fmtComplex(3, 0), '3');
  assert.equal(fmtPercent(16.3033), '16.30%');
  assert.equal(fmtPercent(0.05), '0.050%');
  assert.equal(fmtPercent(0), '0.00%');
});

test('data formatting round-trips at 12 digits', () => {
  assert.equal(fmtData(Math.PI), '3.14159265359');
  assert.equal(fmtData(1e-20), '1e-20');
  assert.equal(fmtData(NaN), 'nan');
  assert.equal(fmtData(-Infinity), '-inf');
  assert.equal(Number(fmtData(0.1 + 0.2)), 0.3);
});

test('text tables', () => {
  const t = textTable(['name', 'value'], [['a', '1'], ['long name', '22']]);
  assert.equal(t, 'name       value\n---------  -----\na              1\nlong name     22');
});

test('JSON encoding of infinities, NaN, typed arrays and complex values', () => {
  const v = { a: Infinity, b: -Infinity, c: NaN, d: Float64Array.of(1, NaN), e: new Complex(1, -2), f: undefined, g: [Infinity] };
  assert.deepEqual(encodeValue(v), { a: 'Infinity', b: '-Infinity', c: null, d: [1, null], e: { re: 1, im: -2 }, g: ['Infinity'] });
  const back = decodeValue(JSON.parse(stringifyResult(v)));
  assert.equal(back.a, Infinity);
  assert.equal(back.b, -Infinity);
  assert.equal(back.c, null);
  assert.ok(Number.isNaN(decodeNumber(null)));
  assert.equal(decodeNumber(3), 3);
});

test('CSV quoting and column checks', () => {
  assert.equal(csv([{ name: 'a,b', values: [1, 2] }, { name: 'c', values: [Infinity, NaN] }]), '"a,b",c\n1,inf\n2,nan\n');
  assert.throws(() => csv([{ name: 'a', values: [1] }, { name: 'b', values: [] }]), /equal lengths/);
  assert.equal(csv([]), '\n');
});

function example(file) {
  const project = loadProject(JSON.parse(readFileSync(join(EXAMPLES, file), 'utf8')));
  return { project, run: runProject(project) };
}

test('CSV for every result type', () => {
  const { run } = example('position-type1.json');
  const by = Object.fromEntries(run.results.map((r) => [r.id, r]));
  const step = resultToCsv(by.step).split('\n');
  assert.equal(step[0], 't_s,y');
  assert.equal(step[1], '0,0');
  assert.equal(step.length, by.step.data.t.length + 2);
  assert.equal(resultToCsv(by.bode).split('\n')[0], 'w_rad_s,mag_db,phase_deg');
  const hz = resultToCsv(by.bode, { hz: true }).split('\n');
  assert.equal(hz[0], 'f_hz,mag_db,phase_deg');
  assert.equal(Number(hz[1].split(',')[0]), Number(fmtData(by.bode.data.w[0] / (2 * Math.PI))));
  assert.equal(resultToCsv(by.nyquist).split('\n')[0], 'w_rad_s,re,im');
  assert.equal(resultToCsv(by.ramp).split('\n')[0], 't_s,r,y,u,u_limited,e');
  const m = resultToCsv(by.margins).split('\n');
  assert.equal(m[0], 'kind,w_rad_s,value');
  assert.ok(m[1].startsWith('phase_margin_deg,12.4962'));
  const e = resultToCsv(by.errors).split('\n');
  assert.equal(e[0], 'metric,value');
  assert.ok(e.includes('Kv,20'));
  const sat = example('saturated-loop.json').run.results.find((r) => r.id === 'limited');
  assert.equal(resultToCsv(sat).split('\n')[0], 't_s,r,y,u,u_limited,e,integral');
  const poles = example('second-order.json').run.results.find((r) => r.type === 'poles');
  assert.equal(resultToCsv(poles).split('\n')[0], 're,im,wn_rad_s,zeta,multiplicity');
});

test('text report sections', () => {
  const { project, run } = example('saturated-loop.json');
  const text = textReport(project, run);
  assert.ok(text.startsWith('loopwise report: Saturated PI loop\n'));
  for (const s of ['Systems', 'Loop', 'sampled every 10 ms', 'actuator limits -1.5 to 1.5', '[linear] step response of closed loop', '[limited] closed-loop simulation', 'Requirements', 'FAIL', '1 of 2 requirements met']) {
    assert.ok(text.includes(s), s);
  }
  for (const line of text.split('\n')) assert.ok(line.length <= 200, line);
  assert.equal(systemLine(new Pid({ kp: 1, ki: 2, b: 0.5 })), 'PID (parallel gains) kp 1, ki 2, kd 0, b 0.5');
  assert.equal(systemLine(new TransferFunction([1], [1, -0.5], { ts: 0.01 })), '(1) / (z - 0.5)   [discrete, ts 10 ms]');
});
