// Rows for the metrics panel, from a computed view. Pure, tested in Node.
// Every row carries a stable id so a row can be found on the page by its
// data-metric attribute.

import { fmt, fmtEng, fmtFixed, fmtPercent, fmtComplex } from '../../src/format.js';

function secs(x) {
  return Number.isFinite(x) ? fmtEng(x, 's', 4) : 'n/a';
}

function rads(x) {
  if (x === 0) return '0 rad/s';
  return Number.isFinite(x) ? `${fmt(x, 5)} rad/s` : 'n/a';
}

function atLimit(sat) {
  if (!(sat.fraction > 0) || !Number.isFinite(sat.first)) return 'never';
  return `${secs(sat.first)} to ${secs(sat.last)}`;
}

function row(id, label, value, raw, status = '', detail = '') {
  return { id, label, value, raw, status, detail };
}

function marginRows(m) {
  const gm = Number.isFinite(m.gainMarginDb)
    ? `${fmtFixed(m.gainMarginDb, 2)} dB at ${rads(m.phaseCrossover)}`
    : 'infinite (no phase crossover)';
  const pm = Number.isFinite(m.phaseMargin) ? `${fmtFixed(m.phaseMargin, 2)} deg at ${rads(m.gainCrossover)}` : 'infinite (no gain crossover)';
  return [
    row('closedLoopStable', 'Closed loop', m.closedLoopStable ? 'stable' : 'unstable', m.closedLoopStable ? 1 : 0, m.closedLoopStable ? 'good' : 'bad'),
    row('gainMargin', 'Gain margin', gm, m.gainMarginDb, m.gainMarginDb > 0 ? '' : 'bad'),
    row('phaseMargin', 'Phase margin', pm, m.phaseMargin, m.phaseMargin > 0 ? '' : 'bad'),
  ];
}

function stepRows(step, { error = true } = {}) {
  const m = step.metrics;
  const rows = [
    row('riseTime', 'Rise time (10 to 90%)', secs(m.riseTime), m.riseTime),
    row('overshoot', 'Overshoot', fmtPercent(m.overshoot), m.overshoot),
    row('peakTime', 'Peak time', secs(m.peakTime), m.peakTime),
    row('settlingTime', 'Settling time (2%)', m.settled ? secs(m.settlingTime) : 'not settled', m.settlingTime),
    row('steadyState', 'Final value', fmt(step.final, 6), step.final),
  ];
  if (error && Number.isFinite(step.final)) rows.push(row('steadyStateError', 'Steady-state error', fmt(1 - step.final, 4), 1 - step.final));
  return rows;
}

function poleRows(poles, ts) {
  return poles.map((p, i) => {
    const where = fmtComplex(p.re, p.im, 5);
    const stable = ts > 0 ? Math.hypot(p.re, p.im) < 1 : p.re < 0;
    const extra = Number.isFinite(p.wn) ? `wn ${fmt(p.wn, 4)}, zeta ${fmt(p.zeta, 3)}` : 'deadbeat';
    const mult = p.multiplicity > 1 ? ` (x${p.multiplicity})` : '';
    return row(`pole${i}`, `Pole ${i + 1}`, `${where}${mult}`, p.re, stable ? '' : 'bad', extra);
  });
}

function requirementBounds(r) {
  if (r.min !== undefined && r.max !== undefined) return `between ${fmt(r.min, 5)} and ${fmt(r.max, 5)}`;
  if (r.min !== undefined) return `at least ${fmt(r.min, 5)}`;
  if (r.max !== undefined) return `at most ${fmt(r.max, 5)}`;
  return '';
}

/**
 * @returns {{title: string, rows: ReturnType<typeof row>[]}[]}
 */
export function metricGroups(view) {
  if (!view.ok) return [];
  const groups = [];
  if (view.kind === 'loop') {
    groups.push({ title: 'Stability of the loop', rows: marginRows(view.margins) });
    groups.push({ title: 'Closed-loop step', rows: [...stepRows(view.step), row('bandwidth', 'Bandwidth (-3 dB)', rads(view.summary.bandwidth), view.summary.bandwidth)] });
    const e = view.summary.errors;
    const k = e.type === 0 ? ['Kp', 'Position constant Kp', e.Kp] : e.type === 1 ? ['Kv', 'Velocity constant Kv', e.Kv] : ['Ka', 'Acceleration constant Ka', e.Ka];
    groups.push({
      title: 'Loop error constants',
      rows: [
        row('type', 'System type', String(e.type), e.type),
        row(k[0], k[1], fmt(k[2], 5), k[2]),
        row('stepError', 'Error to a unit step', fmt(e.stepError, 4), e.stepError),
        row('rampError', 'Error to a unit ramp', fmt(e.rampError, 4), e.rampError),
      ],
    });
    if (view.limited) {
      const l = view.limited;
      groups.push({
        title: 'With actuator limits',
        rows: [
          row('limitedOvershoot', 'Overshoot', fmtPercent(l.metrics.overshoot), l.metrics.overshoot, l.metrics.overshoot > view.step.metrics.overshoot + 0.5 ? 'bad' : ''),
          row('limitedSettling', 'Settling time (2%)', l.metrics.settled ? secs(l.metrics.settlingTime) : 'not settled', l.metrics.settlingTime),
          row('timeAtLimit', 'At a limit', atLimit(l.saturation), l.saturation.fraction),
          row('peakCommand', 'Largest command', fmt(l.peakCommand, 5), l.peakCommand),
        ],
      });
    }
    groups.push({ title: 'Closed-loop poles', rows: poleRows(view.poles, view.sampleTime) });
  } else {
    groups.push({
      title: `System ${view.system.name}`,
      rows: [
        row('stable', 'Stability', view.stable ? 'stable' : 'not stable', view.stable ? 1 : 0, view.stable ? 'good' : 'bad'),
        row('dcGain', 'DC gain', fmt(view.dcGain, 6), view.dcGain),
        row('peakGain', 'Peak gain', `${fmt(view.peak.gain, 5)} (${fmtFixed(view.peak.gainDb, 2)} dB) at ${rads(view.peak.w)}`, view.peak.gain),
        row('bandwidth', 'Bandwidth (-3 dB)', rads(view.bandwidth), view.bandwidth),
      ],
    });
    groups.push({ title: 'Step response', rows: stepRows(view.step, { error: false }) });
    groups.push({ title: 'Poles', rows: poleRows(view.poles, view.sampleTime) });
  }
  if (view.requirements.length) {
    groups.push({
      title: 'Requirements',
      rows: view.requirements.map((r, i) => row(`req${i}`, r.label, `${r.pass ? 'pass' : 'FAIL'}, ${fmt(r.value, 5)}`, r.value, r.pass ? 'good' : 'bad', requirementBounds(r))),
    });
  }
  return groups;
}

/** One-line text summaries used as accessible descriptions of the plots. */
export function plotCaptions(view) {
  if (!view.ok) return { step: '', bode: '', nyquist: '' };
  const m = view.step.metrics;
  const step = `Step response: overshoot ${fmtPercent(m.overshoot)}, settling time ${m.settled ? secs(m.settlingTime) : 'not settled'}.`;
  let bode;
  let nyquist;
  if (view.kind === 'loop') {
    const g = view.margins;
    bode = `Loop Bode plot: phase margin ${Number.isFinite(g.phaseMargin) ? fmtFixed(g.phaseMargin, 1) + ' deg' : 'infinite'}, gain margin ${Number.isFinite(g.gainMarginDb) ? fmtFixed(g.gainMarginDb, 1) + ' dB' : 'infinite'}.`;
    const enc = view.summary.closedLoopStable ? 'stable' : 'unstable';
    nyquist = `Nyquist curve of the loop; the closed loop is ${enc}.`;
  } else {
    bode = `Bode plot: peak gain ${fmtFixed(view.peak.gainDb, 1)} dB at ${rads(view.peak.w)}.`;
    nyquist = 'Nyquist curve of the system.';
  }
  return { step, bode, nyquist };
}
