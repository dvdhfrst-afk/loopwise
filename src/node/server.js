// HTTP server for the web UI and the JSON API (Node only).
//
// Bound to 127.0.0.1. Serves web/ at /, the portable engine modules at
// /src/ (so the browser runs the same code as the command line) and the API
// under /api/. See docs/api.md.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadProject, ProjectError, validateProject } from '../project.js';
import { runProject } from '../analyze.js';
import { textReport, resultToCsv } from '../report.js';
import { encodeValue } from '../jsonout.js';
import { describe as describeSystem } from '../convert.js';
import { c2d } from '../discretize.js';
import { Pid } from '../pid.js';
import { VERSION } from '../version.js';
import { isSafeName, listProjects, readProjectFile, writeProjectFile } from './files.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(HERE, '..', '..');
const MAX_BODY = 2 * 1024 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

function send(res, status, body, type) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(body, 'utf8');
  res.writeHead(status, {
    'Content-Type': type,
    'Content-Length': buf.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'",
  });
  res.end(buf);
}

function sendJson(res, status, obj) {
  send(res, status, JSON.stringify(encodeValue(obj)), 'application/json; charset=utf-8');
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooBig = false;
    req.on('data', (c) => {
      if (tooBig) return; // keep draining so the client can read the reply
      size += c.length;
      if (size > MAX_BODY) {
        tooBig = true;
        chunks.length = 0;
        reject(new HttpError(413, `request body larger than ${MAX_BODY} bytes`));
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!tooBig) resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', reject);
  });
}

async function readJson(req) {
  const text = await readBody(req);
  if (!text.trim()) throw new HttpError(400, 'request body is empty; send JSON');
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new HttpError(400, `request body is not valid JSON: ${err.message}`);
  }
}

function projectFromBody(body) {
  const obj = body && typeof body === 'object' && 'project' in body ? body.project : body;
  try {
    return { obj, project: loadProject(obj) };
  } catch (err) {
    if (err instanceof ProjectError) throw new HttpError(400, 'invalid project', err.errors);
    throw err;
  }
}

function serveStatic(res, root, rel) {
  const clean = path.normalize(decodeURIComponent(rel)).replace(/^([/\\])+/, '');
  if (clean.split(/[/\\]/).some((p) => p.startsWith('.'))) throw new HttpError(404, 'not found');
  const file = path.resolve(root, clean);
  if (file !== root && !file.startsWith(root + path.sep)) throw new HttpError(404, 'not found');
  let stat;
  try {
    stat = fs.statSync(file);
  } catch {
    throw new HttpError(404, 'not found');
  }
  if (!stat.isFile()) throw new HttpError(404, 'not found');
  const type = MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
  send(res, 200, fs.readFileSync(file), type);
}

/**
 * Build the request handler.
 * @param {{dir: string, webRoot?: string, srcRoot?: string}} opts
 */
export function createHandler(opts) {
  const dir = path.resolve(opts.dir);
  const webRoot = path.resolve(opts.webRoot ?? path.join(REPO_ROOT, 'web'));
  const srcRoot = path.resolve(opts.srcRoot ?? path.join(REPO_ROOT, 'src'));

  async function route(req, res) {
    const url = new URL(req.url, 'http://127.0.0.1');
    const p = url.pathname;
    const method = req.method ?? 'GET';
    if (p.startsWith('/api/')) return api(req, res, method, p.slice(5), url);
    if (method !== 'GET' && method !== 'HEAD') throw new HttpError(405, 'method not allowed');
    if (p === '/' || p === '/index.html') return serveStatic(res, webRoot, 'index.html');
    if (p.startsWith('/src/')) {
      const rel = p.slice(5);
      if (rel.startsWith('node/') || !rel.endsWith('.js')) throw new HttpError(404, 'not found');
      return serveStatic(res, srcRoot, rel);
    }
    return serveStatic(res, webRoot, p);
  }

  async function api(req, res, method, rest, url) {
    const parts = rest.split('/').filter(Boolean);
    const need = (m) => {
      if (method !== m) throw new HttpError(405, `use ${m} for /api/${rest}`);
    };
    switch (parts[0]) {
      case 'health':
        need('GET');
        return sendJson(res, 200, { ok: true, version: VERSION });
      case 'projects': {
        if (parts.length === 1) {
          need('GET');
          return sendJson(res, 200, { projects: listProjects(dir) });
        }
        const name = decodeURIComponent(parts[1]);
        if (parts.length > 2 || !isSafeName(name)) throw new HttpError(400, 'project names use letters, digits, ".", "_" and "-"');
        const file = path.join(dir, `${name}.json`);
        if (method === 'GET') {
          if (!fs.existsSync(file)) throw new HttpError(404, `no project named "${name}"`);
          try {
            return sendJson(res, 200, { name, project: readProjectFile(file) });
          } catch (err) {
            if (err instanceof ProjectError) throw new HttpError(422, `${name}.json is not valid JSON`, err.errors);
            throw err;
          }
        }
        if (method === 'PUT') {
          const body = await readJson(req);
          const obj = body && typeof body === 'object' && 'project' in body ? body.project : body;
          const { errors, warnings } = validateProject(obj);
          if (errors.length) throw new HttpError(400, 'invalid project', errors);
          try {
            loadProject(obj);
          } catch (err) {
            if (err instanceof ProjectError) throw new HttpError(400, 'invalid project', err.errors);
            throw err;
          }
          const existed = fs.existsSync(file);
          writeProjectFile(file, obj);
          return sendJson(res, existed ? 200 : 201, { saved: name, file: `${name}.json`, created: !existed, warnings });
        }
        throw new HttpError(405, 'use GET or PUT for a project');
      }
      case 'validate': {
        need('POST');
        const body = await readJson(req);
        const obj = body && typeof body === 'object' && 'project' in body ? body.project : body;
        let { errors, warnings } = validateProject(obj);
        if (!errors.length) {
          try {
            loadProject(obj);
          } catch (err) {
            if (err instanceof ProjectError) errors = err.errors;
            else throw err;
          }
        }
        return sendJson(res, 200, { valid: errors.length === 0, errors, warnings });
      }
      case 'analyze': {
        need('POST');
        const body = await readJson(req);
        const { project } = projectFromBody(body);
        const only = Array.isArray(body?.only) ? body.only : undefined;
        try {
          return sendJson(res, 200, runProject(project, { only }));
        } catch (err) {
          if (err instanceof RangeError) throw new HttpError(400, err.message);
          throw err;
        }
      }
      case 'report': {
        need('POST');
        const body = await readJson(req);
        const { project } = projectFromBody(body);
        const format = url.searchParams.get('format') ?? body?.format ?? 'text';
        if (format === 'text') return send(res, 200, textReport(project, runProject(project)), 'text/plain; charset=utf-8');
        if (format === 'csv') {
          const id = url.searchParams.get('analysis') ?? body?.analysis;
          if (!id) throw new HttpError(400, 'a CSV report needs the analysis id (?analysis=ID)');
          let run;
          try {
            run = runProject(project, { only: [id] });
          } catch (err) {
            if (err instanceof RangeError) throw new HttpError(400, err.message);
            throw err;
          }
          const r = run.results[0];
          if (!r.ok) throw new HttpError(400, r.error);
          return send(res, 200, resultToCsv(r, { hz: url.searchParams.get('hz') === '1' }), 'text/csv; charset=utf-8');
        }
        throw new HttpError(400, 'format must be text or csv');
      }
      case 'convert': {
        need('POST');
        const body = await readJson(req);
        if (!body || typeof body !== 'object' || !body.system) throw new HttpError(400, 'send {"system": {...}, "to": "tf"|"zpk"|"ss"}');
        const to = body.to ?? 'tf';
        if (!['tf', 'zpk', 'ss'].includes(to)) throw new HttpError(400, 'to must be tf, zpk or ss');
        let project;
        try {
          project = loadProject({ systems: { sys: body.system } });
        } catch (err) {
          if (err instanceof ProjectError) throw new HttpError(400, 'invalid system', err.errors);
          throw err;
        }
        let sys = project.system('sys');
        if (sys instanceof Pid) sys = sys.toTF();
        try {
          if (body.c2d) sys = c2d(sys, body.c2d.ts, { method: body.c2d.method ?? 'zoh', prewarp: body.c2d.prewarp });
          return sendJson(res, 200, { system: describeSystem(sys, to) });
        } catch (err) {
          if (err instanceof RangeError || err instanceof TypeError) throw new HttpError(400, err.message);
          throw err;
        }
      }
      default:
        throw new HttpError(404, `no API endpoint /api/${rest}`);
    }
  }

  return async (req, res) => {
    try {
      await route(req, res);
    } catch (err) {
      if (err instanceof HttpError) {
        const status = err.status;
        if ((req.url ?? '').startsWith('/api/')) sendJson(res, status, { error: { message: err.message, errors: err.details } });
        else send(res, status, `${status} ${err.message}\n`, 'text/plain; charset=utf-8');
        return;
      }
      sendJson(res, 500, { error: { message: `internal error: ${err.message}` } });
    }
  };
}

/**
 * Start listening on 127.0.0.1.
 * @param {{port?: number, dir: string}} opts
 * @returns {Promise<{server: http.Server, port: number, url: string, close: () => Promise<void>}>}
 */
export function startServer(opts) {
  const server = http.createServer(createHandler(opts));
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port ?? 8730, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        server,
        port,
        url: `http://127.0.0.1:${port}/`,
        close: () => new Promise((r) => server.close(() => r())),
      });
    });
  });
}
