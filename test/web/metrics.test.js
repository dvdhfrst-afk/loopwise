// Rows of the metrics panel. Ids are stable: each row is found on the page
// by its data-metric attribute.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { computeView } from '../../web/lib/view.js';
import { metricGroups, plotCaptions } from '../../web/lib/metrics.js';
import { EXAMPLES } from '../helpers.js';

const example = (f) => JSON.parse(fs.readFileSync(path.join(EXAMPLES, f), 'utf8'));
const groupsOf = (f, opts) => metricGroups(computeView(example(f), opts));
const rowsById = (groups) => Object.fromEntries(groups.flatMap((g) => g.rows).map((r) => [r.id, r]));

test('a loop shows stability, step, error constants, poles and requirements', () => {
  const groups = groupsOf('position-type1.json');
  assert.deepEqual(
    groups.map((g) => g.title),
    ['Stability of the loop', 'Closed-loop step', 'Loop error constants', 'Closed-loop poles', 'Requirements'],
  );
  const r = rowsById(groups);
  assert.equal(r.closedLoopStable.value, 'stable');
  assert.equal(r.closedLoopStable.status, 'good');
  assert.equal(r.gainMargin.value, 'infinite (no phase crossover)');
  assert.equal(r.phaseMargin.value, '38.67 deg at 12.496 rad/s');
  assert.equal(r.overshoot.value, '30.50%');
  assert.equal(r.type.value, '1');
  assert.equal(r.Kv.value, '20');
  assert.equal(r.rampError.value, '0.05');
  assert.equal(r.req0.value, 'pass, 0.05');
  assert.equal(r.req0.detail, 'at most 0.1');
  assert.equal(r.req0.status, 'good');
});

test('raw numbers ride along with the formatted text', () => {
  const r = rowsById(groupsOf('position-type1.json'));
  assert.ok(Math.abs(r.phaseMargin.raw - 38.668) < 1e-3);
  assert.ok(Math.abs(r.overshoot.raw - 30.501) < 1e-3);
  assert.equal(r.gainMargin.raw, Infinity);
});

test('negative margins and failed requirements are marked bad', () => {
  const r = rowsById(groupsOf('unstable-plant.json'));
  assert.equal(r.gainMargin.value, '-6.02 dB at 0 rad/s');
  assert.equal(r.gainMargin.status, 'bad');
  assert.equal(r.phaseMargin.value, '60.00 deg at 1.7321 rad/s');
  assert.equal(r.phaseMargin.status, '');
  assert.equal(r.type.value, '0');
  assert.equal(r.Kp.value, '-2');
  const s = rowsById(groupsOf('saturated-loop.json'));
  assert.equal(s.req1.value, 'FAIL, 33.442');
  assert.equal(s.req1.status, 'bad');
});

test('actuator limits get their own group', () => {
  const r = rowsById(groupsOf('saturated-loop.json'));
  assert.equal(r.limitedOvershoot.value, '33.44%');
  assert.equal(r.limitedOvershoot.status, 'bad');
  assert.equal(r.overshoot.value, '4.94%');
  assert.equal(r.timeAtLimit.value, '0 s to 2.18 s');
  assert.equal(r.peakCommand.value, '1.5');
  assert.equal(r.limitedSettling.value, '3.584 s');
  assert.equal(rowsById(groupsOf('saturated-loop.json', { simulate: false })).limitedOvershoot, undefined);
  // A loop whose command never reaches its limits.
  const calm = example('saturated-loop.json');
  calm.loop.limits = { min: -100, max: 100 };
  const c = rowsById(metricGroups(computeView(calm)));
  assert.equal(c.timeAtLimit.value, 'never');
  assert.equal(c.limitedOvershoot.value, c.overshoot.value);
  assert.equal(c.limitedOvershoot.status, '');
});

test('poles show where they are and their damping', () => {
  const r = rowsById(groupsOf('mass-spring.json'));
  assert.equal(r.pole0.value, '-0.2 + 1.99j');
  assert.equal(r.pole0.detail, 'wn 2, zeta 0.1');
  assert.equal(r.pole1.value, '-0.2 - 1.99j');
  const d = rowsById(groupsOf('discrete-pi.json'));
  assert.equal(d.pole0.value, '0.6');
  assert.equal(d.pole0.status, '', 'inside the unit circle is stable');
  assert.equal(d.pole0.detail, 'wn 5.108, zeta 1');
  const unstable = metricGroups(computeView({ loopwise: 1, systems: { g: { type: 'tf', num: [1], den: [1, -1] } } }));
  assert.equal(rowsById(unstable).pole0.status, 'bad');
  assert.equal(rowsById(unstable).stable.value, 'not stable');
});

test('a single system shows its gains and step response', () => {
  const groups = groupsOf('mass-spring.json');
  assert.deepEqual(
    groups.map((g) => g.title),
    ['System msd', 'Step response', 'Poles', 'Requirements'],
  );
  const r = rowsById(groups);
  assert.equal(r.dcGain.value, '0.25');
  assert.equal(r.peakGain.value, '1.2563 (1.98 dB) at 1.9799 rad/s');
  assert.equal(r.overshoot.value, '72.92%');
  assert.equal(r.steadyStateError, undefined, 'no error row without a loop');
});

test('every row id is unique within a panel', () => {
  for (const f of fs.readdirSync(EXAMPLES).filter((n) => n.endsWith('.json'))) {
    const ids = groupsOf(f).flatMap((g) => g.rows.map((r) => r.id));
    assert.equal(new Set(ids).size, ids.length, f);
  }
});

test('an invalid view has no rows and no captions', () => {
  assert.deepEqual(metricGroups({ ok: false, errors: [] }), []);
  assert.deepEqual(plotCaptions({ ok: false }), { step: '', bode: '', nyquist: '' });
});

test('plot captions summarise each plot in words', () => {
  const c = plotCaptions(computeView(example('discrete-pi.json')));
  assert.equal(c.step, 'Step response: overshoot 16.77%, settling time 900 ms.');
  assert.equal(c.bode, 'Loop Bode plot: phase margin 52.7 deg, gain margin 7.7 dB.');
  assert.equal(c.nyquist, 'Nyquist curve of the loop; the closed loop is stable.');
  const m = plotCaptions(computeView(example('mass-spring.json')));
  assert.equal(m.bode, 'Bode plot: peak gain 2.0 dB at 1.9799 rad/s.');
});
