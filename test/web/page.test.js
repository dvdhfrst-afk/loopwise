// The page as files: every element the script needs exists, every control
// has a label, nothing loads from outside, and the server delivers every
// module the browser imports.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../../src/node/server.js';
import { ROOT } from '../helpers.js';

const WEB = path.join(ROOT, 'web');
const read = (...p) => fs.readFileSync(path.join(...p), 'utf8');
const html = read(WEB, 'index.html');
const appJs = read(WEB, 'app.js');

function webFiles(dir = WEB) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? webFiles(path.join(dir, e.name)) : [path.join(dir, e.name)]));
}

function attrs(tag) {
  const out = {};
  for (const m of tag.matchAll(/([a-z-]+)(?:="([^"]*)")?/g)) out[m[1]] = m[2] ?? '';
  return out;
}

test('every element id the script asks for is in the page', () => {
  const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  const wanted = [...appJs.matchAll(/\$\('([^']+)'\)/g)].map((m) => m[1]);
  assert.ok(wanted.length > 20, `found ${wanted.length} lookups`);
  for (const id of wanted) assert.ok(ids.has(id), `#${id} is used by app.js but missing from index.html`);
  const dup = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]).filter((id, i, a) => a.indexOf(id) !== i);
  assert.deepEqual(dup, []);
});

test('every control in the page has a label', () => {
  const labelled = new Set([...html.matchAll(/<label[^>]*\bfor="([^"]+)"/g)].map((m) => m[1]));
  const controls = [...html.matchAll(/<(input|select|textarea|button)\b[^>]*>/g)];
  assert.ok(controls.length >= 8);
  for (const m of controls) {
    const a = attrs(m[0]);
    const name = a.id ?? m[0];
    if (m[1] === 'button') {
      const after = html.slice(m.index + m[0].length, html.indexOf('</button>', m.index));
      assert.ok(after.trim() || a['aria-label'], `button ${name} has no text`);
      continue;
    }
    const before = html.slice(0, m.index);
    const insideLabel = before.lastIndexOf('<label') > before.lastIndexOf('</label>');
    assert.ok(labelled.has(a.id) || a['aria-label'] || a['aria-labelledby'] || insideLabel, `${name} has no label`);
  }
});

test('the generated editor labels its fields and sliders', () => {
  // Every input the script builds goes through textField, sliderField or
  // selectField, which pair it with a label or give it an aria-label.
  assert.equal((appJs.match(/el\(\s*'input'/g) ?? []).length, 3);
  assert.equal((appJs.match(/el\(\s*'select'/g) ?? []).length, 1);
  assert.equal((appJs.match(/el\('label', \{ for: id/g) ?? []).length, 3);
  assert.match(appJs, /'aria-label': `\$\{f\.label\}, logarithmic slider/);
  assert.match(appJs, /'aria-valuetext'/);
});

test('plots are images with a name and a text description', () => {
  const canvases = [...html.matchAll(/<canvas\b[^>]*>/g)].map((m) => attrs(m[0]));
  assert.equal(canvases.length, 4);
  for (const c of canvases) {
    assert.equal(c.role, 'img', c.id);
    assert.ok(c['aria-label'] || c['aria-labelledby'], `${c.id} has no name`);
    assert.ok(c['aria-describedby'], `${c.id} has no description`);
  }
});

test('nothing loads from outside and nothing runs inline', () => {
  for (const file of webFiles()) {
    const text = fs.readFileSync(file, 'utf8');
    const urls = [...text.matchAll(/https?:\/\/[^\s"'`)]+/g)].map((m) => m[0]).filter((u) => u !== 'http://www.w3.org/2000/svg');
    assert.deepEqual(urls, [], path.relative(ROOT, file));
    assert.doesNotMatch(text, /@import|fonts\.googleapis|cdn\./, path.relative(ROOT, file));
  }
  assert.doesNotMatch(html, /\sstyle="/);
  assert.doesNotMatch(html, /\son[a-z]+="/);
  for (const m of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)) {
    assert.match(m[0], /\bsrc="/);
    assert.equal(m[1].trim(), '');
  }
});

test('colours are OKLCH tokens with light and dark themes and no pure black or white', () => {
  const css = read(WEB, 'style.css');
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/);
  assert.doesNotMatch(css, /:\s*(black|white)\s*;/);
  assert.doesNotMatch(css, /rgba?\(|hsla?\(/);
  assert.ok((css.match(/oklch\(/g) ?? []).length > 30);
  assert.match(css, /@media \(prefers-color-scheme: dark\)/);
  assert.match(css, /:focus-visible/);
  assert.match(css, /font-variant-numeric: tabular-nums/);
  assert.doesNotMatch(css, /@keyframes|animation|transition/);
});

test('the layout has no fixed width wider than a small window', () => {
  const css = read(WEB, 'style.css');
  for (const m of css.matchAll(/(?:^|[\s;{])(?:min-)?width:\s*(\d+)px/g)) assert.ok(Number(m[1]) <= 320, `width ${m[1]}px`);
  assert.match(css, /@media \(max-width: 1000px\)/);
  assert.match(css, /minmax\(0, 1fr\)/);
});

// ---------------------------------------------------------------- served

let srv;
let base;
let dir;

test.before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'loopwise-page-'));
  srv = await startServer({ port: 0, dir });
  base = `http://127.0.0.1:${srv.port}`;
});

test.after(async () => {
  await srv.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the page is served with a strict content security policy', async () => {
  const res = await fetch(`${base}/`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /^text\/html/);
  const csp = res.headers.get('content-security-policy');
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /style-src 'self'(;|$)/);
  assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval/);
  assert.equal(await res.text(), html);
  const css = await fetch(`${base}/style.css`);
  assert.match(css.headers.get('content-type'), /^text\/css/);
  const icon = await fetch(`${base}/favicon.svg`);
  assert.equal(icon.headers.get('content-type'), 'image/svg+xml');
});

test('every module the browser imports is served, and none needs Node', async () => {
  const seen = new Set();
  const queue = [`${base}/app.js`];
  while (queue.length) {
    const url = queue.shift();
    if (seen.has(url)) continue;
    seen.add(url);
    const res = await fetch(url);
    assert.equal(res.status, 200, url);
    assert.match(res.headers.get('content-type'), /^text\/javascript/, url);
    const text = await res.text();
    for (const m of text.matchAll(/^\s*(?:import|export)\s[^'"]*?from\s+'([^']+)'/gm)) {
      assert.doesNotMatch(m[1], /^node:/, `${url} imports ${m[1]}`);
      assert.match(m[1], /^\.\.?\//, `${url} imports bare ${m[1]}`);
      queue.push(new URL(m[1], url).href);
    }
  }
  assert.ok(seen.size >= 20, `${seen.size} modules`);
  assert.ok([...seen].some((u) => u.endsWith('/src/tf.js')));
});

test('Node-only modules and files outside web/ and src/ are not served', async () => {
  for (const p of ['/src/node/server.js', '/src/node/cli.js', '/package.json', '/src/../package.json', '/%2e%2e/package.json', '/lib/../../package.json', '/.gitignore', '/src/tf.ts', '/nope.js']) {
    const res = await fetch(base + p);
    assert.equal(res.status, 404, p);
    await res.text();
  }
  const post = await fetch(`${base}/app.js`, { method: 'POST', body: 'x' });
  assert.equal(post.status, 405);
});
