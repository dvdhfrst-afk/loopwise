# HTTP API

`loopwise serve` starts a small HTTP server on 127.0.0.1 (never on other
interfaces). It serves the web UI and a JSON API over a folder of project
files.

    node bin/loopwise.js serve --port 8730 --dir examples

`--port 0` picks a free port and prints it. `--dir` is the folder the
project list reads from and saves to (default `examples`).

All responses carry `Cache-Control: no-store`, `X-Content-Type-Options:
nosniff` and a content security policy that allows only same-origin
scripts, styles and requests and no inline code.

## Conventions

- Request and response bodies are JSON (`Content-Type: application/json`),
  except text and CSV reports.
- Bodies may be up to 2 MiB; larger ones get 413.
- A body may be `{"project": {...}}` or the bare project object.
- Numbers that JSON cannot carry are encoded as in result files:
  `"Infinity"`, `"-Infinity"` and `null` for NaN. See
  [formats.md](formats.md#json-results).
- Errors have the shape `{"error": {"message": "...", "errors": [...]}}`,
  where `errors` (when present) lists validation problems as
  `{"path": "...", "message": "..."}`.

| status | meaning |
| --- | --- |
| 200 | ok |
| 201 | a project file was created |
| 400 | bad request: invalid JSON, an invalid project, a bad name or option |
| 404 | no such endpoint, project or file |
| 405 | wrong method for the path |
| 413 | body too large |
| 422 | a stored project file is not valid JSON |
| 500 | unexpected failure (a bug; the message says what failed) |

## Endpoints

### GET /api/health

    {"ok": true, "version": "0.4.0"}

### GET /api/projects

The `.json` files in the project folder, sorted by name. `valid` says
whether the file passes validation; `error` gives the first problem when
it does not.

```json
{"projects": [
  {"name": "dc-motor", "file": "dc-motor.json", "title": "DC motor speed loop", "valid": true},
  {"name": "broken", "file": "broken.json", "title": "broken", "valid": false, "error": "not valid JSON ..."}
]}
```

### GET /api/projects/NAME

    {"name": "dc-motor", "project": {...}}

NAME uses letters, digits, `.`, `_` and `-` (no path separators); others
get 400. A missing file gets 404, and a file that is not valid JSON gets
422 with the parse error.

### PUT /api/projects/NAME

Validates and writes `NAME.json` in the project folder in the layout
described in [formats.md](formats.md#writing-projects). Invalid projects
are not written (400 with every problem listed).

    {"saved": "my-loop", "file": "my-loop.json", "created": true, "warnings": []}

The status is 201 when the file is new and 200 when it replaced one.

### POST /api/validate

Always 200 for a well-formed request; the result says whether the project
is valid.

```json
{"valid": false,
 "errors": [
   {"path": "systems.g.den", "message": "must be a non-empty array of coefficients (highest power first) or an expression string"},
   {"path": "loop.controller", "message": "must name a system (got \"k\")"}
 ],
 "warnings": []}
```

### POST /api/analyze

Runs the project's analyses (or the defaults) and checks its
requirements. `only` limits the run to some analysis ids; requirements are
skipped then.

    {"project": {...}, "only": ["margins"]}

The response is the JSON result described in
[formats.md](formats.md#json-results). An unknown id in `only` gets 400.

### POST /api/report?format=text|csv

`format=text` (the default) returns the text report as `text/plain`, the
same as `loopwise analyze`. `format=csv&analysis=ID` returns the CSV table
of one analysis as `text/csv`; add `hz=1` for a Bode table in Hz.

    curl -s -X POST "http://127.0.0.1:8730/api/report?format=csv&analysis=margins" \
         -H "content-type: application/json" -d @examples/position-type1.json

    kind,w_rad_s,value
    phase_margin_deg,12.4962106769,38.6682824925

### POST /api/convert

Converts one system description, optionally discretizing it first.

    {"system": {"type": "tf", "num": [1], "den": "(s + 1)(s + 2)"}, "to": "zpk"}

    {"system": {"type": "zpk", "zeros": [], "poles": [-1, -2], "gain": 1}}

`to` is `tf` (default), `zpk` or `ss`. `c2d` adds a discretization:

    {"system": {"type": "tf", "num": [1], "den": [1, 1]}, "to": "tf", "c2d": {"ts": 0.1, "method": "zoh"}}

    {"system": {"type": "tf", "num": [0.09516258196404048], "den": [1, -0.9048374180359595], "ts": 0.1}}

`method` is `zoh` (default), `tustin`, `forward` or `backward`, and
`prewarp` (rad/s) applies to `tustin`. A PID system is converted through
its continuous transfer function.

## Static files

| path | served from |
| --- | --- |
| `/` | `web/index.html` |
| `/src/*.js` | the engine modules in `src/`, so the browser runs the same code as the command line; `src/node/` is never served |
| anything else | `web/` |

Paths with a segment starting with `.` and paths that leave those folders
get 404. Only GET and HEAD are accepted outside `/api/`.

## Testing against a real server

`test/engine/server.test.js` and `test/web/api.test.js` start the server on
port 0 with a temporary project folder and exercise every endpoint with
real HTTP requests.
