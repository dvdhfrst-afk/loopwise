// Polynomial expressions such as "s^2 + 2*0.5*4 s + 16", "(s + 1)^2 (s + 10)"
// or "10 (z - 0.9)". Used for numerator and denominator strings in project
// files and on the command line.
//
// Grammar (whitespace is ignored, multiplication may be implicit):
//   expr    = term { ("+" | "-") term }
//   term    = power { ["*"] power | "/" power }       division by constants only
//   power   = unary [ "^" integer ]
//   unary   = ("+" | "-") unary | primary
//   primary = number | "pi" | variable | "(" expr ")"
//
// The result is a coefficient array, highest power first.

import * as P from './poly.js';

const MAX_POWER = 64;

export class ExpressionError extends Error {
  constructor(message, pos, text) {
    super(pos === undefined ? message : `${message} (at character ${pos + 1} of "${text}")`);
    this.name = 'ExpressionError';
    this.pos = pos;
  }
}

function tokenize(text) {
  const out = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    const num = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(text.slice(i));
    if (num) {
      out.push({ kind: 'num', value: Number(num[0]), pos: i });
      i += num[0].length;
      continue;
    }
    const id = /^[A-Za-z_][A-Za-z0-9_]*/.exec(text.slice(i));
    if (id) {
      out.push({ kind: 'id', value: id[0], pos: i });
      i += id[0].length;
      continue;
    }
    if ('+-*/^()'.includes(ch)) {
      out.push({ kind: ch, pos: i });
      i++;
      continue;
    }
    throw new ExpressionError(`unexpected character "${ch}"`, i, text);
  }
  out.push({ kind: 'end', pos: text.length });
  return out;
}

/**
 * Parse a polynomial expression.
 * @param {string} text
 * @param {{variable?: string}} [opts] the variable name, 's' (default) or 'z'
 * @returns {number[]}
 */
export function parsePolynomial(text, opts = {}) {
  const variable = opts.variable ?? 's';
  if (typeof text !== 'string') throw new ExpressionError('expression must be a string');
  const tokens = tokenize(text);
  let k = 0;
  const peek = () => tokens[k];
  const take = () => tokens[k++];
  const expect = (kind) => {
    const t = take();
    if (t.kind !== kind) throw new ExpressionError(`expected "${kind}"`, t.pos, text);
    return t;
  };

  const startsPrimary = (t) => t.kind === 'num' || t.kind === 'id' || t.kind === '(';

  function expr() {
    let left = term();
    for (;;) {
      const t = peek();
      if (t.kind === '+') {
        take();
        left = P.add(left, term());
      } else if (t.kind === '-') {
        take();
        left = P.sub(left, term());
      } else return left;
    }
  }

  function term() {
    let left = power();
    for (;;) {
      const t = peek();
      if (t.kind === '*') {
        take();
        left = P.mul(left, power());
      } else if (t.kind === '/') {
        take();
        const at = peek().pos;
        const right = power();
        if (P.trim(right).length > 1) throw new ExpressionError(`division by an expression in ${variable}; write it as a denominator instead`, at, text);
        if (right[right.length - 1] === 0) throw new ExpressionError('division by zero', at, text);
        left = P.scale(left, 1 / P.trim(right)[0]);
      } else if (startsPrimary(t)) {
        left = P.mul(left, power());
      } else return left;
    }
  }

  function power() {
    const base = unary();
    if (peek().kind !== '^') return base;
    take();
    const t = take();
    if (t.kind !== 'num' || !Number.isInteger(t.value) || t.value < 0) {
      throw new ExpressionError('exponent must be a non-negative whole number', t.pos, text);
    }
    if (t.value > MAX_POWER) throw new ExpressionError(`exponent larger than ${MAX_POWER}`, t.pos, text);
    return P.pow(base, t.value);
  }

  function unary() {
    const t = peek();
    if (t.kind === '-') {
      take();
      return P.scale(unary(), -1);
    }
    if (t.kind === '+') {
      take();
      return unary();
    }
    return primary();
  }

  function primary() {
    const t = take();
    if (t.kind === 'num') return [t.value];
    if (t.kind === 'id') {
      if (t.value === variable) return [1, 0];
      if (t.value === 'pi') return [Math.PI];
      if (t.value === 's' || t.value === 'z') {
        throw new ExpressionError(`"${t.value}" is not the variable here (this system uses ${variable})`, t.pos, text);
      }
      throw new ExpressionError(`unknown name "${t.value}"`, t.pos, text);
    }
    if (t.kind === '(') {
      const v = expr();
      expect(')');
      return v;
    }
    throw new ExpressionError(t.kind === 'end' ? 'expression ends too early' : `unexpected "${t.kind}"`, t.pos, text);
  }

  if (peek().kind === 'end') throw new ExpressionError('empty expression');
  const out = expr();
  const t = peek();
  if (t.kind !== 'end') throw new ExpressionError(`unexpected "${t.kind === 'num' || t.kind === 'id' ? t.value : t.kind}"`, t.pos, text);
  for (const c of out) if (!Number.isFinite(c)) throw new ExpressionError('expression overflows');
  return P.trim(out);
}

/**
 * Parse a coefficient list ("1 2 1", "1, 2, 1", "[1, 2, 1]") or, failing
 * that, an expression. Used by the command line.
 */
export function parseCoefficients(text, opts = {}) {
  const t = text.trim().replace(/^\[/, '').replace(/\]$/, '');
  if (/^[-+0-9.eE,\s]+$/.test(t) && /\d/.test(t)) {
    const parts = t.split(/[\s,]+/).filter(Boolean);
    const nums = parts.map(Number);
    if (nums.every(Number.isFinite)) return nums;
  }
  return parsePolynomial(text, opts);
}
