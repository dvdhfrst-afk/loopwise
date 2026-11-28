// Client for the JSON API in docs/api.md. The fetch function is injected so
// the tests can run it against a real server or a stub.

import { decodeValue } from '../../src/jsonout.js';

export class ApiError extends Error {
  constructor(status, message, errors) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.errors = errors ?? [];
  }
}

export function createApi(fetchImpl = globalThis.fetch, base = '') {
  async function request(method, path, body, { raw = false } = {}) {
    const init = { method, headers: {} };
    if (body !== undefined) {
      init.headers['content-type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    let res;
    try {
      res = await fetchImpl(base + path, init);
    } catch (err) {
      throw new ApiError(0, `cannot reach the loopwise server (${err.message})`);
    }
    const type = res.headers.get('content-type') ?? '';
    if (!res.ok) {
      let message = `${res.status} ${res.statusText ?? ''}`.trim();
      let errors = [];
      if (type.includes('json')) {
        const j = await res.json();
        message = j.error?.message ?? message;
        errors = j.error?.errors ?? [];
      }
      throw new ApiError(res.status, message, errors);
    }
    if (raw || !type.includes('json')) return res.text();
    return decodeValue(await res.json());
  }

  return {
    health: () => request('GET', '/api/health'),
    list: async () => (await request('GET', '/api/projects')).projects,
    load: async (name) => (await request('GET', `/api/projects/${encodeURIComponent(name)}`)).project,
    save: (name, project) => request('PUT', `/api/projects/${encodeURIComponent(name)}`, { project }),
    validate: (project) => request('POST', '/api/validate', { project }),
    analyze: (project, only) => request('POST', '/api/analyze', only ? { project, only } : { project }),
    report: (project, format = 'text', analysis) => {
      const q = new URLSearchParams({ format });
      if (analysis) q.set('analysis', analysis);
      return request('POST', `/api/report?${q}`, { project }, { raw: true });
    },
  };
}
