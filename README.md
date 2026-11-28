# loopwise

Design and check feedback control loops from the command line or a local
web page. Describe a plant, a controller and the loop in a small JSON file;
loopwise gives you step responses, Bode and Nyquist data, gain and phase
margins, closed-loop poles, error constants and a closed-loop simulation
with a sampled controller and actuator limits, and checks the numbers
against the requirements you wrote down.

- Transfer functions, zeros-poles-gain and state space, continuous or
  discrete, with exact conversions and series, parallel and feedback
  connections.
- Polynomials written as coefficient lists or as expressions such as
  `"(s + 1)^2 (s + 10)"`.
- Discretization by zero-order hold, Tustin (with prewarping) and Euler.
- Step and impulse responses that are exact at every sample, with rise,
  peak, overshoot and settling times refined between samples.
- Bode data with unwrapped phase, Nyquist data and encirclement counts.
- Gain and phase margins found as polynomial roots, so no crossover is
  missed between grid points, for continuous and sampled loops.
- PID controllers in parallel, standard and series form with a derivative
  filter, setpoint weights and exact conversion between forms.
- Closed-loop simulation with the controller at its own sample time,
  actuator limits, reference and disturbance signals.
- Text reports, CSV tables and JSON results.
- A web UI with live PID sliders, served on 127.0.0.1.

Node 22 or newer. No dependencies and no build step.

## Quick start

    git clone <this repository> loopwise
    cd loopwise
    npm test
    node bin/loopwise.js analyze examples/position-type1.json
    npm run serve

then open http://127.0.0.1:8730/.

## A walkthrough

`examples/dc-motor.json` is a DC motor speed loop: a second-order motor,
a filtered PID controller sampled at 1 kHz, a 12 V supply and five
requirements.

    npm run walkthrough

prints the report (abridged here):

    [margins] stability margins of loop transfer function L = C P H
      gain margin        93.301 (39.40 dB) at 436.39 rad/s
      phase margin       83.65 deg at 20.446 rad/s
      closed loop        stable

    [errors] steady-state errors of loop transfer function L = C P H
      system type               1
      velocity constant Kv      19.98

Margins of the sampled loop, straight from the file:

    node bin/loopwise.js margins examples/dc-motor.json --all

A larger speed step on a 6 V supply, simulated with the controller
running at 1 kHz. The command sits at 6 V for the first 1.52 s and the
response overshoots by 13.43%, where the unlimited loop does not
overshoot at all:

    node bin/loopwise.js simulate examples/dc-motor.json --amplitude 0.5 --limits=-6,6 --t-final 5

A Bode table as CSV for a spreadsheet:

    node bin/loopwise.js bode examples/dc-motor.json --format csv --out bode.csv

Every example and the numbers it should produce are listed in
[examples/README.md](examples/README.md).

## The web UI

    npm run serve
    node bin/loopwise.js serve --port 8731 --dir my-projects

The page lists the projects in the folder (`examples/` by default). Open
one, or add `#name` to the address (`http://127.0.0.1:8730/#saturated-loop`)
to open it directly.

- The left panel edits the plant, the controller and the loop: numerator
  and denominator as coefficients or expressions, sample times, actuator
  limits, PID form (converted exactly when you switch) and the gains. Gain
  sliders are logarithmic over four decades with zero at the far left.
- The step plot shows the closed-loop response with its 2% band, peak and
  settling markers. When the loop has actuator limits, the simulated
  response with the limits is drawn next to the linear one.
- The Nyquist plot shows the loop around -1 with the unit circle; the Bode
  plots mark the gain and phase crossovers.
- The metrics panel shows stability, margins, step metrics, bandwidth,
  error constants, the limited response, closed-loop poles and the
  requirements. Every value has a `data-metric` attribute, so a page check
  can find it.
- Save writes the project into the folder, Download JSON saves a copy,
  Open file reads a project from disk, Text report shows the same report
  as `loopwise analyze`.

Everything is computed in the browser by the same modules the command
line uses. The page makes no requests to other sites.

## Project files

```json
{
  "loopwise": 1,
  "name": "Type-1 position loop",
  "systems": {
    "servo": {"type": "tf", "num": [1], "den": "s (s + 10)"},
    "k": {"type": "gain", "value": 200}
  },
  "loop": {"plant": "servo", "controller": "k"},
  "analyses": [
    {"type": "step", "id": "step", "of": "closed"},
    {"type": "margins", "id": "margins", "of": "open"}
  ],
  "requirements": [
    {"analysis": "margins", "metric": "phaseMargin", "min": 30},
    {"analysis": "step", "metric": "overshoot", "max": 35}
  ]
}
```

The full description is in [docs/formats.md](docs/formats.md).

## Tests

    npm test               # 284 tests
    npm run test:engine    # 209 tests: engine, command line, HTTP server
    npm run test:ui        # 75 tests: UI logic, page checks, API client

The suite uses only Node's built-in test runner, runs in a few seconds and
needs no network.

## Documentation

- [docs/math.md](docs/math.md): what every number means and how it is computed
- [docs/formats.md](docs/formats.md): project files, reports, CSV and JSON results
- [docs/cli.md](docs/cli.md): commands, options and exit status
- [docs/api.md](docs/api.md): the HTTP API behind the UI
- [docs/accuracy.md](docs/accuracy.md): how close the numbers are and where loopwise stops
- [CONTRIBUTING.md](CONTRIBUTING.md): layout, conventions and tests

## License

MIT. See [LICENSE](LICENSE).
