# Contributing

## Setup

You need Node 22 or newer and nothing else: loopwise has no dependencies,
so there is no install step.

    npm test              # everything
    npm run test:engine   # the engine, command line and server
    npm run test:ui       # the web UI logic
    npm run serve         # the UI at http://127.0.0.1:8730/

The whole suite runs in a few seconds.

## Layout

| path | contents |
| --- | --- |
| `src/` | the engine; every module here runs in Node and in the browser |
| `src/node/` | command line, file access and the HTTP server (Node only) |
| `web/` | the page: `index.html`, `style.css`, `app.js` and `lib/` |
| `web/lib/` | UI logic with no DOM access (ticks, plot geometry, editor state, view, metrics, API client) |
| `test/engine/` | engine, command line and server tests |
| `test/web/` | UI logic tests and page checks |
| `examples/` | example projects with known answers in `examples/README.md` |
| `docs/` | math, file formats, command line, HTTP API, accuracy |

## Rules of the code

- ES modules, no build step, no dependencies. The browser loads `src/`
  directly, so modules outside `src/node/` must not import `node:` modules
  (`test/web/page.test.js` walks the import graph and checks).
- Polynomials are arrays in descending powers; frequencies are rad/s,
  angles degrees, times seconds.
- Engine functions are pure and throw `RangeError` with a message a user
  can act on. The command line and the API turn those into exit status 1
  and HTTP 400.
- Keep `web/app.js` thin. Anything that can be computed without the DOM
  goes in `web/lib/` with a test.
- The page loads nothing from other origins and has no inline scripts or
  styles; the server's content security policy enforces it.
- Text files are ASCII with LF line endings (a test checks).

## Tests

- Prefer closed-form answers. When a number has no simple formula, say
  where it was cross-checked and pin it in `examples/README.md` and
  `test/engine/examples.test.js`.
- Random inputs use the seeded generator `rng(seed)` from
  `test/helpers.js`, never `Math.random`.
- Servers in tests listen on port 0 with a temporary project folder.
- No test depends on timing or on the machine it runs on.

## Adding an analysis type

1. Add the type and its requirement metrics to `ANALYSIS_TYPES` and
   `METRICS` in `src/project.js`, with validation of its options.
2. Add a runner in `src/analyze.js` returning `data`, `summary` and
   `warnings`.
3. Add summary rows and a CSV table in `src/report.js`.
4. Document it in `docs/formats.md` and add tests next to the others.

## Changes

Update `CHANGELOG.md` and, for a release, the version in both
`package.json` and `src/version.js` (a test keeps them equal).
