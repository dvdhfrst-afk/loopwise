// Everything the page draws, computed from a project with the same engine
// modules the command line uses. Pure: tested in Node, run in the browser.

import { loadProject, ProjectError } from '../../src/project.js';
import { loopSummary, runProject, poleInfo, describeSystem } from '../../src/analyze.js';
import { frequencyGrid, freqResponse, bode, peakGain } from '../../src/freq.js';
import { margins as marginsOf, bandwidth } from '../../src/margins.js';
import { stepInfo } from '../../src/response.js';
import { simulateLoop } from '../../src/sim.js';
import { toTF } from '../../src/convert.js';

const BODE_POINTS = 500;

/**
 * Nyquist view around -1 and the origin. A bounded curve is shown whole;
 * a curve that runs off to infinity (poles on the imaginary axis or the
 * unit circle, such as integrators) or reaches past radius 30 is cut at
 * radius 4, which keeps the critical point readable.
 */
export function nyquistView(re, im, { unbounded = false } = {}) {
  let maxMag = 0;
  for (let i = 0; i < re.length; i++) {
    const m = Math.hypot(re[i], im[i]);
    if (Number.isFinite(m)) maxMag = Math.max(maxMag, m);
  }
  const r = !unbounded && maxMag <= 30 ? Math.max(1.5, maxMag * 1.05) : 4;
  let x0 = -1.2;
  let x1 = 0.2;
  let y0 = -0.7;
  let y1 = 0.7;
  for (let i = 0; i < re.length; i++) {
    const x = re[i];
    const y = im[i];
    if (!Number.isFinite(x) || !Number.isFinite(y) || Math.hypot(x, y) > r) continue;
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    y0 = Math.min(y0, y, -y);
    y1 = Math.max(y1, y, -y);
  }
  const padX = 0.08 * (x1 - x0);
  const padY = 0.08 * (y1 - y0);
  return { xDomain: [x0 - padX, x1 + padX], yDomain: [y0 - padY, y1 + padY] };
}

/** Bode data with markers at the crossovers that set the margins. */
export function bodeView(sys, m) {
  const w = frequencyGrid(sys, { points: BODE_POINTS });
  const b = bode(sys, { w });
  const out = { w: b.w, magDb: b.magDb, phase: b.phase, magMarkers: [], phaseMarkers: [] };
  if (m) {
    if (Number.isFinite(m.gainCrossover) && m.gainCrossover > 0) {
      const ph = bode(sys, { w: [m.gainCrossover] }).phase[0];
      out.magMarkers.push({ x: m.gainCrossover, y: 0, label: `gain crossover ${fmtW(m.gainCrossover)}` });
      out.phaseMarkers.push({ x: m.gainCrossover, y: ph, label: `PM ${m.phaseMargin.toFixed(1)} deg` });
    }
    if (Number.isFinite(m.phaseCrossover) && m.phaseCrossover > 0) {
      const g = bode(sys, { w: [m.phaseCrossover] });
      out.magMarkers.push({ x: m.phaseCrossover, y: g.magDb[0], label: `GM ${m.gainMarginDb.toFixed(1)} dB` });
      out.phaseMarkers.push({ x: m.phaseCrossover, y: g.phase[0], label: `phase crossover ${fmtW(m.phaseCrossover)}` });
    }
  }
  return out;
}

function fmtW(w) {
  return `${Number(w.toPrecision(4))} rad/s`;
}

/** True when a system has poles on the stability boundary. */
export function hasBoundaryPoles(sys) {
  const tf = toTF(sys);
  return tf.poleClusters().some(({ root: p }) => (tf.ts > 0 ? Math.abs(Math.hypot(p.re, p.im) - 1) < 1e-9 : Math.abs(p.re) < 1e-9));
}

function nyquistData(sys) {
  const w = frequencyGrid(sys, { points: BODE_POINTS });
  const r = freqResponse(sys, w);
  return { w: r.w ?? w, re: r.re, im: r.im, ...nyquistView(r.re, r.im, { unbounded: hasBoundaryPoles(sys) }) };
}

function stepView(info) {
  const m = info.metrics;
  const out = { t: info.t, y: info.y, final: info.final, metrics: m, markers: [], band: null, discrete: !!info.discrete };
  if (Number.isFinite(info.final)) {
    const band = 0.02 * Math.abs(info.final);
    out.band = [info.final - band, info.final + band];
    if (m.overshoot > 0 && Number.isFinite(m.peakTime)) out.markers.push({ x: m.peakTime, y: m.peak, label: `peak ${m.overshoot.toFixed(1)}%` });
    if (Number.isFinite(m.settlingTime) && m.settlingTime > 0) {
      out.markers.push({ x: m.settlingTime, y: interp(info.t, info.y, m.settlingTime), label: `settled ${Number(m.settlingTime.toPrecision(3))} s`, below: true });
    }
  }
  return out;
}

function interp(t, y, x) {
  let k = 0;
  while (k < t.length - 2 && t[k + 1] < x) k++;
  const f = (x - t[k]) / (t[k + 1] - t[k] || 1);
  return y[k] + f * (y[k + 1] - y[k]);
}

function polesOf(tf) {
  return tf.poleClusters().map((c) => ({ ...poleInfo(c.root, tf.ts), multiplicity: c.multiplicity }));
}

/**
 * Compute the page for a project.
 * @param {object} obj parsed project JSON
 * @param {{requirements?: boolean, simulate?: boolean}} [opts] skip the slower parts while a slider moves
 */
export function computeView(obj, opts = {}) {
  let project;
  try {
    project = loadProject(obj);
  } catch (err) {
    if (err instanceof ProjectError) return { ok: false, errors: err.errors };
    return { ok: false, errors: [{ path: '', message: err.message }] };
  }
  try {
    const view = project.loop ? loopView(project, opts) : systemView(project);
    view.ok = true;
    view.name = project.name;
    view.description = project.description;
    view.requirements = [];
    if (opts.requirements !== false && project.requirements.length) {
      view.requirements = runProject(project).requirements;
    }
    return view;
  } catch (err) {
    if (err instanceof RangeError || err instanceof TypeError) return { ok: false, errors: [{ path: '', message: err.message }] };
    throw err;
  }
}

function loopView(project, opts) {
  const L = project.openLoop();
  const T = project.closedLoop();
  const s = loopSummary(project);
  const m = marginsOf(L);
  // loopSummary already ran the closed-loop step response.
  const step = stepView({ t: s.step.t, y: s.step.y, final: s.step.steadyState, metrics: s.step, discrete: T.ts > 0 });
  const view = {
    kind: 'loop',
    sampled: s.sampled,
    sampleTime: s.sampleTime,
    open: s.open,
    closed: s.closed,
    summary: s,
    margins: m,
    bode: bodeView(L, m),
    nyquist: nyquistData(L),
    step,
    limited: null,
    poles: s.closedLoopPoles,
  };
  const limits = project.loop.limits;
  if (opts.simulate !== false && limits && (Number.isFinite(limits.min) || Number.isFinite(limits.max)) && T.isStable()) {
    // Saturation slows the loop down, so give it longer when it has not
    // settled within the linear response's window.
    const tEnd = step.t[step.t.length - 1];
    let sim = simulateLoop(project.loopSpec(), { tFinal: tEnd, final: step.final });
    if (!sim.metrics.settled) {
      sim = simulateLoop(project.loopSpec(), { tFinal: 3 * tEnd, final: step.final });
      // Draw the linear response over the same window; its metrics are exact already.
      const longer = stepInfo(T, { tFinal: 3 * tEnd, points: 900 });
      view.step.t = longer.t;
      view.step.y = longer.y;
    }
    view.limited = { t: sim.t, y: sim.y, u: sim.uSat, metrics: sim.metrics, saturation: sim.saturation, peakCommand: sim.peakCommand };
  }
  return view;
}

function systemView(project) {
  const name = Object.keys(project.raw.systems)[0];
  const sys = toTF(project.target(name));
  const info = stepInfo(sys, { points: 600 });
  return {
    kind: 'system',
    system: { name, ...describeSystem(sys) },
    sampled: sys.ts > 0,
    sampleTime: sys.ts,
    bode: bodeView(sys, null),
    nyquist: nyquistData(sys),
    step: stepView({ ...info, discrete: sys.ts > 0 }),
    poles: polesOf(sys),
    dcGain: sys.dcGain(),
    peak: peakGain(sys),
    bandwidth: bandwidth(sys),
    stable: sys.isStable(),
    limited: null,
  };
}
