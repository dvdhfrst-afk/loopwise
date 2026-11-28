// The JSON API, exercised with real HTTP requests on a free port.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../../src/node/server.js';
import { VERSION } from '../../src/version.js';
import { EXAMPLES, close } from '../helpers.js';

let srv;
let dir;
let base;

test.before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'loopwise-api-'));
  for (const f of ['second-order.json', 'position-type1.json', 'saturated-loop.json']) fs.copyFileSync(path.join(EXAMPLES, f), path.join(dir, f));
  fs.writeFileSync(path.join(dir, 'broken.json'), '{"systems": ');
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'not a project');
  srv = await startServer({ port: 0, dir });
  base = `http://127.0.0.1:${srv.port}`;
});

test.after(async () => {
  await srv.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const example = (f) => JSON.parse(fs.readFileSync(path.join(EXAMPLES, f), 'utf8'));

async function call(method, url, body, headers = {}) {
  const init = { method, headers: { ...headers } };
  if (body !== undefined) {
    init.body = typeof body === 'string' ? body : JSON.stringify(body);
    init.headers['content-type'] = 'application/json';
  }
  const res = await fetch(base + url, init);
  const type = res.headers.get('content-type') ?? '';
  const text = await res.text();
  return { status: res.status, type, text, json: type.startsWith('application/json') ? JSON.parse(text) : null, headers: res.headers };
}

test('listens on 127.0.0.1 and reports its version', async () => {
  assert.equal(srv.server.address().address, '127.0.0.1');
  assert.ok(srv.port > 0);
  assert.equal(srv.url, `${base}/`);
  const r = await call('GET', '/api/health');
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { ok: true, version: VERSION });
  assert.equal(r.headers.get('cache-control'), 'no-store');
});

test('lists the projects in the folder', async () => {
  const r = await call('GET', '/api/projects');
  assert.equal(r.status, 200);
  const names = r.json.projects.map((p) => p.name);
  assert.deepEqual(names, ['broken', 'position-type1', 'saturated-loop', 'second-order']);
  const so = r.json.projects.find((p) => p.name === 'second-order');
  assert.deepEqual(so, { name: 'second-order', file: 'second-order.json', title: 'Standard second-order system', valid: true });
  const broken = r.json.projects.find((p) => p.name === 'broken');
  assert.equal(broken.valid, false);
  assert.match(broken.error, /not valid JSON/);
});

test('reads one project', async () => {
  const r = await call('GET', '/api/projects/second-order');
  assert.equal(r.status, 200);
  assert.equal(r.json.name, 'second-order');
  assert.deepEqual(r.json.project, example('second-order.json'));
  const missing = await call('GET', '/api/projects/absent');
  assert.equal(missing.status, 404);
  assert.deepEqual(missing.json, { error: { message: 'no project named "absent"' } });
  const sneaky = await call('GET', '/api/projects/..%2F..%2Fpackage');
  assert.equal(sneaky.status, 400);
  const broken = await call('GET', '/api/projects/broken');
  assert.equal(broken.status, 422);
});

test('saves projects in the canonical layout', async () => {
  const obj = example('position-type1.json');
  obj.name = 'Saved copy';
  const r = await call('PUT', '/api/projects/saved-copy', { project: obj });
  assert.equal(r.status, 201);
  assert.deepEqual(r.json, { saved: 'saved-copy', file: 'saved-copy.json', created: true, warnings: [] });
  const text = fs.readFileSync(path.join(dir, 'saved-copy.json'), 'utf8');
  assert.ok(text.includes('"den": "s (s + 10)"'));
  assert.ok(text.endsWith('}\n'));
  assert.deepEqual(JSON.parse(text), obj);
  obj.description = 'changed';
  obj.color = 'blue';
  const again = await call('PUT', '/api/projects/saved-copy', obj);
  assert.equal(again.status, 200);
  assert.equal(again.json.created, false);
  assert.deepEqual(again.json.warnings, [{ path: 'color', message: 'is not a recognized field and is ignored' }]);
  const listed = await call('GET', '/api/projects');
  assert.ok(listed.json.projects.some((p) => p.name === 'saved-copy' && p.title === 'Saved copy'));
  const bad = await call('PUT', '/api/projects/bad', { systems: { g: { type: 'tf', num: [1], den: [0] } } });
  assert.equal(bad.status, 400);
  assert.equal(bad.json.error.message, 'invalid project');
  assert.ok(bad.json.error.errors.length >= 1);
  assert.ok(!fs.existsSync(path.join(dir, 'bad.json')));
  const loopBad = await call('PUT', '/api/projects/bad', { systems: { p: { type: 'tf', num: [1], den: 'z - 0.5', ts: 0.1 }, c: { type: 'gain', value: 1 } }, loop: { plant: 'p', controller: 'c' } });
  assert.equal(loopBad.status, 400);
  assert.equal(loopBad.json.error.errors[0].path, 'loop');
  const name = await call('PUT', '/api/projects/.hidden', obj);
  assert.equal(name.status, 400);
});

test('validates without saving', async () => {
  const ok = await call('POST', '/api/validate', example('dc-motor.json'));
  assert.deepEqual(ok.json, { valid: true, errors: [], warnings: [] });
  const bad = await call('POST', '/api/validate', { project: { systems: { g: { type: 'zpk', gain: 'x' } } } });
  assert.equal(bad.status, 200);
  assert.equal(bad.json.valid, false);
  assert.equal(bad.json.errors[0].path, 'systems.g.gain');
});

test('analyzes a project sent in the request', async () => {
  const r = await call('POST', '/api/analyze', { project: example('position-type1.json') });
  assert.equal(r.status, 200);
  assert.equal(r.json.passed, true);
  const m = r.json.results.find((x) => x.id === 'margins');
  assert.equal(m.summary.gainMargin, 'Infinity');
  close(m.summary.phaseMargin, 38.668, { atol: 1e-3 });
  const s = r.json.results.find((x) => x.id === 'step');
  assert.equal(s.data.t.length, s.data.y.length);
  const only = await call('POST', '/api/analyze', { project: example('position-type1.json'), only: ['errors'] });
  assert.deepEqual(only.json.results.map((x) => x.id), ['errors']);
  assert.equal(only.json.results[0].summary.Kv, 20);
  const unknown = await call('POST', '/api/analyze', { project: example('position-type1.json'), only: ['zz'] });
  assert.equal(unknown.status, 400);
  const invalid = await call('POST', '/api/analyze', { project: { systems: {} } });
  assert.equal(invalid.status, 400);
  assert.equal(invalid.json.error.errors[0].path, 'systems');
  const sat = await call('POST', '/api/analyze', example('saturated-loop.json'));
  assert.equal(sat.json.passed, false);
});

test('text and CSV reports', async () => {
  const t = await call('POST', '/api/report?format=text', { project: example('second-order.json') });
  assert.equal(t.status, 200);
  assert.match(t.type, /^text\/plain/);
  assert.match(t.text, /^loopwise report: Standard second-order system/);
  const c = await call('POST', '/api/report?format=csv&analysis=bode&hz=1', { project: example('second-order.json') });
  assert.match(c.type, /^text\/csv/);
  assert.equal(c.text.split('\n')[0], 'f_hz,mag_db,phase_deg');
  const body = await call('POST', '/api/report', { project: example('second-order.json'), format: 'csv', analysis: 'step' });
  assert.equal(body.text.split('\n')[0], 't_s,y');
  const noId = await call('POST', '/api/report?format=csv', { project: example('second-order.json') });
  assert.equal(noId.status, 400);
  assert.match(noId.json.error.message, /analysis id/);
  const fmt = await call('POST', '/api/report?format=pdf', { project: example('second-order.json') });
  assert.equal(fmt.status, 400);
});

test('converts a single system', async () => {
  const z = await call('POST', '/api/convert', { system: { type: 'tf', num: [2, 6], den: '(s + 1)(s + 2)' }, to: 'zpk' });
  assert.equal(z.status, 200);
  assert.equal(z.json.system.type, 'zpk');
  close(z.json.system.gain, 2, { rtol: 1e-15 });
  close(z.json.system.zeros[0], -3, { rtol: 1e-14 });
  const d = await call('POST', '/api/convert', { system: { type: 'tf', num: [1], den: [1, 1] }, c2d: { ts: 0.1, method: 'zoh' } });
  close(d.json.system.den[1], -Math.exp(-0.1), { rtol: 1e-14 });
  assert.equal(d.json.system.ts, 0.1);
  const pid = await call('POST', '/api/convert', { system: { type: 'pid', kp: 1, ki: 2 }, to: 'ss' });
  assert.equal(pid.json.system.type, 'ss');
  const bad = await call('POST', '/api/convert', { system: { type: 'tf', num: [1], den: [1, 1] }, to: 'bode' });
  assert.equal(bad.status, 400);
  const twice = await call('POST', '/api/convert', { system: { type: 'tf', num: [1], den: [1, 1] }, c2d: { ts: -1 } });
  assert.equal(twice.status, 400);
  assert.equal((await call('POST', '/api/convert', {})).status, 400);
});

test('request errors are JSON with a message', async () => {
  const wrong = await call('GET', '/api/analyze');
  assert.equal(wrong.status, 405);
  assert.match(wrong.json.error.message, /use POST/);
  const nothing = await call('GET', '/api/nothing');
  assert.equal(nothing.status, 404);
  const notJson = await call('POST', '/api/analyze', '{not json');
  assert.equal(notJson.status, 400);
  assert.match(notJson.json.error.message, /not valid JSON/);
  const empty = await call('POST', '/api/validate', '');
  assert.equal(empty.status, 400);
  const big = await call('POST', '/api/validate', JSON.stringify({ pad: 'x'.repeat(2 * 1024 * 1024 + 10) }));
  assert.equal(big.status, 413);
  const del = await call('DELETE', '/api/projects/second-order');
  assert.equal(del.status, 405);
});
