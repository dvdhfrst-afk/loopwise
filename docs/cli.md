# Command line

    node bin/loopwise.js <command> [options]

or `npx loopwise` / `loopwise` after `npm link`. `loopwise help <command>`
prints the options of one command.

| command | does |
| --- | --- |
| `analyze` | run every analysis in a project and check its requirements |
| `step` | step or impulse response of a loop target or system |
| `bode` | Bode magnitude and phase |
| `margins` | gain and phase margins with their crossover frequencies |
| `simulate` | closed-loop simulation with the sampled controller and actuator limits |
| `convert` | show a system as a transfer function, zeros-poles-gain or state space |
| `validate` | check a project file and list every problem |
| `serve` | start the web UI and JSON API on 127.0.0.1 |

## Exit status

| status | meaning |
| --- | --- |
| 0 | success |
| 1 | the numbers could not be computed (for example an improper system where a proper one is needed) |
| 2 | usage error, unreadable file or invalid project |
| 3 | `analyze`: a requirement failed or an analysis errored |

## Targets

Commands that work on one system take `--of TARGET`: `plant`,
`controller`, `sensor`, `prefilter`, `open` (the loop transfer function
L = C P H), `closed` (reference to output), or the name of any system in
the project. With a loop, `step` defaults to `closed` and `bode` and
`margins` to `open`.

`step`, `bode`, `margins` and `convert` also accept a system on the command
line instead of a project:

    node bin/loopwise.js step --num 4 --den "s^2 + 2 s + 4"

    (4) / (s^2 + 2 s + 4)
    steady state   1
    rise time      818.8 ms
    peak           1.16303
    peak time      1.814 s
    overshoot      16.30%
    undershoot     0.00%
    settling time  4.038 s

Add `--ts T` to make it a discrete system in z.

## analyze

    loopwise analyze <project.json> [--format text|json] [--only ID ...] [--out FILE]

Runs the analyses listed in the project (or the defaults) and prints a
report followed by one pass or FAIL line per requirement. `--only` runs
some analyses by id and skips the requirements. `--format json` writes
the result format described in [formats.md](formats.md#json-results).

## step

    loopwise step <project.json> [--of TARGET] [--t-final T] [--points N] [--amplitude A] [--impulse] [--format text|csv|json] [--out FILE]

Continuous responses are exact at every sample. `--format csv` gives
`t_s,y` columns.

## bode

    loopwise bode <project.json> [--of TARGET] [--w-min W] [--w-max W] [--points N] [--hz] [--format text|csv|json] [--out FILE]

Frequencies in rad/s (`--hz` labels the CSV column in Hz), magnitude in
dB, unwrapped phase in degrees. The text format prints the summary (DC
gain, peak, bandwidth, largest phase); use CSV for the curve.

## margins

    loopwise margins <project.json> [--of TARGET] [--all] [--format text|json]

    node bin/loopwise.js margins examples/position-type1.json

    (200) / (s^2 + 10 s)
    gain margin   inf (inf dB) at n/a rad/s
    phase margin  38.668 deg at 12.4962 rad/s
    closed loop   stable

The reported gain margin is the one closest to 0 dB and the phase margin
the smallest; `--all` lists every crossover.

## simulate

    loopwise simulate <project.json> [--t-final T] [--dt H] [--substeps N] [--amplitude A]
                      [--reference step|ramp|sine] [--slope S] [--frequency W]
                      [--disturbance D] [--disturbance-time T]
                      [--limits=MIN,MAX | --no-limits] [--id ID] [--format text|csv|json] [--out FILE]

Starts from the first `simulate` analysis in the project (or the one named
by `--id`) and applies the options. Write limits with an equals sign when
the lower one is negative: `--limits=-12,12`.

    node bin/loopwise.js simulate examples/saturated-loop.json

    reference         step 1 at 0 s
    final value       1.00009
    final error       -8.54399e-5
    largest |output|  1.3344
    rise time         847.3 ms
    peak              1.33442
    peak time         2.212 s
    overshoot         33.44%
    settling time     3.584 s
    peak command      1.5
    time at a limit   36.44%
      limited from    0 s to 2.18 s
    internal step     3.333 ms
    note: the actuator is at a limit for 36.4% of the samples

The CSV format has columns `t_s, r, y, u, u_limited, e` (and `integral`
for a PID controller), one row per internal step.

## convert

    loopwise convert <project.json> (--system NAME | --of TARGET) [--to tf|zpk|ss]
                     [--form controllable|observable]
                     [--c2d zoh|tustin|forward|backward --ts T [--prewarp W]]
                     [--pid parallel|standard|series] [--format text|json]

    node bin/loopwise.js convert --num 1 --den "s + 1" --c2d tustin --ts 0.1

    num = [0.047619047619, 0.047619047619]
    den = [1, -0.904761904762]
    ts = 0.1 s

    (0.047619 z + 0.047619) / (z - 0.904762)   [discrete, ts 100 ms]

`--pid` rewrites a PID system in another form:

    node bin/loopwise.js convert examples/third-order-pid.json --system pid --pid parallel

    type  pid
    form  parallel
    kp    4.8
    ki    2.646378698
    kd    2.176559237
    tf    0.04534498411

## validate

    loopwise validate <project.json> [--format text|json]

Lists every error and warning with its JSON path. Exit status 2 when there
are errors; warnings alone pass.

## serve

    loopwise serve [--port N] [--dir FOLDER]

Serves the UI at `http://127.0.0.1:PORT/` (default port 8730) and the API
under `/api` (see [api.md](api.md)). Projects are listed from and saved to
FOLDER (default `examples`). `--port 0` picks a free port. Stop it with
Ctrl+C.
