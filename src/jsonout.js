// JSON encoding for results.
//
// JSON has no Infinity or NaN. Results use them (an infinite gain margin,
// a metric that is undefined for an unstable system), so they are written
// as the strings "Infinity" and "-Infinity", and NaN as null. Typed arrays
// become plain arrays and Complex values become {re, im}.

export function encodeValue(v) {
  if (typeof v === 'number') {
    if (Number.isNaN(v)) return null;
    if (v === Infinity) return 'Infinity';
    if (v === -Infinity) return '-Infinity';
    return v;
  }
  if (ArrayBuffer.isView(v)) return Array.from(v, encodeValue);
  if (Array.isArray(v)) return v.map(encodeValue);
  if (v && typeof v === 'object') {
    if (typeof v.re === 'number' && typeof v.im === 'number' && Object.keys(v).length === 2) {
      return { re: encodeValue(v.re), im: encodeValue(v.im) };
    }
    const out = {};
    for (const [k, x] of Object.entries(v)) {
      if (x === undefined || typeof x === 'function') continue;
      out[k] = encodeValue(x);
    }
    return out;
  }
  return v;
}

/** JSON text for a result object. */
export function stringifyResult(v, indent = 2) {
  return JSON.stringify(encodeValue(v), null, indent);
}

/** Reverse of encodeValue for numbers: "Infinity" strings back to numbers. */
export function decodeNumber(v) {
  if (v === 'Infinity') return Infinity;
  if (v === '-Infinity') return -Infinity;
  if (v === null) return NaN;
  return v;
}

/** Decode a whole parsed result tree. */
export function decodeValue(v) {
  if (v === 'Infinity' || v === '-Infinity') return decodeNumber(v);
  if (Array.isArray(v)) return v.map(decodeValue);
  if (v && typeof v === 'object') {
    const out = {};
    for (const [k, x] of Object.entries(v)) out[k] = decodeValue(x);
    return out;
  }
  return v;
}
