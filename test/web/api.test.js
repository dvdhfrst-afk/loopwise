// The page's API client, against a real server on a free port and against
// stubbed fetch functions for the failure paths.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../../src/node/server.js';
import { createApi, ApiError } from '../../web/lib/api.js';
import { VERSION } from '../../src/version.js';
import { EXAMPLES, close } from '../helpers.js';

let srv;
let dir;
let api;

test.before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'loopwise-client-'));
  for (const f of ['position-type1.json', 'resonance.json']) fs.copyFileSync(path.join(EXAMPLES, f), path.join(dir, f));
  srv = await startServer({ port: 0, dir });
  api = createApi(fetch, `http://127.0.0.1:${srv.port}`);
});

test.after(async () => {
  await srv.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const example = (f) => JSON.parse(fs.readFileSync(path.join(EXAMPLES, f), 'utf8'));

test('health and list', async () => {
  assert.deepEqual(await api.health(), { ok: true, version: VERSION });
  const list = await api.list();
  assert.deepEqual(
    list.map((p) => [p.name, p.valid]),
    [
      ['position-type1', true],
      ['resonance', true],
    ],
  );
});

test('load returns the project as stored', async () => {
  const p = await api.load('position-type1');
  assert.deepEqual(p, example('position-type1.json'));
});

test('save creates, then overwrites, a project file', async () => {
  const obj = example('second-order.json');
  const r1 = await api.save('copy-1', obj);
  assert.equal(r1.created, true);
  assert.equal(r1.file, 'copy-1.json');
  obj.name = 'renamed';
  const r2 = await api.save('copy-1', obj);
  assert.equal(r2.created, false);
  assert.equal((await api.load('copy-1')).name, 'renamed');
  assert.ok((await api.list()).some((p) => p.name === 'copy-1' && p.title === 'renamed'));
});

test('analyze decodes infinite values', async () => {
  const run = await api.analyze(example('position-type1.json'), ['margins']);
  assert.equal(run.results.length, 1);
  assert.equal(run.results[0].summary.gainMargin, Infinity);
  close(run.results[0].summary.phaseMargin, 38.668, { atol: 1e-3 });
});

test('validate lists problems without throwing', async () => {
  const r = await api.validate({ loopwise: 1, systems: { g: { type: 'tf', num: [1] } } });
  assert.equal(r.valid, false);
  assert.ok(r.errors.some((e) => e.path === 'systems.g.den'));
});

test('text and CSV reports come back as text', async () => {
  const text = await api.report(example('resonance.json'));
  assert.match(text, /^loopwise report: /);
  const csv = await api.report(example('position-type1.json'), 'csv', 'step');
  assert.equal(csv.split('\n')[0], 't_s,y');
});

test('server errors become ApiError with status and details', async () => {
  await assert.rejects(api.load('missing'), (err) => err instanceof ApiError && err.status === 404 && /no project named "missing"/.test(err.message));
  await assert.rejects(api.save('bad name', example('resonance.json')), (err) => err instanceof ApiError && err.status === 400);
  await assert.rejects(
    api.save('broken', { loopwise: 1, systems: {} }),
    (err) => err.status === 400 && err.message === 'invalid project' && err.errors.length > 0,
  );
  await assert.rejects(api.report(example('resonance.json'), 'csv'), (err) => err.status === 400 && /analysis id/.test(err.message));
});

test('a server that cannot be reached gives status 0', async () => {
  const down = createApi(async () => {
    throw new TypeError('fetch failed');
  });
  await assert.rejects(down.list(), (err) => err instanceof ApiError && err.status === 0 && /cannot reach/.test(err.message));
});

test('a non-JSON error page keeps the HTTP status text', async () => {
  const stub = createApi(async () => new Response('busy', { status: 503, statusText: 'Service Unavailable', headers: { 'content-type': 'text/plain' } }));
  await assert.rejects(stub.health(), (err) => err.status === 503 && err.message === '503 Service Unavailable');
});

test('requests carry JSON bodies with the right method and path', async () => {
  const seen = [];
  const stub = createApi(async (url, init) => {
    seen.push({ url, method: init.method, type: init.headers['content-type'], body: init.body && JSON.parse(init.body) });
    return new Response(JSON.stringify({ saved: 'a b', file: 'x.json', created: true }), { status: 201, headers: { 'content-type': 'application/json' } });
  }, '/base');
  await stub.save('a b', { x: 1 });
  await stub.analyze({ y: 2 });
  await stub.report({ z: 3 }, 'csv', 'bode');
  assert.deepEqual(seen, [
    { url: '/base/api/projects/a%20b', method: 'PUT', type: 'application/json', body: { project: { x: 1 } } },
    { url: '/base/api/analyze', method: 'POST', type: 'application/json', body: { project: { y: 2 } } },
    { url: '/base/api/report?format=csv&analysis=bode', method: 'POST', type: 'application/json', body: { project: { z: 3 } } },
  ]);
});
