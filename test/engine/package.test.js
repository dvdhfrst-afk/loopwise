// The package itself: no dependencies, one version number, plain text
// files and documentation links that lead somewhere.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { VERSION } from '../../src/version.js';
import { ROOT } from '../helpers.js';

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const SKIP = new Set(['.git', 'node_modules']);
const TEXT = new Set(['.js', '.json', '.md', '.html', '.css', '.svg', '.txt', '']);

function files(dir = ROOT) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (SKIP.has(e.name)) return [];
    const p = path.join(dir, e.name);
    return e.isDirectory() ? files(p) : [p];
  });
}

test('no runtime or development dependencies', () => {
  assert.equal(pkg.dependencies, undefined);
  assert.equal(pkg.devDependencies, undefined);
  assert.equal(pkg.peerDependencies, undefined);
  assert.equal(pkg.optionalDependencies, undefined);
  for (const lock of ['package-lock.json', 'yarn.lock', 'pnpm-lock.yaml']) assert.equal(fs.existsSync(path.join(ROOT, lock)), false, lock);
});

test('one version number', () => {
  assert.equal(pkg.version, VERSION);
  assert.match(VERSION, /^\d+\.\d+\.\d+$/);
  assert.match(fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8'), new RegExp(`^## ${VERSION.replace(/\./g, '\\.')} `, 'm'));
});

test('package metadata', () => {
  assert.equal(pkg.type, 'module');
  assert.equal(pkg.license, 'MIT');
  assert.equal(pkg.engines.node, '>=22');
  assert.equal(pkg.bin.loopwise, 'bin/loopwise.js');
  assert.match(pkg.scripts.test, /^node --test /);
  const license = fs.readFileSync(path.join(ROOT, 'LICENSE'), 'utf8');
  assert.match(license, /^MIT License/);
  assert.match(license, /Copyright \(c\) 2026 The loopwise authors/);
});

test('text files are ASCII with LF line endings', () => {
  const bad = [];
  for (const f of files()) {
    if (!TEXT.has(path.extname(f))) continue;
    const buf = fs.readFileSync(f);
    const rel = path.relative(ROOT, f);
    if (buf.includes(13)) bad.push(`${rel}: CR line ending`);
    const i = buf.findIndex((b) => b > 126 || (b < 32 && b !== 10 && b !== 9));
    if (i >= 0) bad.push(`${rel}: byte ${buf[i]} at offset ${i}`);
  }
  assert.deepEqual(bad, []);
});

test('relative links in the documentation point at files that exist', () => {
  const broken = [];
  for (const f of files().filter((p) => p.endsWith('.md'))) {
    const text = fs.readFileSync(f, 'utf8');
    for (const m of text.matchAll(/\]\(([^)\s]+)\)/g)) {
      const target = m[1].split('#')[0];
      if (!target || /^[a-z]+:/.test(target)) continue;
      if (!fs.existsSync(path.resolve(path.dirname(f), target))) broken.push(`${path.relative(ROOT, f)} -> ${m[1]}`);
    }
  }
  assert.deepEqual(broken, []);
});
