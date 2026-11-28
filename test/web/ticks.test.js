import test from 'node:test';
import assert from 'node:assert/strict';
import { niceStep, linearTicks, logTicks, formatTick, formatLogTick, makeScale, extent } from '../../web/lib/ticks.js';
import { close } from '../helpers.js';

test('niceStep picks 1, 2 or 5 times a power of ten', () => {
  assert.equal(niceStep(10, 5), 2);
  assert.equal(niceStep(10, 10), 1);
  assert.equal(niceStep(1, 4), 0.2);
  assert.equal(niceStep(6, 1), 5);
  assert.equal(niceStep(7, 1), 10);
  assert.equal(niceStep(0.03, 6), 0.005);
  assert.equal(niceStep(3000, 6), 500);
  assert.equal(niceStep(0), 1);
  assert.equal(niceStep(NaN), 1);
  assert.equal(niceStep(Infinity), 1);
});

test('linearTicks rounds the domain outward to whole steps', () => {
  const t = linearTicks(-0.13, 1.27, 6);
  assert.equal(t.step, 0.2);
  assert.equal(t.min, -0.2);
  assert.equal(t.max, 1.4);
  assert.deepEqual(t.ticks, [-0.2, 0, 0.2, 0.4, 0.6, 0.8, 1, 1.2, 1.4]);
});

test('linearTicks keeps clean decimals and handles degenerate input', () => {
  const t = linearTicks(0, 0.3, 3);
  assert.deepEqual(t.ticks, [0, 0.1, 0.2, 0.3]);
  for (const v of linearTicks(0.1, 0.7, 6).ticks) assert.equal(String(v).length <= 4, true, `tick ${v} is not clean`);
  const flat = linearTicks(5, 5);
  assert.ok(flat.min < 5 && flat.max > 5);
  const zero = linearTicks(0, 0);
  assert.ok(zero.min <= -1 && zero.max >= 1);
  const swapped = linearTicks(3, -3);
  assert.equal(swapped.min, -3);
  assert.equal(swapped.max, 3);
  assert.deepEqual(linearTicks(NaN, 1).ticks, [0, 0.2, 0.4, 0.6, 0.8, 1]);
  assert.ok(!Object.is(linearTicks(-1, 1, 2).ticks[1], -0));
});

test('logTicks spans whole decades with minor ticks', () => {
  const t = logTicks(0.03, 250);
  assert.equal(t.min, 0.01);
  assert.equal(t.max, 1000);
  assert.deepEqual(t.major, [0.01, 0.1, 1, 10, 100, 1000]);
  assert.equal(t.minor.length, 5 * 8);
  assert.ok(t.minor.includes(0.02) && t.minor.includes(900));
  const one = logTicks(2, 5);
  assert.deepEqual(one.major, [1, 10]);
});

test('logTicks labels every other decade on very wide ranges', () => {
  const t = logTicks(1e-6, 1e6);
  assert.ok(t.major.length <= 9, `${t.major.length} labelled decades`);
  assert.equal(t.major[0], 1e-6);
  assert.equal(t.minor.length + t.major.length, 13);
  assert.deepEqual(logTicks(-1, 10).major, [0.1, 1, 10]);
});

test('tick labels', () => {
  assert.equal(formatTick(0, 0.2), '0');
  assert.equal(formatTick(0.4, 0.2), '0.4');
  assert.equal(formatTick(1.25, 0.05), '1.25');
  assert.equal(formatTick(-180, 45), '-180');
  assert.equal(formatTick(200000, 50000), '2e5');
  assert.equal(formatTick(0.0005, 0.0005), '5e-4');
  assert.equal(formatTick(0.00025, 0.00005), '2.5e-4');
  assert.equal(formatLogTick(0.01), '0.01');
  assert.equal(formatLogTick(1000), '1000');
  assert.equal(formatLogTick(1e6), '1e6');
  assert.equal(formatLogTick(1e-4), '1e-4');
});

test('linear and log scales map and invert', () => {
  const s = makeScale('linear', [0, 10], [50, 550]);
  assert.equal(s(0), 50);
  assert.equal(s(10), 550);
  assert.equal(s(5), 300);
  close(s.invert(300), 5);
  assert.equal(s.kind, 'linear');
  const flipped = makeScale('linear', [-1, 1], [400, 0]);
  assert.equal(flipped(1), 0);
  assert.equal(flipped(-1), 400);
  const l = makeScale('log', [0.1, 1000], [0, 400]);
  close(l(0.1), 0, { atol: 1e-12 });
  close(l(1), 100);
  close(l(1000), 400);
  close(l.invert(250), 10 ** 1.5);
  assert.equal(l.kind, 'log');
  assert.deepEqual(l.domain, [0.1, 1000]);
});

test('extent skips non-finite values and pads', () => {
  assert.deepEqual(extent([[1, 2, NaN, 3], [Infinity, -1]], { pad: 0 }), [-1, 3]);
  assert.deepEqual(extent([[0, 10]], { pad: 0.1 }), [-1, 11]);
  assert.deepEqual(extent([[1, 100, 2]], { pad: 0, limit: 50 }), [1, 2]);
  assert.deepEqual(extent([[1, 2]], { pad: 0, include: [0] }), [0, 2]);
  assert.deepEqual(extent([[]]), [0, 1]);
  const flat = extent([[4, 4]], { pad: 0.5 });
  assert.ok(flat[0] < 4 && flat[1] > 4);
});
