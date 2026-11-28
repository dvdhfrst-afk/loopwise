// The page: wires the editor, plots and metrics panel to the engine.
// Numbers come from the same modules the command line uses (served from
// /src/), so what the page shows matches `loopwise analyze`.

import { parseProjectText, serializeProject, loadProject, ProjectError } from '../src/project.js';
import { runProject } from '../src/analyze.js';
import { textReport, systemLine } from '../src/report.js';
import { fmt, fmtFixed } from '../src/format.js';
import { createApi, ApiError } from './lib/api.js';
import { computeView } from './lib/view.js';
import { metricGroups, plotCaptions } from './lib/metrics.js';
import { Plot, stairs } from './lib/plot.js';
import {
  editorFromProject,
  applyField,
  convertPid,
  PID_FIELDS,
  WEIGHT_FIELDS,
  SLIDER_STEPS,
  sliderRange,
  sliderToValue,
  valueToSlider,
  newProject,
  slugify,
} from './lib/state.js';

const api = createApi();
const $ = (id) => document.getElementById(id);

const state = {
  project: null,
  name: '', // file name in the project folder, without .json
  view: null,
  ranges: new Map(), // slider ranges, fixed while the editor is open
  serverUp: true,
};

// ------------------------------------------------------------------ helpers

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'text') node.textContent = v;
    else if (k === 'class') node.className = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children.flat(Infinity)) if (c !== null && c !== undefined && c !== false) node.append(c);
  return node;
}

function color(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function setStatus(text, bad = false) {
  const s = $('status');
  s.textContent = text;
  s.classList.toggle('bad', bad);
}

// ------------------------------------------------------------------- editor

const TYPE_NAMES = {
  zpk: 'Zeros, poles and gain',
  ss: 'State space',
  series: 'Systems in series',
  parallel: 'Systems in parallel',
  feedback: 'A feedback connection',
  discretize: 'A discretized system',
};

const PART_TITLES = { plant: 'Plant', controller: 'Controller', sensor: 'Sensor', focus: 'System' };

function fieldId(part, key) {
  return `f-${part}-${key}`;
}

function textField(part, key, label, value, { hint, mono = true, placeholder } = {}) {
  const id = fieldId(part, key);
  const err = el('span', { id: `${id}-error`, class: 'error', role: 'alert' });
  const hintEl = hint ? el('span', { id: `${id}-hint`, class: 'hint', text: hint }) : null;
  const input = el('input', {
    id,
    type: 'text',
    class: mono ? 'num' : '',
    value,
    placeholder,
    spellcheck: 'false',
    autocomplete: 'off',
    'aria-describedby': [hintEl ? `${id}-hint` : '', `${id}-error`].filter(Boolean).join(' '),
    'data-part': part,
    'data-key': key,
  });
  input.addEventListener('input', () => onFieldInput(input, false));
  input.addEventListener('change', () => onFieldInput(input, true));
  return el('div', { class: 'field' }, el('label', { for: id, text: label }), input, hintEl, err);
}

function sliderField(part, f, value) {
  const id = fieldId(part, f.key);
  const v = Number(value);
  const key = `${part}.${f.key}`;
  if (!state.ranges.has(key)) state.ranges.set(key, sliderRange(v));
  const range = state.ranges.get(key);
  const label = f.unit ? `${f.label} (${f.unit})` : f.label;
  const err = el('span', { id: `${id}-error`, class: 'error', role: 'alert' });
  const input = el('input', {
    id,
    type: 'text',
    class: 'num',
    value,
    spellcheck: 'false',
    autocomplete: 'off',
    'aria-describedby': `${id}-error`,
    'data-part': part,
    'data-key': f.key,
  });
  const slider = el('input', {
    id: `${id}-slider`,
    type: 'range',
    min: 0,
    max: SLIDER_STEPS,
    step: 1,
    value: valueToSlider(v, range),
    'aria-label': `${f.label}, logarithmic slider from 0 and ${fmt(range.lo)} to ${fmt(range.hi)}`,
    'aria-valuetext': fmt(v, 4),
    'data-part': part,
    'data-key': f.key,
  });
  input.addEventListener('input', () => onFieldInput(input, false));
  input.addEventListener('change', () => onFieldInput(input, true));
  slider.addEventListener('input', () => onSlider(slider, input, false));
  slider.addEventListener('change', () => onSlider(slider, input, true));
  return el('div', { class: 'field' }, el('label', { for: id, text: label }), el('div', { class: 'slider-row' }, slider, input), err);
}

function selectField(part, key, label, options, value, onChange) {
  const id = fieldId(part, key);
  const select = el(
    'select',
    { id, 'data-part': part, 'data-key': key },
    options.map(([v, text]) => el('option', { value: v, text, selected: v === value })),
  );
  select.addEventListener('change', () => onChange(select.value));
  return el('div', { class: 'field' }, el('label', { for: id, text: label }), select);
}

function systemSection(part, sys) {
  const title = el('h3', {}, `${PART_TITLES[part]} `, el('span', { class: 'sys-name', text: sys.name }));
  const body = [];
  const discrete = sys.ts !== '';
  const v = discrete ? 'z' : 's';
  if (sys.kind === 'tf') {
    body.push(textField(part, 'num', `Numerator in ${v}`, sys.num, { hint: 'Coefficients, highest power first, or an expression' }));
    body.push(textField(part, 'den', `Denominator in ${v}`, sys.den, { placeholder: v === 's' ? '(s + 1)(0.2 s + 1)' : 'z - 0.5' }));
    body.push(textField(part, 'ts', 'Sample time (s)', sys.ts, { hint: 'Leave empty for a continuous system' }));
  } else if (sys.kind === 'gain') {
    body.push(textField(part, 'value', 'Gain', sys.value));
  } else if (sys.kind === 'pid') {
    body.push(
      selectField(
        part,
        'form',
        'PID form',
        [
          ['parallel', 'parallel: kp + ki/s + kd s'],
          ['standard', 'standard: kp (1 + 1/(ti s) + td s)'],
          ['series', 'series: kc (1 + 1/(ti s))(1 + td s)'],
        ],
        sys.form,
        (form) => onPidForm(part, form),
      ),
    );
    for (const f of PID_FIELDS[sys.form]) {
      if (f.slider) body.push(sliderField(part, f, sys.fields[f.key]));
      else body.push(textField(part, f.key, f.unit ? `${f.label} (${f.unit})` : f.label, sys.fields[f.key], { hint: f.key === 'tf' ? '0 means an ideal derivative' : f.optional ? 'Leave empty for none' : undefined }));
    }
    body.push(el('div', { class: 'pair' }, WEIGHT_FIELDS.map((w) => textField(part, w.key, w.label, sys.fields[w.key]))));
    if (discrete) body.push(textField(part, 'ts', 'Sample time (s)', sys.ts, { hint: 'Leave empty for a continuous controller' }));
  } else {
    let line = sys.type;
    try {
      line = systemLine(loadProject(state.project).systems.get(sys.name));
    } catch {
      // the problems panel already lists why
    }
    body.push(el('p', { class: 'hint', text: `${TYPE_NAMES[sys.type] ?? sys.type}: edit it in the project file.` }));
    body.push(el('div', { class: 'readonly', text: line }));
  }
  return el('div', { class: 'section', 'data-section': part }, title, body);
}

function loopSection(loop) {
  return el(
    'div',
    { class: 'section', 'data-section': 'loop' },
    el('h3', { text: 'Loop' }),
    textField('loop', 'sampleTime', 'Controller sample time (s)', loop.sampleTime, { hint: 'Leave empty for a continuous controller' }),
    selectField(
      'loop',
      'discretization',
      'Discretize controllers with',
      [
        ['tustin', 'Tustin (bilinear)'],
        ['zoh', 'zero-order hold'],
      ],
      loop.discretization,
      (value) => commitField('loop', 'discretization', value, true),
    ),
    el(
      'div',
      { class: 'pair' },
      textField('loop', 'min', 'Lower actuator limit', loop.min, { hint: 'Empty: none' }),
      textField('loop', 'max', 'Upper actuator limit', loop.max, { hint: 'Empty: none' }),
    ),
  );
}

function buildEditor() {
  const ed = editorFromProject(state.project);
  $('project-title').textContent = ed.name;
  const root = $('editor');
  root.replaceChildren();
  if (ed.hasLoop) {
    for (const part of ['plant', 'controller', 'sensor']) if (ed[part]) root.append(systemSection(part, ed[part]));
    root.append(loopSection(ed.loop));
  } else if (ed.focus) {
    root.append(systemSection('focus', ed.focus));
  }
  $('step-title').textContent = ed.hasLoop ? 'Closed-loop step response' : 'Step response';
  $('nyquist-title').textContent = ed.hasLoop ? 'Nyquist of the loop' : 'Nyquist';
  $('bode-title').textContent = ed.hasLoop ? 'Bode of the loop' : 'Bode';
}

function showFieldError(input, message) {
  const err = $(`${input.id}-error`);
  if (err) err.textContent = message ?? '';
  if (message) input.setAttribute('aria-invalid', 'true');
  else input.removeAttribute('aria-invalid');
}

function commitField(part, key, text, full) {
  const r = applyField(state.project, part, key, text);
  if (r.error) return r;
  state.project = r.project;
  schedule(full);
  return r;
}

function onFieldInput(input, full) {
  const { part, key } = input.dataset;
  const r = commitField(part, key, input.value, full);
  showFieldError(input, r.error);
  const slider = $(`${input.id}-slider`);
  if (!r.error && slider) {
    const v = Number(input.value);
    const rk = `${part}.${key}`;
    let range = state.ranges.get(rk);
    if (v > 0 && (v < range.lo || v > range.hi)) {
      range = sliderRange(v);
      state.ranges.set(rk, range);
    }
    slider.value = String(valueToSlider(v, range));
    slider.setAttribute('aria-valuetext', fmt(v, 4));
  }
}

function onSlider(slider, input, full) {
  const { part, key } = slider.dataset;
  const v = sliderToValue(Number(slider.value), state.ranges.get(`${part}.${key}`));
  input.value = String(v);
  slider.setAttribute('aria-valuetext', fmt(v, 4));
  const r = commitField(part, key, input.value, full);
  showFieldError(input, r.error);
}

function onPidForm(part, form) {
  const r = convertPid(state.project, part, form);
  if (r.error) {
    setStatus(r.error, true);
    return;
  }
  state.project = r.project;
  state.ranges.clear();
  buildEditor();
  schedule(true);
  $(fieldId(part, 'form'))?.focus();
}

// -------------------------------------------------------------------- plots

const plots = {};

function makePlots() {
  plots.step = new Plot($('step-plot'), {
    x: { kind: 'linear', label: 'time (s)' },
    y: { label: 'output' },
    readout: $('step-readout'),
    readoutHint: 'Point at the plot to read values.',
    describePoint: describeStep,
  });
  plots.nyquist = new Plot($('nyquist-plot'), {
    x: { kind: 'linear', label: 'real' },
    y: { label: 'imaginary' },
    aspect: 'equal',
    readout: $('nyquist-readout'),
    readoutHint: 'Point at the curve to read values.',
    describePoint: (i, data) => {
      const w = data.w[i];
      const re = data.series[0].x[i];
      const im = data.series[0].y[i];
      return `w ${fmt(w, 4)} rad/s: ${fmt(re, 4)} ${im < 0 ? '-' : '+'} ${fmt(Math.abs(im), 4)}j, |L| ${fmt(Math.hypot(re, im), 4)}, distance to -1 ${fmt(Math.hypot(re + 1, im), 4)}`;
    },
  });
  const bodeReadout = (i) => {
    const b = state.view?.bode;
    if (!b) return '';
    return `w ${fmt(b.w[i], 4)} rad/s: magnitude ${fmtFixed(b.magDb[i], 2)} dB, phase ${fmtFixed(b.phase[i], 2)} deg`;
  };
  plots.mag = new Plot($('bode-mag'), {
    x: { kind: 'log', label: 'frequency (rad/s)' },
    y: { label: 'magnitude (dB)' },
    readout: $('bode-readout'),
    readoutHint: 'Point at either plot to read values.',
    describePoint: bodeReadout,
  });
  plots.phase = new Plot($('bode-phase'), {
    x: { kind: 'log', label: 'frequency (rad/s)' },
    y: { label: 'phase (deg)' },
    readout: $('bode-readout'),
    readoutHint: 'Point at either plot to read values.',
    describePoint: bodeReadout,
  });
}

function describeStep(i, data) {
  const s = data.series[0];
  const parts = [`t ${fmt(s.x[i], 4)} s`, `${data.series.length > 1 ? 'linear ' : ''}y ${fmt(s.y[i], 5)}`];
  const lim = data.series[1];
  if (lim) {
    const k = Math.min(lim.x.length - 1, nearest(lim.x, s.x[i]));
    parts.push(`with limits ${fmt(lim.y[k], 5)}`);
  }
  return parts.join(', ');
}

function nearest(xs, x) {
  let best = 0;
  for (let k = 1; k < xs.length; k++) if (Math.abs(xs[k] - x) < Math.abs(xs[best] - x)) best = k;
  return best;
}

function drawPlots(view) {
  const c1 = color('--series-1');
  const c2 = color('--series-2');
  const c3 = color('--series-3');
  const band = color('--band');
  const text = color('--plot-text');

  // Step.
  const st = view.step;
  const main = st.discrete ? stairs(st.t, st.y) : { x: st.t, y: st.y };
  const series = [{ ...main, color: c1, label: view.kind === 'loop' ? 'linear loop' : 'step' }];
  const showLimited = view.limited && $('limited-toggle').checked;
  $('limited-toggle-wrap').hidden = !view.limited;
  if (showLimited) series.push({ x: view.limited.t, y: view.limited.y, color: c2, label: 'with actuator limits', width: 2 });
  plots.step.set({
    series,
    bands: st.band ? [{ y0: st.band[0], y1: st.band[1], color: band }] : [],
    hlines: Number.isFinite(st.final) ? [{ y: st.final }] : [],
    markers: st.markers.map((m) => ({ ...m, color: c1 })),
    yInclude: [0],
    legend: series.length > 1,
  });

  // Nyquist: the curve for w > 0, its mirror image for w < 0.
  const nq = view.nyquist;
  plots.nyquist.set({
    series: [
      { x: nq.re, y: nq.im, color: c1, label: 'w > 0' },
      { x: nq.re, y: Array.from(nq.im, (v) => -v), color: c1, dash: [5, 4], width: 1.25, label: 'w < 0' },
    ],
    w: nq.w,
    xDomain: nq.xDomain,
    yDomain: nq.yDomain,
    circle: { cx: 0, cy: 0, r: 1 },
    hlines: [{ y: 0, dash: [], color: color('--plot-grid') }],
    markers: [{ x: -1, y: 0, shape: 'cross', color: color('--bad'), label: '-1' }],
  });

  // Bode.
  const b = view.bode;
  const vlines = view.sampled ? [{ x: Math.PI / view.sampleTime, color: text, dash: [2, 4] }] : [];
  plots.mag.set({
    series: [{ x: b.w, y: b.magDb, color: c1 }],
    hlines: [{ y: 0 }],
    vlines,
    markers: b.magMarkers.map((m) => ({ ...m, color: c3 })),
    xDomain: [b.w[0], b.w[b.w.length - 1]],
  });
  plots.phase.set({
    series: [{ x: b.w, y: b.phase, color: c1 }],
    hlines: view.kind === 'loop' ? [{ y: -180 }] : [],
    vlines,
    markers: b.phaseMarkers.map((m) => ({ ...m, color: c3 })),
    xDomain: [b.w[0], b.w[b.w.length - 1]],
  });

  const cap = plotCaptions(view);
  $('step-caption').textContent = cap.step;
  $('bode-caption').textContent = cap.bode + (view.sampled ? ` Dotted line: the Nyquist frequency ${fmt(Math.PI / view.sampleTime, 4)} rad/s.` : '');
  $('nyquist-caption').textContent = cap.nyquist;
}

// ------------------------------------------------------------------ metrics

function drawMetrics(view) {
  const root = $('metrics');
  root.replaceChildren();
  for (const g of metricGroups(view)) {
    root.append(el('h3', { text: g.title }));
    root.append(
      el(
        'dl',
        { class: 'metric-list' },
        g.rows.map((r) => [
          el('dt', { text: r.label }),
          el('dd', { class: r.status, 'data-metric': r.id, 'data-value': Number.isFinite(r.raw) ? String(r.raw) : '' }, r.value, r.detail ? el('span', { class: 'detail', text: r.detail }) : null),
        ]),
      ),
    );
  }
  const tf = view.kind === 'loop' ? view.open : view.system;
  if (tf?.text) {
    root.append(el('h3', { text: view.kind === 'loop' ? 'Loop transfer function' : 'Transfer function' }));
    root.append(el('div', { class: 'readonly loop-tf', 'data-metric': 'transferFunction', text: tf.text }));
  }
}

function drawProblems(errors) {
  const box = $('problems');
  if (!errors || !errors.length) {
    box.hidden = true;
    box.replaceChildren();
    return;
  }
  box.hidden = false;
  box.replaceChildren(
    el('strong', { text: 'The plots show the last valid version. Fix these to update them:' }),
    el('ul', {}, errors.map((e) => el('li', { text: e.path ? `${e.path}: ${e.message}` : e.message }))),
  );
}

// ------------------------------------------------------------------- render

let pending = null;

function schedule(full) {
  if (pending) {
    pending.full ||= full;
    return;
  }
  pending = { full };
  requestAnimationFrame(() => {
    const { full: f } = pending;
    pending = null;
    render(f);
  });
}

function render(full) {
  const t0 = performance.now();
  const view = computeView(state.project, { requirements: full });
  if (!view.ok) {
    drawProblems(view.errors);
    return;
  }
  drawProblems(null);
  if (!full && state.view) view.requirements = state.view.requirements;
  state.view = view;
  drawPlots(view);
  drawMetrics(view);
  document.body.dataset.ready = 'true';
  document.body.dataset.renderMs = String(Math.round(performance.now() - t0));
}

// ----------------------------------------------------------------- projects

function setProject(obj, name) {
  state.project = obj;
  state.name = name;
  state.ranges.clear();
  $('save-name').value = name;
  buildEditor();
  render(true);
  syncSelect();
  if (name) history.replaceState(null, '', `#${encodeURIComponent(name)}`);
}

function syncSelect() {
  const sel = $('project-select');
  const has = [...sel.options].some((o) => o.value === state.name);
  let unsaved = sel.querySelector('option[data-unsaved]');
  if (!has) {
    if (!unsaved) {
      unsaved = el('option', { value: '', 'data-unsaved': 'true', text: 'Unsaved project' });
      sel.prepend(unsaved);
    }
    sel.value = '';
  } else {
    unsaved?.remove();
    sel.value = state.name;
  }
}

async function refreshList() {
  const sel = $('project-select');
  try {
    const list = await api.list();
    state.serverUp = true;
    sel.replaceChildren(...list.map((p) => el('option', { value: p.name, text: p.valid ? `${p.title} (${p.name})` : `${p.name} (has problems)` })));
    return list;
  } catch (err) {
    state.serverUp = false;
    sel.replaceChildren();
    setStatus(`Project folder not available: ${err.message}`, true);
    return [];
  }
}

async function openNamed(name) {
  try {
    const obj = await api.load(name);
    loadProject(obj);
    setProject(obj, name);
    setStatus(`Opened ${name}.json`);
  } catch (err) {
    const errors = err instanceof ApiError ? err.errors : err instanceof ProjectError ? err.errors : [];
    drawProblems(errors.length ? errors : [{ path: '', message: err.message }]);
    setStatus(`Could not open ${name}: ${err.message}`, true);
    syncSelect();
  }
}

async function openFile(file) {
  const text = await file.text();
  let obj;
  try {
    obj = parseProjectText(text, file.name);
    loadProject(obj, file.name);
  } catch (err) {
    drawProblems(err instanceof ProjectError ? err.errors : [{ path: '', message: err.message }]);
    setStatus(`${file.name} is not a valid project`, true);
    return;
  }
  setProject(obj, slugify(file.name.replace(/\.json$/i, '')));
  setStatus(`Opened ${file.name} (not saved to the project folder yet)`);
  syncSelect();
}

async function save() {
  const name = $('save-name').value.trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name)) {
    setStatus('Use letters, digits, ".", "_" and "-" for the file name', true);
    $('save-name').focus();
    return;
  }
  try {
    const r = await api.save(name, state.project);
    state.name = name;
    await refreshList();
    syncSelect();
    history.replaceState(null, '', `#${encodeURIComponent(name)}`);
    setStatus(`${r.created ? 'Created' : 'Saved'} ${r.file}${r.warnings?.length ? ` (${r.warnings.length} warning${r.warnings.length > 1 ? 's' : ''})` : ''}`);
  } catch (err) {
    if (err.errors?.length) drawProblems(err.errors);
    setStatus(`Not saved: ${err.message}`, true);
  }
}

function download() {
  const text = serializeProject(state.project);
  const blob = new Blob([text], { type: 'application/json' });
  const a = el('a', { href: URL.createObjectURL(blob), download: `${state.name || slugify(state.project.name)}.json` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function showReport() {
  try {
    const p = loadProject(state.project);
    $('report-text').textContent = textReport(p, runProject(p));
    $('report-dialog').showModal();
  } catch (err) {
    setStatus(`No report: ${err.message}`, true);
  }
}

// --------------------------------------------------------------------- start

async function start() {
  makePlots();
  $('project-select').addEventListener('change', (e) => {
    if (e.target.value) openNamed(e.target.value);
  });
  $('new-btn').addEventListener('click', () => {
    setProject(newProject(), 'new-loop');
    setStatus('New project (not saved yet)');
  });
  $('file-input').addEventListener('change', (e) => {
    const f = e.target.files?.[0];
    if (f) openFile(f);
    e.target.value = '';
  });
  $('save-btn').addEventListener('click', save);
  $('export-btn').addEventListener('click', download);
  $('report-btn').addEventListener('click', showReport);
  $('report-close').addEventListener('click', () => $('report-dialog').close());
  $('limited-toggle').addEventListener('change', () => state.view && drawPlots(state.view));

  const list = await refreshList();
  const wanted = decodeURIComponent(location.hash.slice(1));
  const pick = list.find((p) => p.name === wanted && p.valid) ?? list.find((p) => p.name === 'dc-motor' && p.valid) ?? list.find((p) => p.valid);
  if (pick) await openNamed(pick.name);
  else {
    setProject(newProject(), 'new-loop');
    if (state.serverUp) setStatus('No projects in the folder yet; started a new one');
  }
}

if (typeof document !== 'undefined') start();
