// Canvas line plots with linear or logarithmic axes, markers, reference
// lines and a hover readout. Geometry helpers are exported for the tests;
// drawing needs a browser canvas.

import { linearTicks, logTicks, formatTick, formatLogTick, makeScale, extent } from './ticks.js';

export const MARGIN = { left: 58, right: 14, top: 12, bottom: 38 };

/** The rectangle inside the axes for a canvas of the given CSS size. */
export function plotArea(width, height, margin = MARGIN) {
  return {
    x: margin.left,
    y: margin.top,
    w: Math.max(10, width - margin.left - margin.right),
    h: Math.max(10, height - margin.top - margin.bottom),
  };
}

/**
 * Pixel polylines for a series. Non-finite points break the line; points
 * far outside the plot are clamped so the canvas never sees huge numbers.
 */
export function segments(xs, ys, sx, sy, area) {
  const out = [];
  let cur = [];
  const pad = 4 * Math.max(area.w, area.h);
  const clampX = (v) => Math.min(area.x + area.w + pad, Math.max(area.x - pad, v));
  const clampY = (v) => Math.min(area.y + area.h + pad, Math.max(area.y - pad, v));
  for (let i = 0; i < xs.length; i++) {
    const x = xs[i];
    const y = ys[i];
    if (!Number.isFinite(x) || !Number.isFinite(y) || (sx.kind === 'log' && !(x > 0))) {
      if (cur.length > 1) out.push(cur);
      cur = [];
      continue;
    }
    const px = sx(x);
    const py = sy(y);
    if (!Number.isFinite(px) || !Number.isFinite(py)) {
      if (cur.length > 1) out.push(cur);
      cur = [];
      continue;
    }
    cur.push([clampX(px), clampY(py)]);
  }
  if (cur.length > 1) out.push(cur);
  return out;
}

/** Staircase points, so sampled responses plot as values held between samples. */
export function stairs(t, y) {
  const xs = [];
  const ys = [];
  for (let i = 0; i < t.length; i++) {
    if (i > 0) {
      xs.push(t[i]);
      ys.push(y[i - 1]);
    }
    xs.push(t[i]);
    ys.push(y[i]);
  }
  return { x: xs, y: ys };
}

/** Index of the value in a sorted array closest to x. */
export function nearestIndex(xs, x) {
  let lo = 0;
  let hi = xs.length - 1;
  if (hi < 0) return -1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] < x) lo = mid;
    else hi = mid;
  }
  return Math.abs(xs[lo] - x) <= Math.abs(xs[hi] - x) ? lo : hi;
}

/** Index of the pixel point closest to (px, py). */
export function nearestPoint(points, px, py) {
  let best = -1;
  let d = Infinity;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (!p) continue;
    const dd = (p[0] - px) ** 2 + (p[1] - py) ** 2;
    if (dd < d) {
      d = dd;
      best = i;
    }
  }
  return best;
}

/**
 * Axis domains from the data unless given. With aspect 'equal' both axes
 * get the same units per pixel (Nyquist).
 */
export function domains(data, opts, area) {
  const xs = data.series.map((s) => s.x);
  const ys = data.series.map((s) => s.y);
  let xd = data.xDomain;
  let yd = data.yDomain;
  if (!xd) {
    if (opts.x.kind === 'log') {
      const pos = xs.map((a) => Array.from(a).filter((v) => v > 0));
      const [lo, hi] = extent(pos, { pad: 0 });
      xd = [lo > 0 ? lo : 0.01, hi > lo ? hi : (lo > 0 ? lo : 0.01) * 100];
    } else xd = extent(xs, { pad: 0, include: data.xInclude ?? [] });
  }
  if (!yd) yd = extent(ys, { pad: 0.06, include: data.yInclude ?? [] });
  if (opts.aspect === 'equal') {
    const ux = (xd[1] - xd[0]) / area.w;
    const uy = (yd[1] - yd[0]) / area.h;
    const u = Math.max(ux, uy);
    const cx = (xd[0] + xd[1]) / 2;
    const cy = (yd[0] + yd[1]) / 2;
    xd = [cx - (u * area.w) / 2, cx + (u * area.w) / 2];
    yd = [cy - (u * area.h) / 2, cy + (u * area.h) / 2];
  }
  return { xd, yd };
}

function cssVar(el, name, fallback) {
  const v = getComputedStyle(el).getPropertyValue(name).trim();
  return v || fallback;
}

export class Plot {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{x: {kind: 'linear'|'log', label: string, format?: (v:number)=>string},
   *          y: {kind?: 'linear', label: string, format?: (v:number)=>string},
   *          aspect?: 'equal', readout?: HTMLElement, describePoint?: Function}} opts
   */
  constructor(canvas, opts) {
    this.canvas = canvas;
    this.opts = opts;
    this.data = { series: [], markers: [], hlines: [], vlines: [] };
    this.hover = null;
    this.ctx = canvas.getContext('2d');
    this.observer = new ResizeObserver(() => this.draw());
    this.observer.observe(canvas);
    canvas.addEventListener('pointermove', (e) => this.onMove(e));
    canvas.addEventListener('pointerleave', () => {
      this.hover = null;
      this.draw();
      if (this.opts.readout) this.opts.readout.textContent = this.opts.readoutHint ?? '';
    });
  }

  set(data) {
    this.data = { markers: [], hlines: [], vlines: [], ...data };
    this.draw();
  }

  size() {
    const r = this.canvas.getBoundingClientRect();
    return { width: Math.max(50, r.width), height: Math.max(50, r.height) };
  }

  draw() {
    const { width, height } = this.size();
    const dpr = window.devicePixelRatio || 1;
    const c = this.canvas;
    if (c.width !== Math.round(width * dpr) || c.height !== Math.round(height * dpr)) {
      c.width = Math.round(width * dpr);
      c.height = Math.round(height * dpr);
    }
    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const colors = {
      bg: cssVar(c, '--plot-bg', 'oklch(0.99 0.004 250)'),
      grid: cssVar(c, '--plot-grid', 'oklch(0.9 0.01 250)'),
      axis: cssVar(c, '--plot-axis', 'oklch(0.55 0.01 250)'),
      text: cssVar(c, '--plot-text', 'oklch(0.35 0.01 250)'),
      font: cssVar(c, '--plot-font', '12px system-ui, sans-serif'),
      mono: cssVar(c, '--plot-mono', '12px ui-monospace, monospace'),
    };
    ctx.fillStyle = colors.bg;
    ctx.fillRect(0, 0, width, height);
    const area = plotArea(width, height);
    const data = this.data;
    if (!data.series.length) {
      ctx.fillStyle = colors.text;
      ctx.font = colors.font;
      ctx.fillText(data.empty ?? 'nothing to show', area.x + 8, area.y + 20);
      return;
    }
    const { xd, yd } = domains(data, this.opts, area);
    const xk = this.opts.x.kind === 'log' ? 'log' : 'linear';
    const xt = xk === 'log' ? logTicks(xd[0], xd[1]) : linearTicks(xd[0], xd[1], Math.max(3, Math.round(area.w / 90)));
    const yt = linearTicks(yd[0], yd[1], Math.max(3, Math.round(area.h / 45)));
    const xDomain = this.opts.aspect === 'equal' || data.xDomain ? xd : [xt.min, xt.max];
    const yDomain = this.opts.aspect === 'equal' || data.yDomain ? yd : [yt.min, yt.max];
    const sx = makeScale(xk, xDomain, [area.x, area.x + area.w]);
    const sy = makeScale('linear', yDomain, [area.y + area.h, area.y]);
    this.scales = { sx, sy, area };

    // Grid and ticks.
    ctx.lineWidth = 1;
    ctx.font = colors.mono;
    ctx.fillStyle = colors.text;
    ctx.strokeStyle = colors.grid;
    ctx.beginPath();
    const inX = (v) => v >= Math.min(...xDomain) - 1e-12 && v <= Math.max(...xDomain) * (1 + 1e-12) + 1e-12;
    const inY = (v) => v >= yDomain[0] - 1e-12 && v <= yDomain[1] + 1e-12;
    if (xk === 'log') {
      for (const v of xt.minor) if (inX(v)) line(ctx, sx(v), area.y, sx(v), area.y + area.h);
    }
    const xMajor = xk === 'log' ? xt.major : xt.ticks;
    for (const v of xMajor) if (inX(v)) line(ctx, sx(v), area.y, sx(v), area.y + area.h);
    for (const v of yt.ticks) if (inY(v)) line(ctx, area.x, sy(v), area.x + area.w, sy(v));
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (const v of xMajor) if (inX(v)) ctx.fillText(xk === 'log' ? formatLogTick(v) : formatTick(v, xt.step), sx(v), area.y + area.h + 5);
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (const v of yt.ticks) if (inY(v)) ctx.fillText(formatTick(v, yt.step), area.x - 6, sy(v));
    ctx.strokeStyle = colors.axis;
    ctx.strokeRect(area.x + 0.5, area.y + 0.5, area.w, area.h);
    ctx.font = colors.font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(this.opts.x.label, area.x + area.w / 2, height - 2);
    ctx.save();
    ctx.translate(12, area.y + area.h / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textBaseline = 'middle';
    ctx.fillText(this.opts.y.label, 0, 0);
    ctx.restore();

    ctx.save();
    ctx.beginPath();
    ctx.rect(area.x, area.y, area.w, area.h);
    ctx.clip();
    for (const b of data.bands ?? []) {
      ctx.fillStyle = b.color;
      const y0 = sy(b.y1);
      ctx.fillRect(area.x, y0, area.w, sy(b.y0) - y0);
    }
    for (const h of data.hlines) {
      ctx.strokeStyle = h.color ?? colors.axis;
      ctx.setLineDash(h.dash ?? [4, 4]);
      ctx.beginPath();
      line(ctx, area.x, sy(h.y), area.x + area.w, sy(h.y));
      ctx.stroke();
    }
    for (const v of data.vlines) {
      if (xk === 'log' && !(v.x > 0)) continue;
      ctx.strokeStyle = v.color ?? colors.axis;
      ctx.setLineDash(v.dash ?? [4, 4]);
      ctx.beginPath();
      line(ctx, sx(v.x), area.y, sx(v.x), area.y + area.h);
      ctx.stroke();
    }
    if (data.circle) {
      const { cx, cy, r, color } = data.circle;
      ctx.strokeStyle = color ?? colors.grid;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.ellipse(sx(cx), sy(cy), Math.abs(sx(cx + r) - sx(cx)), Math.abs(sy(cy + r) - sy(cy)), 0, 0, 2 * Math.PI);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    this.pixelSeries = [];
    for (const s of data.series) {
      const segs = segments(s.x, s.y, sx, sy, area);
      this.pixelSeries.push(segs);
      ctx.strokeStyle = s.color;
      ctx.lineWidth = s.width ?? 2;
      ctx.setLineDash(s.dash ?? []);
      ctx.beginPath();
      for (const seg of segs) {
        ctx.moveTo(seg[0][0], seg[0][1]);
        for (let i = 1; i < seg.length; i++) ctx.lineTo(seg[i][0], seg[i][1]);
      }
      ctx.stroke();
    }
    ctx.setLineDash([]);
    for (const m of data.markers) {
      if (!Number.isFinite(m.x) || !Number.isFinite(m.y) || (xk === 'log' && !(m.x > 0))) continue;
      const px = sx(m.x);
      const py = sy(m.y);
      ctx.fillStyle = m.color ?? colors.text;
      ctx.strokeStyle = colors.bg;
      ctx.lineWidth = 2;
      ctx.beginPath();
      if (m.shape === 'cross') {
        ctx.strokeStyle = m.color ?? colors.text;
        line(ctx, px - 5, py - 5, px + 5, py + 5);
        line(ctx, px - 5, py + 5, px + 5, py - 5);
        ctx.stroke();
      } else {
        ctx.arc(px, py, m.r ?? 4, 0, 2 * Math.PI);
        ctx.fill();
        ctx.stroke();
      }
      if (m.label) {
        ctx.font = colors.font;
        ctx.fillStyle = colors.text;
        ctx.textBaseline = m.below ? 'top' : 'bottom';
        const fits = px + 7 + ctx.measureText(m.label).width <= area.x + area.w - 2;
        ctx.textAlign = fits ? 'left' : 'right';
        ctx.fillText(m.label, px + (fits ? 7 : -7), m.below ? py + 5 : py - 4);
      }
    }
    if (this.hover) this.drawHover(ctx, colors, area);
    ctx.restore();
    if (data.legend !== false) this.drawLegend(ctx, colors, area);
  }

  drawLegend(ctx, colors, area) {
    const items = this.data.series.filter((s) => s.label);
    if (items.length < 2) return;
    ctx.font = colors.font;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    let y = area.y + 12;
    const x = area.x + area.w - 8 - Math.max(...items.map((s) => ctx.measureText(s.label).width)) - 26;
    for (const s of items) {
      ctx.strokeStyle = s.color;
      ctx.lineWidth = s.width ?? 2;
      ctx.setLineDash(s.dash ?? []);
      ctx.beginPath();
      line(ctx, x, y, x + 20, y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = colors.text;
      ctx.fillText(s.label, x + 26, y);
      y += 16;
    }
  }

  drawHover(ctx, colors, area) {
    const { px, py } = this.hover;
    ctx.strokeStyle = colors.axis;
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 3]);
    ctx.beginPath();
    line(ctx, px, area.y, px, area.y + area.h);
    if (this.opts.aspect === 'equal') line(ctx, area.x, py, area.x + area.w, py);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = colors.text;
    ctx.beginPath();
    ctx.arc(px, py, 3, 0, 2 * Math.PI);
    ctx.fill();
  }

  onMove(e) {
    if (!this.scales || !this.data.series.length) return;
    const r = this.canvas.getBoundingClientRect();
    const mx = e.clientX - r.left;
    const my = e.clientY - r.top;
    const { sx, sy, area } = this.scales;
    if (mx < area.x || mx > area.x + area.w || my < area.y || my > area.y + area.h) return;
    const s = this.data.series[0];
    let i;
    if (this.opts.aspect === 'equal') {
      const pts = Array.from(s.x, (x, k) => (Number.isFinite(x) && Number.isFinite(s.y[k]) ? [sx(x), sy(s.y[k])] : null));
      i = nearestPoint(pts, mx, my);
    } else i = nearestIndex(s.x, sx.invert(mx));
    if (i < 0) return;
    this.hover = { i, px: sx(s.x[i]), py: sy(s.y[i]) };
    this.draw();
    if (this.opts.readout) {
      const fx = this.opts.x.format ?? String;
      const fy = this.opts.y.format ?? String;
      const text = this.opts.describePoint ? this.opts.describePoint(i, this.data) : `${this.opts.x.label} ${fx(s.x[i])}, ${this.opts.y.label} ${fy(s.y[i])}`;
      this.opts.readout.textContent = text;
    }
  }
}

function line(ctx, x0, y0, x1, y1) {
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
}
