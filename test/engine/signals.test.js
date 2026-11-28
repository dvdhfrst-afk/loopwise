import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSignal, signalValue, finalValue, isStep, describeSignal } from '../../src/signals.js';
import { close } from '../helpers.js';

test('defaults are filled in', () => {
  assert.deepEqual(normalizeSignal(undefined), { kind: 'none' });
  assert.deepEqual(normalizeSignal(2), { kind: 'step', amplitude: 2, start: 0 });
  assert.deepEqual(normalizeSignal({}), { kind: 'step', amplitude: 1, start: 0 });
  assert.deepEqual(normalizeSignal({ kind: 'ramp' }), { kind: 'ramp', slope: 1, start: 0 });
  assert.deepEqual(normalizeSignal({ kind: 'pulse', width: 0.5 }), { kind: 'pulse', amplitude: 1, start: 0, width: 0.5 });
  assert.deepEqual(normalizeSignal({ kind: 'sine', frequency: 3 }), { kind: 'sine', amplitude: 1, frequency: 3, start: 0, phase: 0 });
});

test('values over time', () => {
  const step = normalizeSignal({ kind: 'step', amplitude: 3, start: 1 });
  assert.equal(signalValue(step, 0.999), 0);
  assert.equal(signalValue(step, 1), 3);
  const ramp = normalizeSignal({ kind: 'ramp', slope: 2, start: 1 });
  assert.equal(signalValue(ramp, 3), 4);
  const pulse = normalizeSignal({ kind: 'pulse', amplitude: -1, start: 2, width: 1 });
  assert.equal(signalValue(pulse, 2.5), -1);
  assert.equal(signalValue(pulse, 3), 0);
  const sine = normalizeSignal({ kind: 'sine', amplitude: 2, frequency: Math.PI, phase: 90 });
  close(signalValue(sine, 1), -2, { atol: 1e-15 });
  const sum = normalizeSignal([{ kind: 'step' }, { kind: 'ramp', slope: 0.5 }]);
  assert.equal(signalValue(sum, 2), 2);
  assert.equal(signalValue(normalizeSignal(null), 5), 0);
});

test('final values, step detection and descriptions', () => {
  assert.equal(finalValue(normalizeSignal(4)), 4);
  assert.equal(finalValue(normalizeSignal({ kind: 'pulse' })), 0);
  assert.ok(Number.isNaN(finalValue(normalizeSignal({ kind: 'ramp' }))));
  assert.ok(Number.isNaN(finalValue(normalizeSignal({ kind: 'sine' }))));
  assert.equal(finalValue(normalizeSignal([1, 2])), 3);
  assert.ok(isStep(normalizeSignal(1)));
  assert.ok(isStep(normalizeSignal([1])));
  assert.ok(!isStep(normalizeSignal([1, 2])));
  assert.equal(describeSignal(normalizeSignal([{ kind: 'step', start: 2 }, { kind: 'sine', frequency: 5 }])), 'step 1 at 2 s + sine 1 at 5 rad/s from 0 s');
  assert.equal(describeSignal(normalizeSignal(null)), 'none');
});

test('bad signals name the field', () => {
  assert.throws(() => normalizeSignal({ kind: 'chirp' }, 'reference'), /reference\.kind must be one of/);
  assert.throws(() => normalizeSignal({ kind: 'step', amplitude: 'big' }, 'reference'), /reference\.amplitude must be a finite number/);
  assert.throws(() => normalizeSignal({ kind: 'step', start: -1 }), /signal\.start is out of range/);
  assert.throws(() => normalizeSignal({ kind: 'pulse', width: 0 }), /width is out of range/);
  assert.throws(() => normalizeSignal([{}, { kind: 'sine', frequency: -2 }], 'd'), /d\[1\]\.frequency/);
  assert.throws(() => normalizeSignal('step'), /must be an object/);
});
