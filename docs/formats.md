# File formats

loopwise reads and writes one kind of file, the project (JSON), and writes
three kinds of output: text reports, CSV tables and JSON results.

## Project files

A project names the systems of a design, says how they form a feedback
loop, lists the analyses to run and the requirements the results must
meet. Only `systems` is required.

```json
{
  "loopwise": 1,
  "name": "Type-1 position loop",
  "description": "A position servo under proportional control.",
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
    {"analysis": "margins", "metric": "phaseMargin", "min": 30, "label": "phase margin at least 30 deg"}
  ]
}
```

| field | type | meaning |
| --- | --- | --- |
| `loopwise` | number | format version, currently 1; optional, but other values are rejected |
| `name` | string | title shown in reports and the UI |
| `description` | string | free text |
| `systems` | object | system name to system description |
| `loop` | object | the feedback loop, optional |
| `analyses` | array | what to compute; defaults below when missing or empty |
| `requirements` | array | checks on analysis results |

Validation collects every problem with its JSON path (for example
`systems.servo.den: must be a non-empty array ...`) instead of stopping at
the first. Unknown fields are warnings, not errors, so a file written by a
newer version still opens.

### Systems

System names start with a letter or `_` and use letters, digits, `_`, `-`
and `.`. The loop target names (`plant`, `controller`, `sensor`,
`prefilter`, `open`, `closed`) are not allowed as system names. Every
system may carry `description` and `units` strings.

| `type` | fields | notes |
| --- | --- | --- |
| `tf` | `num`, `den`, `ts` | coefficient arrays (highest power first) or expression strings |
| `zpk` | `zeros`, `poles`, `gain`, `ts` | roots as numbers or `[re, im]`; a complex root needs its conjugate too |
| `ss` | `A`, `B`, `C`, `D`, `ts` | single input, single output: B has one column, D is 1x1 (defaults to `[[0]]`) |
| `pid` | `form`, gains, `tf` or `n`, `b`, `c` | see below |
| `gain` | `value` | a static gain |
| `series` | `of` | list of at least two system names, signal flows left to right |
| `parallel` | `of` | list of at least two system names, outputs added |
| `feedback` | `forward`, `back`, `sign` | forward / (1 - sign forward back); `back` defaults to 1, `sign` to -1 |
| `discretize` | `of`, `ts`, `method`, `prewarp` | `method` is `zoh` (default), `tustin`, `forward` or `backward` |

`ts` makes a system discrete with that sample time in seconds; its
polynomials are then in z. Systems that refer to each other must not form
a cycle.

PID systems:

| `form` | gains | filter |
| --- | --- | --- |
| `parallel` (default) | `kp`, `ki`, `kd` | `tf` (seconds) |
| `standard` | `kp`, `ti`, `td` | `n` (tf = td / n) or `tf` |
| `series` | `kc`, `ti`, `td` | `n` or `tf` |

Missing gains are zero, a missing or null `ti` means no integral action,
and no filter means an ideal derivative. `b` and `c` are the setpoint
weights on the proportional and derivative terms, both 1 by default.

### Expressions

Wherever a polynomial is expected, a string expression works too:

    "s^2 + 2*0.5*4 s + 16"
    "(s + 1)^2 (s + 10)"
    "10 (z - 0.9)"
    "2 pi s + 1"

Grammar (whitespace is ignored and multiplication may be implicit):

    expr    = term { ("+" | "-") term }
    term    = power { ["*"] power | "/" power }       division by constants only
    power   = unary [ "^" integer ]
    unary   = ("+" | "-") unary | primary
    primary = number | "pi" | variable | "(" expr ")"

The variable is `s` for continuous systems and `z` for discrete ones. Using
the wrong one is an error with its position, for example
`"s" is not the variable here (this system uses z) (at character 1 of "s + 1")`.

### Loop

| field | default | meaning |
| --- | --- | --- |
| `plant` | required | system name |
| `controller` | required | system name |
| `sensor` | none | system in the feedback path |
| `prefilter` | none | system on the reference before the summing junction |
| `sampleTime` | none | controller sample time in seconds; absent means a continuous controller |
| `discretization` | `tustin` | how a non-PID continuous controller is discretized: `tustin` or `zoh` |
| `pidMethods` | backward, backward | `{"integrator": "forward" or "backward" or "tustin", "derivative": "backward" or "tustin" or "forward"}` |
| `limits` | none | actuator limits `{"min": -12, "max": 12}`; either may be left out |
| `feedback` | `negative` | `negative` or `positive` |

The loop defines targets that analyses refer to with `of`:

| target | system |
| --- | --- |
| `plant`, `controller`, `sensor`, `prefilter` | the named parts (the controller discretized when the loop is sampled) |
| `open` | the loop transfer function L = C P H |
| `closed` | reference to output, F C_r P / (1 + L) |

See [math.md](math.md#the-loop) for how sampled loops are formed.

### Analyses

Every analysis has a `type`, an optional `id` (letters, digits, `-`, `_`,
`.`), an optional `title` and, except `simulate`, a target `of` (a loop
target or a system name). When the project has a loop, `of` defaults to
`open` for `margins`, `nyquist` and `errors` and to `closed` for the rest;
without a loop it is required. Without an `id`, the id is the
type, numbered when a type repeats (`step-1`, `step-2`).

| `type` | options | requirement metrics |
| --- | --- | --- |
| `step` | `tFinal`, `points`, `amplitude`, `riseLimits` ([0.1, 0.9]), `settleBand` (0.02) | `riseTime`, `peakTime`, `peak`, `overshoot`, `undershoot`, `settlingTime`, `steadyState`, `steadyStateError` |
| `impulse` | `tFinal`, `points`, `amplitude` | `peak`, `peakTime` |
| `bode` | `wMin`, `wMax`, `points` | `dcGain`, `dcGainDb`, `peakGain`, `peakGainDb`, `peakFrequency`, `bandwidth`, `maxPhase`, `maxPhaseFrequency` |
| `nyquist` | `wMin`, `wMax`, `points` | `encirclements`, `openLoopUnstable`, `closedLoopUnstable` |
| `margins` | none | `gainMargin`, `gainMarginDb`, `phaseCrossover`, `phaseMargin`, `gainCrossover` |
| `poles` | none | `maxRealPart`, `maxMagnitude`, `minDamping`, `unstablePoles` |
| `errors` | none | `type`, `Kp`, `Kv`, `Ka`, `stepError`, `rampError`, `parabolaError` |
| `simulate` | `tFinal`, `dt`, `substeps`, `reference`, `inputDisturbance`, `outputDisturbance`, `limits`, `riseLimits`, `settleBand` | `riseTime`, `peakTime`, `peak`, `overshoot`, `settlingTime`, `finalValue`, `finalError`, `peakOutput`, `peakCommand`, `saturationFraction` |

`steadyStateError` exists only for steps of the closed loop. `simulate`
needs a loop; its `limits` override the loop's (`null` removes them), and
step metrics are reported only when the reference is a step. Its internal
step is the loop sample time divided by `substeps` (by default chosen so
the run has about 2000 internal steps, or near `dt` when given); with no
sample time it is `dt` (default tFinal / 4000).

When `analyses` is missing or empty, a loop gets `step` of `closed` and
`bode`, `margins` and `nyquist` of `open`; a project without a loop gets
`step`, `bode` and `poles` of its first system.

### Signals

References and disturbances in `simulate`:

    {"kind": "step",  "amplitude": 1, "start": 0}
    {"kind": "ramp",  "slope": 1, "start": 0}
    {"kind": "pulse", "amplitude": 1, "start": 0, "width": 1}
    {"kind": "sine",  "amplitude": 1, "frequency": 1, "start": 0, "phase": 0}
    {"kind": "none"}

Frequencies are in rad/s and phases in degrees. A plain number means a step
of that size, and an array of signals is their sum. The reference defaults
to a unit step.

### Requirements

    {"analysis": "margins", "metric": "phaseMargin", "min": 45, "max": 80, "label": "phase margin 45 to 80 deg"}

`analysis` is an analysis id and `metric` one of that analysis type's
metrics. At least one of `min` and `max` is needed. A requirement fails
when the metric is NaN (for example the settling time of an unstable
loop) or the analysis failed. Boolean metrics count as 1 and 0.

### Writing projects

The UI and the API write projects with two-space indentation and keep
arrays of numbers (coefficients, matrix rows, root pairs) on one line, so a
saved file stays readable and diffs well. Expressions are kept as typed.

## Text reports

`loopwise analyze` prints the project name and description, every system
as a transfer function, the loop wiring, then one block per analysis and a
pass or FAIL line per requirement. Numbers are rounded for reading (four
or five significant digits, SI prefixes on times). Use CSV or JSON for
numbers to compute with.

## CSV

One table per analysis (`--format csv` on `step`, `bode` and `simulate`,
or `/api/report?format=csv&analysis=ID`). Numbers have 12 significant
digits, which round-trips everything loopwise computes to well inside its
accuracy. Infinite values are written as `inf` and `-inf`, undefined ones
as `nan`.

| analysis | columns |
| --- | --- |
| `step`, `impulse` | `t_s`, `y` |
| `bode` | `w_rad_s` (or `f_hz` with `--hz`), `mag_db`, `phase_deg` |
| `nyquist` | `w_rad_s`, `re`, `im` (positive frequencies) |
| `simulate` | `t_s`, `r`, `y`, `u`, `u_limited`, `e`, and `integral` for PID controllers |
| `margins` | `kind` (`gain_margin_db` or `phase_margin_deg`), `w_rad_s`, `value` |
| `poles` | `re`, `im`, `wn_rad_s`, `zeta`, `multiplicity` |
| `errors` | `metric`, `value` |

## JSON results

`loopwise analyze --format json` and `POST /api/analyze` return

```json
{
  "name": "...",
  "description": "...",
  "results": [
    {"id": "margins", "type": "margins", "of": "open", "title": "", "ok": true,
     "data": {}, "summary": {"gainMargin": "Infinity", "phaseMargin": 38.668}, "warnings": [],
     "system": {"text": "(200) / (s^2 + 10 s)", "num": [200], "den": [1, 10, 0], "ts": 0, "order": 2}}
  ],
  "requirements": [
    {"label": "...", "analysis": "margins", "metric": "phaseMargin", "value": 38.668, "min": 30, "pass": true}
  ],
  "passed": true
}
```

`data` holds the arrays behind a plot (`t` and `y`, or `w`, `magDb` and
`phase`, and so on), `summary` the numbers, and `system` the analysed
system as a transfer function. A failed analysis has `"ok": false` and an
`error` message.

JSON has no Infinity or NaN, so `Infinity` and `-Infinity` are written as
the strings `"Infinity"` and `"-Infinity"`, and NaN as `null`. Complex
numbers are `{"re": ..., "im": ...}`.
