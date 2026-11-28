// Text reports and CSV output for analysis results.

import { fmt, fmtData, fmtEng, fmtComplex, fmtFixed, fmtPercent, textTable } from './format.js';
import { toTF } from './convert.js';
import { Pid } from './pid.js';

const HZ = 1 / (2 * Math.PI);

/** RFC 4180 CSV from column names and equal-length value arrays. */
export function csv(columns) {
  const names = columns.map((c) => c.name);
  const n = columns.length ? columns[0].values.length : 0;
  for (const c of columns) if (c.values.length !== n) throw new RangeError('CSV columns must have equal lengths');
  const quote = (s) => (/[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const lines = [names.map(quote).join(',')];
  for (let i = 0; i < n; i++) lines.push(columns.map((c) => quote(fmtData(c.values[i]))).join(','));
  return lines.join('\n') + '\n';
}

/** CSV for one analysis result. */
export function resultToCsv(res, opts = {}) {
  const d = res.data ?? {};
  switch (res.type) {
    case 'step':
    case 'impulse':
      return csv([
        { name: 't_s', values: d.t },
        { name: 'y', values: d.y },
      ]);
    case 'bode': {
      const cols = [{ name: opts.hz ? 'f_hz' : 'w_rad_s', values: opts.hz ? Array.from(d.w, (w) => w * HZ) : d.w }];
      cols.push({ name: 'mag_db', values: d.magDb }, { name: 'phase_deg', values: d.phase });
      return csv(cols);
    }
    case 'nyquist':
      return csv([
        { name: 'w_rad_s', values: d.w },
        { name: 're', values: d.re },
        { name: 'im', values: d.im },
      ]);
    case 'simulate': {
      const cols = [
        { name: 't_s', values: d.t },
        { name: 'r', values: d.r },
        { name: 'y', values: d.y },
        { name: 'u', values: d.u },
        { name: 'u_limited', values: d.uSat },
        { name: 'e', values: d.e },
      ];
      if (d.integral) cols.push({ name: 'integral', values: d.integral });
      return csv(cols);
    }
    case 'margins': {
      const s = res.summary;
      const kind = [];
      const w = [];
      const v = [];
      for (const g of s.gainMargins ?? []) {
        kind.push('gain_margin_db');
        w.push(g.w);
        v.push(g.marginDb);
      }
      for (const p of s.phaseMargins ?? []) {
        kind.push('phase_margin_deg');
        w.push(p.w);
        v.push(p.margin);
      }
      return csv([
        { name: 'kind', values: kind },
        { name: 'w_rad_s', values: w },
        { name: 'value', values: v },
      ]);
    }
    case 'poles': {
      const ps = res.summary.poles ?? [];
      return csv([
        { name: 're', values: ps.map((p) => p.re) },
        { name: 'im', values: ps.map((p) => p.im) },
        { name: 'wn_rad_s', values: ps.map((p) => p.wn) },
        { name: 'zeta', values: ps.map((p) => p.zeta) },
        { name: 'multiplicity', values: ps.map((p) => p.multiplicity) },
      ]);
    }
    default: {
      const keys = Object.keys(res.summary ?? {}).filter((k) => typeof res.summary[k] === 'number');
      return csv([
        { name: 'metric', values: keys },
        { name: 'value', values: keys.map((k) => res.summary[k]) },
      ]);
    }
  }
}

function secs(x) {
  return Number.isFinite(x) ? fmtEng(x, 's', 4) : fmt(x);
}

function rads(x) {
  return Number.isFinite(x) ? `${fmt(x, 5)} rad/s` : fmt(x);
}

function db(x) {
  return Number.isFinite(x) ? `${fmtFixed(x, 2)} dB` : fmt(x);
}

function deg(x) {
  return Number.isFinite(x) ? `${fmtFixed(x, 2)} deg` : fmt(x);
}

/** Label and value rows for one result summary. */
export function summaryRows(res) {
  const s = res.summary;
  switch (res.type) {
    case 'step': {
      const rows = [
        ['steady state', fmt(s.steadyState, 6)],
        ['rise time', secs(s.riseTime)],
        ['peak', fmt(s.peak, 6)],
        ['peak time', secs(s.peakTime)],
        ['overshoot', fmtPercent(s.overshoot)],
        ['undershoot', fmtPercent(s.undershoot)],
        ['settling time', secs(s.settlingTime)],
      ];
      if (s.steadyStateError !== undefined) rows.push(['steady-state error', fmt(s.steadyStateError, 4)]);
      return rows;
    }
    case 'impulse':
      return [
        ['peak', fmt(s.peak, 6)],
        ['peak time', secs(s.peakTime)],
        ['direct term', fmt(s.directTerm, 4)],
      ];
    case 'bode':
      return [
        ['DC gain', `${fmt(s.dcGain, 6)} (${db(s.dcGainDb)})`],
        ['peak gain', `${fmt(s.peakGain, 6)} (${db(s.peakGainDb)})`],
        ['peak frequency', rads(s.peakFrequency)],
        ['bandwidth (-3 dB)', rads(s.bandwidth)],
        ['largest phase', `${deg(s.maxPhase)} at ${rads(s.maxPhaseFrequency)}`],
      ];
    case 'nyquist':
      return [
        ['clockwise encirclements of -1', fmt(s.encirclements)],
        ['open-loop unstable poles', fmt(s.openLoopUnstable)],
        ['closed-loop unstable poles', fmt(s.closedLoopUnstable)],
      ];
    case 'margins': {
      const rows = [
        ['gain margin', `${fmt(s.gainMargin, 5)} (${db(s.gainMarginDb)}) at ${rads(s.phaseCrossover)}`],
        ['phase margin', `${deg(s.phaseMargin)} at ${rads(s.gainCrossover)}`],
        ['closed loop', s.closedLoopStable ? 'stable' : 'UNSTABLE'],
      ];
      if ((s.gainMargins ?? []).length > 1 || (s.phaseMargins ?? []).length > 1) {
        for (const g of s.gainMargins ?? []) rows.push(['  phase crossover', `${rads(g.w)}: gain margin ${db(g.marginDb)}`]);
        for (const p of s.phaseMargins ?? []) rows.push(['  gain crossover', `${rads(p.w)}: phase margin ${deg(p.margin)}`]);
      }
      return rows;
    }
    case 'poles': {
      const rows = [
        ['stable', s.stable ? 'yes' : s.marginal ? 'marginally' : 'no'],
        ['gain', fmt(s.gain, 6)],
        ['DC gain', fmt(s.dcGain, 6)],
      ];
      for (const p of s.poles) {
        const mult = p.multiplicity > 1 ? ` (x${p.multiplicity})` : '';
        rows.push(['  pole', `${fmtComplex(p.re, p.im, 6)}${mult}   wn ${fmt(p.wn, 5)}  zeta ${fmt(p.zeta, 4)}`]);
      }
      for (const z of s.zeros) rows.push(['  zero', fmtComplex(z.re, z.im, 6)]);
      return rows;
    }
    case 'errors':
      return [
        ['system type', String(s.type)],
        ['position constant Kp', fmt(s.Kp, 6)],
        ['velocity constant Kv', fmt(s.Kv, 6)],
        ['acceleration constant Ka', fmt(s.Ka, 6)],
        ['error to a unit step', fmt(s.stepError, 6)],
        ['error to a unit ramp', fmt(s.rampError, 6)],
        ['error to a unit parabola', fmt(s.parabolaError, 6)],
      ];
    case 'simulate': {
      const rows = [
        ['reference', s.reference],
        ['final value', fmt(s.finalValue, 6)],
        ['final error', fmt(s.finalError, 6)],
        ['largest |output|', fmt(s.peakOutput, 6)],
      ];
      if (s.overshoot !== undefined) {
        rows.push(
          ['rise time', secs(s.riseTime)],
          ['peak', fmt(s.peak, 6)],
          ['peak time', secs(s.peakTime)],
          ['overshoot', fmtPercent(s.overshoot)],
          ['settling time', secs(s.settlingTime)],
        );
      }
      rows.push(
        ['peak command', fmt(s.peakCommand, 6)],
        ['time at a limit', fmtPercent(100 * s.saturationFraction)],
      );
      if (s.saturationFraction > 0) rows.push(['  limited from', `${secs(s.saturatedFrom)} to ${secs(s.saturatedUntil)}`]);
      rows.push(['internal step', secs(s.internalStep)]);
      return rows;
    }
    default:
      return Object.entries(s).map(([k, v]) => [k, fmt(v)]);
  }
}

const TITLES = {
  step: 'step response',
  impulse: 'impulse response',
  bode: 'frequency response',
  nyquist: 'Nyquist stability',
  margins: 'stability margins',
  poles: 'poles and zeros',
  errors: 'steady-state errors',
  simulate: 'closed-loop simulation',
};

const TARGETS = {
  open: 'loop transfer function L = C P H',
  closed: 'closed loop, reference to output',
  plant: 'plant',
  controller: 'controller',
  sensor: 'sensor',
  prefilter: 'prefilter',
  loop: 'the loop with its limits',
};

/** Describe a built system in one line. */
export function systemLine(sys) {
  if (sys instanceof Pid) {
    const p = sys.toParallel();
    const parts = [`kp ${fmt(p.kp, 6)}`, `ki ${fmt(p.ki, 6)}`, `kd ${fmt(p.kd, 6)}`];
    if (p.tf) parts.push(`tf ${fmt(p.tf, 6)}`);
    if (sys.b !== 1) parts.push(`b ${fmt(sys.b)}`);
    if (sys.c !== 1) parts.push(`c ${fmt(sys.c)}`);
    return `PID (parallel gains) ${parts.join(', ')}`;
  }
  const tf = toTF(sys);
  const kind = sys.kind === 'ss' ? `state space, ${sys.nStates} states: ` : '';
  const ts = tf.ts > 0 ? `   [discrete, ts ${fmtEng(tf.ts, 's')}]` : '';
  return `${kind}${tf.toString(6)}${ts}`;
}

/**
 * Full text report for runProject() output.
 * @param {import('./project.js').Project} project
 * @param {ReturnType<import('./analyze.js').runProject>} run
 */
export function textReport(project, run) {
  const out = [];
  out.push(`loopwise report: ${project.name}`);
  if (project.description) out.push(wrap(project.description, 76, '  '));
  out.push('');
  out.push('Systems');
  const names = [...project.systems.keys()];
  const w = Math.max(...names.map((n) => n.length));
  for (const n of names) out.push(`  ${n.padEnd(w)}  ${systemLine(project.systems.get(n))}`);
  if (project.loop) {
    const l = project.loop;
    out.push('');
    out.push('Loop');
    const parts = [`plant ${l.plant}`, `controller ${l.controller}`];
    if (l.sensor) parts.push(`sensor ${l.sensor}`);
    if (l.prefilter) parts.push(`prefilter ${l.prefilter}`);
    out.push(`  ${parts.join(', ')}`);
    out.push(`  ${l.sampleTime > 0 ? `sampled every ${fmtEng(l.sampleTime, 's')} (${l.discretization} for LTI controllers, PID integrator ${l.pidMethods.integrator}, derivative ${l.pidMethods.derivative})` : 'continuous controller'}`);
    if (l.limits) out.push(`  actuator limits ${fmt(l.limits.min ?? -Infinity)} to ${fmt(l.limits.max ?? Infinity)}`);
    if (l.feedback === 'positive') out.push('  positive feedback');
  }
  for (const r of run.results) {
    out.push('');
    const target = TARGETS[r.of] ?? r.of;
    out.push(`[${r.id}] ${r.title || TITLES[r.type] || r.type} of ${target}`);
    if (!r.ok) {
      out.push(`  error: ${r.error}`);
      continue;
    }
    if (r.system && r.type !== 'simulate') out.push(`  ${r.system.text}${r.system.ts > 0 ? `   [discrete, ts ${fmtEng(r.system.ts, 's')}]` : ''}`);
    const rows = summaryRows(r);
    const lw = Math.max(...rows.map((x) => x[0].length));
    for (const [k, v] of rows) out.push(`  ${k.padEnd(lw)}  ${v}`);
    for (const wmsg of r.warnings ?? []) out.push(`  note: ${wmsg}`);
  }
  if (run.requirements.length) {
    out.push('');
    out.push('Requirements');
    const rows = run.requirements.map((q) => [
      q.pass ? 'pass' : 'FAIL',
      q.label,
      fmt(q.value, 5),
      q.min !== undefined ? fmt(q.min) : '',
      q.max !== undefined ? fmt(q.max) : '',
    ]);
    out.push(
      textTable(['', 'requirement', 'value', 'min', 'max'], rows, { align: ['l', 'l', 'r', 'r', 'r'] })
        .split('\n')
        .map((l) => '  ' + l)
        .join('\n'),
    );
    const met = run.requirements.filter((q) => q.pass).length;
    out.push('');
    out.push(`${met} of ${run.requirements.length} requirements met`);
  }
  return out.join('\n') + '\n';
}

function wrap(text, width, indent) {
  const words = text.split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  for (const w of words) {
    if ((cur + ' ' + w).trim().length > width - indent.length) {
      lines.push(indent + cur.trim());
      cur = w;
    } else cur += ' ' + w;
  }
  if (cur.trim()) lines.push(indent + cur.trim());
  return lines.join('\n');
}
