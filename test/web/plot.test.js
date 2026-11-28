// Plot geometry. Drawing itself needs a browser canvas; everything that
// decides where things go is plain math and tested here.

import test from 'node:test';
import assert from 'node:assert/strict';
import { MARGIN, plotArea, segments, nearestIndex, nearestPoint, domains, stairs } from '../../web/lib/plot.js';
import { makeScale } from '../../web/lib/ticks.js';
import { close } from '../helpers.js';

test('plotArea leaves room for the axis labels', () => {
  const a = plotArea(600, 300);
  assert.deepEqual(a, { x: MARGIN.left, y: MARGIN.top, w: 600 - MARGIN.left - MARGIN.right, h: 300 - MARGIN.top - MARGIN.bottom });
  const tiny = plotArea(20, 20);
  assert.equal(tiny.w, 10);
  assert.equal(tiny.h, 10);
});

const area = { x: 0, y: 0, w: 100, h: 100 };
const sx = makeScale('linear', [0, 10], [0, 100]);
const sy = makeScale('linear', [0, 10], [100, 0]);

test('segments break at non-finite points', () => {
  const segs = segments([0, 1, 2, 3, 4, 5], [0, 1, NaN, 3, 4, 5], sx, sy, area);
  assert.equal(segs.length, 2);
  assert.deepEqual(segs[0], [
    [0, 100],
    [10, 90],
  ]);
  assert.equal(segs[1].length, 3);
  // A lone point between gaps draws nothing.
  assert.equal(segments([0, 1, 2], [NaN, 1, Infinity], sx, sy, area).length, 0);
});

test('segments clamp far-away points so the canvas never sees huge numbers', () => {
  const segs = segments([0, 1, 2], [0, 1e12, 0], sx, sy, area);
  assert.equal(segs.length, 1);
  const ys = segs[0].map((p) => p[1]);
  assert.ok(Math.min(...ys) >= -400, `clamped to ${Math.min(...ys)}`);
});

test('segments on a log axis skip zero and negative frequencies', () => {
  const lx = makeScale('log', [0.1, 100], [0, 300]);
  const segs = segments([0, 0.1, 1, 10, 100], [1, 2, 3, 4, 5], lx, sy, area);
  assert.equal(segs.length, 1);
  assert.equal(segs[0].length, 4);
  close(segs[0][1][0], 100);
});

test('nearestIndex finds the closest sample in a sorted array', () => {
  const xs = [0, 0.5, 1, 2, 4];
  assert.equal(nearestIndex(xs, -3), 0);
  assert.equal(nearestIndex(xs, 0.7), 1);
  assert.equal(nearestIndex(xs, 0.8), 2);
  assert.equal(nearestIndex(xs, 2.9), 3);
  assert.equal(nearestIndex(xs, 100), 4);
  assert.equal(nearestIndex([], 1), -1);
  assert.equal(nearestIndex([5], 1), 0);
});

test('nearestPoint finds the closest pixel point and skips gaps', () => {
  const pts = [[0, 0], null, [10, 10], [20, 0]];
  assert.equal(nearestPoint(pts, 9, 8), 2);
  assert.equal(nearestPoint(pts, 19, 1), 3);
  assert.equal(nearestPoint([null], 0, 0), -1);
});

test('domains come from the data unless given', () => {
  const data = { series: [{ x: [0, 1, 2], y: [0, 2, 1] }] };
  const d = domains(data, { x: { kind: 'linear' } }, area);
  assert.deepEqual(d.xd, [0, 2]);
  close(d.yd[0], -0.12);
  close(d.yd[1], 2.12);
  const fixed = domains({ ...data, xDomain: [-1, 5], yDomain: [0, 3] }, { x: { kind: 'linear' } }, area);
  assert.deepEqual(fixed, { xd: [-1, 5], yd: [0, 3] });
  const inc = domains({ ...data, yInclude: [-1] }, { x: { kind: 'linear' } }, area);
  assert.ok(inc.yd[0] < -1);
});

test('log domains ignore non-positive x', () => {
  const d = domains({ series: [{ x: [0, 0.5, 50], y: [1, 2, 3] }] }, { x: { kind: 'log' } }, area);
  assert.deepEqual(d.xd, [0.5, 50]);
});

test('equal aspect gives both axes the same units per pixel', () => {
  const wide = { x: 0, y: 0, w: 400, h: 200 };
  const d = domains({ series: [{ x: [], y: [] }], xDomain: [-2, 0], yDomain: [-1, 1] }, { x: { kind: 'linear' }, aspect: 'equal' }, wide);
  close((d.xd[1] - d.xd[0]) / wide.w, (d.yd[1] - d.yd[0]) / wide.h);
  // The requested region still fits and stays centred.
  assert.ok(d.xd[0] <= -2 && d.xd[1] >= 0 && d.yd[0] <= -1 && d.yd[1] >= 1);
  close((d.xd[0] + d.xd[1]) / 2, -1);
  close((d.yd[0] + d.yd[1]) / 2, 0, { atol: 1e-12 });
});

test('stairs holds each sample until the next', () => {
  const s = stairs([0, 1, 2], [0, 5, 7]);
  assert.deepEqual(s.x, [0, 1, 1, 2, 2]);
  assert.deepEqual(s.y, [0, 0, 5, 5, 7]);
  assert.deepEqual(stairs([], []), { x: [], y: [] });
});
