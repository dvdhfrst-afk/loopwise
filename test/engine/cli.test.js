import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { main, EXIT } from '../../src/node/cli.js';
import { VERSION } from '../../src/version.js';
import { ROOT, EXAMPLES, close, sink } from '../helpers.js';

const ex = (f) => path.join(EXAMPLES, f);

async function cli(...argv) {
  const io = { out: sink(), err: sink() };
  const code = await main(argv, io);
  return { code, out: io.out.text, err: io.err.text };
}

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'loopwise-cli-'));
}

test('help and version', async () => {
  const h = await cli();
  assert.equal(h.code, EXIT.ok);
  assert.match(h.out, /Usage: loopwise <command>/);
  for (const c of ['analyze', 'step', 'bode', 'margins', 'simulate', 'convert', 'validate', 'serve']) assert.match(h.out, new RegExp(`\\n  ${c} `));
  const hb = await cli('help', 'bode');
  assert.match(hb.out, /^Usage: loopwise bode/);
  assert.match((await cli('margins', '--help')).out, /--all/);
  assert.equal((await cli('--version')).out.trim(), VERSION);
  const u = await cli('frobnicate');
  assert.equal(u.code, EXIT.usage);
  assert.match(u.err, /unknown command "frobnicate"/);
  assert.equal((await cli('help', 'nothing')).code, EXIT.usage);
});

test('analyze prints the report and sets the exit status from the requirements', async () => {
  const ok = await cli('analyze', ex('second-order.json'));
  assert.equal(ok.code, EXIT.ok);
  assert.match(ok.out, /overshoot +16\.30%/);
  assert.match(ok.out, /3 of 3 requirements met/);
  const fail = await cli('analyze', ex('saturated-loop.json'));
  assert.equal(fail.code, EXIT.requirements);
  assert.match(fail.out, /FAIL  overshoot under 5% with the real actuator/);
});

test('analyze as JSON, a subset, and to a file', async () => {
  const j = await cli('analyze', ex('position-type1.json'), '--format', 'json');
  const run = JSON.parse(j.out);
  assert.equal(run.name, 'Type-1 position loop');
  const margins = run.results.find((r) => r.id === 'margins');
  assert.equal(margins.summary.gainMargin, 'Infinity');
  close(margins.summary.phaseMargin, 38.668, { atol: 1e-3 });
  assert.ok(run.passed);
  const only = JSON.parse((await cli('analyze', ex('position-type1.json'), '--format', 'json', '--only', 'errors', '--only', 'step')).out);
  assert.deepEqual(only.results.map((r) => r.id), ['step', 'errors']);
  assert.deepEqual(only.requirements, []);
  const dir = tempDir();
  try {
    const file = path.join(dir, 'report.txt');
    const w = await cli('analyze', ex('mass-spring.json'), '--out', file);
    assert.equal(w.out, '');
    assert.match(w.err, /wrote /);
    assert.match(fs.readFileSync(file, 'utf8'), /^loopwise report: Mass, spring and damper/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  const bad = await cli('analyze', ex('second-order.json'), '--only', 'nope');
  assert.equal(bad.code, EXIT.error);
  assert.match(bad.err, /no analysis with id "nope"/);
});

test('step from an inline system, as CSV', async () => {
  const r = await cli('step', '--num', '4', '--den', 's^2 + 2 s + 4', '--t-final', '5', '--points', '6', '--format', 'csv');
  assert.equal(r.code, EXIT.ok);
  const lines = r.out.trim().split('\n');
  assert.equal(lines[0], 't_s,y');
  assert.equal(lines.length, 7);
  assert.equal(lines[1], '0,0');
  assert.match(lines[6], /^5,/);
  const text = await cli('step', '--num', '1', '--den', '1 1');
  assert.match(text.out, /rise time +2\.197 s/);
  const imp = await cli('step', '--num', '1', '--den', '1 1', '--impulse', '--format', 'json');
  const res = JSON.parse(imp.out);
  assert.equal(res.type, 'impulse');
  close(res.data.y[0], 1, { atol: 1e-15 });
  const disc = await cli('step', '--num', '0.2', '--den', 'z - 0.8', '--ts', '0.1', '--t-final', '1', '--format', 'csv');
  assert.equal(disc.out.trim().split('\n').length, 12);
});

test('step and bode on loop targets', async () => {
  const s = await cli('step', ex('unstable-plant.json'), '--of', 'plant', '--t-final', '1');
  assert.match(s.out, /not stable/);
  const b = await cli('bode', ex('position-type1.json'), '--format', 'csv', '--hz', '--points', '50', '--w-min', '0.1', '--w-max', '1000');
  const lines = b.out.trim().split('\n');
  assert.equal(lines[0], 'f_hz,mag_db,phase_deg');
  close(Number(lines[1].split(',')[0]), 0.1 / (2 * Math.PI), { rtol: 1e-9 });
  assert.equal(lines.length, 51);
  const t = await cli('bode', ex('position-type1.json'));
  assert.match(t.out, /w \(rad\/s\) +mag \(dB\) +phase \(deg\)/);
  const u = await cli('bode', ex('position-type1.json'), '--of', 'nowhere');
  assert.equal(u.code, EXIT.usage);
  assert.match(u.err, /unknown target "nowhere"/);
  const noLoop = await cli('bode', ex('second-order.json'), '--of', 'open');
  assert.equal(noLoop.code, EXIT.usage);
});

test('margins with exact crossovers', async () => {
  const m = await cli('margins', '--num', '1', '--den', '(s + 1)^3');
  assert.equal(m.code, EXIT.ok);
  assert.match(m.out, /gain margin   8 \(18\.062 dB\) at 1\.73205 rad\/s/);
  assert.match(m.out, /phase margin  inf deg at n\/a rad\/s/);
  const all = await cli('margins', '--num', '300 600 300', '--den', '1 20 100 0 0 0', '--all');
  assert.equal((all.out.match(/phase crossover/g) ?? []).length, 2);
  const j = JSON.parse((await cli('margins', ex('unstable-plant.json'), '--format', 'json')).out);
  assert.equal(j.summary.gainMargin, 0.5);
  assert.equal(j.summary.phaseCrossover, 0);
});

test('simulate with options', async () => {
  const lim = await cli('simulate', ex('saturated-loop.json'));
  assert.match(lim.out, /overshoot +33\.44%/);
  assert.match(lim.out, /time at a limit/);
  const free = await cli('simulate', ex('saturated-loop.json'), '--no-limits');
  assert.match(free.out, /overshoot +4\.94%/);
  const wide = await cli('simulate', ex('saturated-loop.json'), '--limits=-20,20');
  assert.match(wide.out, /overshoot +4\.94%/);
  const ramp = await cli('simulate', ex('position-type1.json'), '--reference', 'ramp', '--slope', '2', '--t-final', '5', '--format', 'json');
  const r = JSON.parse(ramp.out);
  close(r.summary.finalError, 0.1, { atol: 1e-3 });
  const csv = await cli('simulate', ex('saturated-loop.json'), '--t-final', '1', '--format', 'csv');
  const lines = csv.out.trim().split('\n');
  assert.equal(lines[0], 't_s,r,y,u,u_limited,e,integral');
  const dist = await cli('simulate', ex('discrete-pi.json'), '--disturbance', '0.5', '--disturbance-time', '1', '--t-final', '6', '--format', 'json');
  const d = JSON.parse(dist.out);
  close(d.summary.finalValue, 1, { atol: 1e-3 });
  const bad = await cli('simulate', ex('saturated-loop.json'), '--limits', '5,1');
  assert.equal(bad.code, EXIT.usage);
  assert.match(bad.err, /MIN,MAX/);
  assert.equal((await cli('simulate', ex('saturated-loop.json'), '--limits=-1,1', '--no-limits')).code, EXIT.usage);
  assert.equal((await cli('simulate', ex('second-order.json'))).code, EXIT.usage);
  assert.equal((await cli('simulate', ex('saturated-loop.json'), '--id', 'zz')).code, EXIT.usage);
  const byId = JSON.parse((await cli('simulate', ex('saturated-loop.json'), '--id', 'unlimited', '--format', 'json')).out);
  assert.equal(byId.summary.saturationFraction, 0);
});

test('convert between forms', async () => {
  const z = await cli('convert', ex('lead-compensator.json'), '--system', 'lead', '--to', 'zpk');
  assert.match(z.out, /zeros: -1\npoles: -10\ngain:  31\.6227766017/);
  const ss = await cli('convert', '--num', '1', '--den', '1 3 2', '--to', 'ss', '--form', 'observable', '--format', 'json');
  const s = JSON.parse(ss.out).A;
  assert.deepEqual(s.length, 2);
  const zoh = await cli('convert', '--num', '1', '--den', '1 1', '--c2d', 'zoh', '--ts', '0.1');
  assert.match(zoh.out, /num = \[0\.095162581964\]/);
  assert.match(zoh.out, /den = \[1, -0\.904837418036\]/);
  assert.match(zoh.out, /ts = 0\.1 s/);
  const pid = await cli('convert', ex('third-order-pid.json'), '--system', 'pid', '--pid', 'parallel');
  assert.match(pid.out, /ki    2\.646\d*/);
  const series = await cli('convert', ex('third-order-pid.json'), '--system', 'pid', '--pid', 'series');
  assert.equal(series.code, EXIT.error);
  assert.match(series.err, /complex zeros/);
  const loop = await cli('convert', ex('position-type1.json'), '--of', 'closed');
  assert.match(loop.out, /den = \[1, 10, 200\]/);
  assert.equal((await cli('convert', ex('position-type1.json'))).code, EXIT.usage);
  assert.equal((await cli('convert', ex('position-type1.json'), '--system', 'k', '--pid', 'standard')).code, EXIT.usage);
  assert.equal((await cli('convert', '--num', '1', '--den', '1 1', '--c2d', 'zoh')).code, EXIT.usage);
  assert.equal((await cli('convert', '--num', '1', '--den', '1 1', '--to', 'frd')).code, EXIT.usage);
});

test('validate lists every problem', async () => {
  const ok = await cli('validate', ex('dc-motor.json'));
  assert.equal(ok.code, EXIT.ok);
  assert.match(ok.out, /dc-motor\.json: valid/);
  const dir = tempDir();
  try {
    const bad = path.join(dir, 'bad.json');
    fs.writeFileSync(bad, JSON.stringify({ systems: { g: { type: 'tf', num: [1], den: 's +' } }, extra: 1, analyses: [{ type: 'step' }] }));
    const r = await cli('validate', bad);
    assert.equal(r.code, EXIT.usage);
    assert.match(r.out, /error: systems\.g\.den: /);
    assert.match(r.out, /error: analyses\[0\]\.of: is required/);
    assert.match(r.out, /warning: extra: is not a recognized field/);
    assert.match(r.out, /2 error\(s\)/);
    const j = JSON.parse((await cli('validate', bad, '--format', 'json')).out);
    assert.equal(j.valid, false);
    assert.equal(j.errors.length, 2);
    const broken = path.join(dir, 'broken.json');
    fs.writeFileSync(broken, '{"systems": ');
    const b = await cli('analyze', broken);
    assert.equal(b.code, EXIT.usage);
    assert.match(b.err, /not valid JSON/);
    const loopErr = path.join(dir, 'loop.json');
    fs.writeFileSync(loopErr, JSON.stringify({ systems: { p: { type: 'tf', num: [1], den: 'z - 0.5', ts: 0.1 }, c: { type: 'gain', value: 1 } }, loop: { plant: 'p', controller: 'c' } }));
    const le = await cli('validate', loopErr);
    assert.equal(le.code, EXIT.usage);
    assert.match(le.out, /error: loop: the plant is discrete/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('usage errors', async () => {
  const cases = [
    [['analyze'], /missing the project file/],
    [['analyze', 'nowhere.json'], /cannot read nowhere\.json: no such file/],
    [['analyze', ex('dc-motor.json'), '--format', 'xml'], /--format must be one of text, json/],
    [['step', ex('dc-motor.json'), '--num', '1', '--den', '1 1'], /not both/],
    [['step', '--num', '1'], /needs both --num and --den/],
    [['step', '--num', '1', '--den', '1 1', '--t-final', 'soon'], /--t-final must be a number/],
    [['step', '--num', '1', '--den', '1 1', '--points', '2.5'], /--points must be a whole number/],
    [['step', ex('dc-motor.json'), '--bogus'], /Unknown option '--bogus'|unknown option/i],
    [['serve', '--dir', 'no-such-folder'], /does not exist/],
    [['serve', '--port', '70000'], /from 0 to 65535/],
  ];
  for (const [argv, re] of cases) {
    const r = await cli(...argv);
    assert.equal(r.code, EXIT.usage, argv.join(' '));
    assert.match(r.err, re, argv.join(' '));
  }
  const expr = await cli('step', '--num', '1', '--den', 's ^ x');
  assert.equal(expr.code, EXIT.error);
});

test('the bin script runs the same command line', () => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'bin', 'loopwise.js'), 'margins', '--num', '2', '--den', 's - 1'], { encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /gain margin   0\.5 \(-6\.021 dB\) at 0 rad\/s/);
  assert.match(r.stdout, /phase margin  60\.000 deg at 1\.73205 rad\/s/);
  const f = spawnSync(process.execPath, [path.join(ROOT, 'bin', 'loopwise.js'), 'analyze', ex('saturated-loop.json')], { encoding: 'utf8' });
  assert.equal(f.status, 3);
});
