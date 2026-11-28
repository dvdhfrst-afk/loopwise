// Reading and writing project files (Node only).

import fs from 'node:fs';
import path from 'node:path';
import { loadProject, parseProjectText, serializeProject, validateProject } from '../project.js';

/** Read and parse a project file. Throws ProjectError on bad JSON. */
export function readProjectFile(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (err) {
    const e = new Error(`cannot read ${file}: ${err.code === 'ENOENT' ? 'no such file' : err.message}`);
    e.code = 'USAGE';
    throw e;
  }
  return parseProjectText(text.replace(/^\uFEFF/, ''), file);
}

/** Read, validate and build a project file. */
export function loadProjectFile(file) {
  return loadProject(readProjectFile(file), file);
}

/** Project names are file names without .json, kept to a safe alphabet. */
export function isSafeName(name) {
  return typeof name === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/.test(name) && !name.includes('..');
}

/**
 * List the project files in a folder with their titles. Files that are not
 * valid projects are listed with their first error.
 */
export function listProjects(dir) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out = [];
  for (const e of entries) {
    if (!e.isFile() || !e.name.endsWith('.json')) continue;
    const name = e.name.slice(0, -5);
    if (!isSafeName(name)) continue;
    const item = { name, file: e.name, title: name, valid: false };
    try {
      const obj = parseProjectText(fs.readFileSync(path.join(dir, e.name), 'utf8'));
      item.title = typeof obj.name === 'string' ? obj.name : name;
      const { errors } = validateProject(obj);
      item.valid = errors.length === 0;
      if (errors.length) item.error = `${errors[0].path}: ${errors[0].message}`;
    } catch (err) {
      item.error = err.message.split('\n').slice(-1)[0].trim();
    }
    out.push(item);
  }
  out.sort((a, b) => a.name.localeCompare(b.name));
  return out;
}

/** Write a project in the canonical layout, via a temporary file. */
export function writeProjectFile(file, obj) {
  const text = serializeProject(obj);
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, text, 'utf8');
  fs.renameSync(tmp, file);
  return text;
}
