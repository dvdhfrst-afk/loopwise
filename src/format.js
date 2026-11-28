// Number formatting shared by the text reports, the command line and the
// web UI. Everything here is pure and works in Node and in the browser.

const SI = [
  [1e12, 'T'],
  [1e9, 'G'],
  [1e6, 'M'],
  [1e3, 'k'],
  [1, ''],
  [1e-3, 'm'],
  [1e-6, 'u'],
  [1e-9, 'n'],
  [1e-12, 'p'],
];

/**
 * Format with a fixed number of significant digits, without trailing
 * zeros, switching to exponent notation for very large or small values.
 * Infinity prints as "inf" and NaN as "n/a".
 */
export function fmt(x, digits = 4) {
  if (x === null || x === undefined) return 'n/a';
  if (typeof x !== 'number') return String(x);
  if (Number.isNaN(x)) return 'n/a';
  if (x === Infinity) return 'inf';
  if (x === -Infinity) return '-inf';
  if (x === 0) return '0';
  const ax = Math.abs(x);
  if (ax >= 1e6 || ax < 1e-4) {
    const [m, e] = x.toExponential(digits - 1).split('e');
    return `${trimZeros(m)}e${Number(e)}`;
  }
  const s = x.toPrecision(digits);
  if (s.includes('e')) return String(Number(s));
  return trimZeros(s);
}

function trimZeros(s) {
  if (!s.includes('.')) return s;
  return s.replace(/0+$/, '').replace(/\.$/, '');
}

/** Engineering notation with an SI prefix: fmtEng(0.0123, 's') = "12.3 ms". */
export function fmtEng(x, unit = '', digits = 3) {
  if (typeof x !== 'number' || !Number.isFinite(x)) return fmt(x, digits) + (unit ? ` ${unit}` : '');
  if (x === 0) return `0${unit ? ' ' + unit : ''}`;
  const ax = Math.abs(x);
  for (const [scale, prefix] of SI) {
    if (ax >= scale * (1 - 0.5 * 10 ** -digits)) {
      return `${fmt(x / scale, digits)} ${prefix}${unit}`.trim();
    }
  }
  return `${fmt(x, digits)} ${unit}`.trim();
}

/** Fixed decimals, used for tables of angles and decibels. */
export function fmtFixed(x, decimals = 2) {
  if (typeof x !== 'number' || !Number.isFinite(x)) return fmt(x);
  const v = x.toFixed(decimals);
  return v === `-${(0).toFixed(decimals)}` ? (0).toFixed(decimals) : v;
}

/** A complex number as "a + bj" or "a - bj"; pairs as "a +/- bj". */
export function fmtComplex(re, im, digits = 4, pair = false) {
  if (im === 0) return fmt(re, digits);
  const sign = pair ? '+/-' : im < 0 ? '-' : '+';
  return `${fmt(re, digits)} ${sign} ${fmt(Math.abs(im), digits)}j`;
}

/** Percent with one decimal. */
export function fmtPercent(x) {
  if (typeof x !== 'number' || !Number.isFinite(x)) return fmt(x);
  return `${x.toFixed(x !== 0 && Math.abs(x) < 0.1 ? 3 : 2)}%`;
}

/**
 * Number for CSV and machine-readable text: 12 significant digits, which
 * round-trips everything loopwise computes to well inside its accuracy.
 */
export function fmtData(x) {
  if (typeof x !== 'number') return String(x);
  if (Number.isNaN(x)) return 'nan';
  if (x === Infinity) return 'inf';
  if (x === -Infinity) return '-inf';
  if (x === 0) return '0';
  return String(Number(x.toPrecision(12)));
}

/**
 * Plain text table with padded columns.
 * @param {string[]} headers
 * @param {string[][]} rows
 * @param {{align?: ('l'|'r')[]}} [opts]
 */
export function textTable(headers, rows, opts = {}) {
  const all = [headers, ...rows];
  const widths = headers.map((_, j) => Math.max(...all.map((r) => String(r[j] ?? '').length)));
  const align = opts.align ?? headers.map((_, j) => (j === 0 ? 'l' : 'r'));
  const line = (r) =>
    r
      .map((c, j) => {
        const s = String(c ?? '');
        return align[j] === 'r' ? s.padStart(widths[j]) : s.padEnd(widths[j]);
      })
      .join('  ')
      .trimEnd();
  const sep = widths.map((w) => '-'.repeat(w)).join('  ');
  return [line(headers), sep, ...rows.map(line)].join('\n');
}
