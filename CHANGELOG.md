# Changelog

## 0.4.0 (2026-11-28)

- Web UI served by `loopwise serve`: system and PID editor with
  logarithmic gain sliders, closed-loop step response with the
  actuator-limited response next to the linear one, Bode and Nyquist plots
  with crossover markers, a metrics panel, project open, save, download
  and text report. The page runs the engine modules in the browser.
- The view, editor, metrics and API client logic are plain modules with
  their own tests (`npm run test:ui`).
- `simulate` results gain `finalError` and `peakOutput`; `bode` results
  gain `maxPhase` and `maxPhaseFrequency`.
- The closed loop is formed without spurious pole and zero pairs when a
  setpoint weight removes the derivative filter from the reference path.
- Piping command output into a program that stops reading early no
  longer prints a stack trace.

## 0.3.0

- Command line: `analyze`, `step`, `bode`, `margins`, `simulate`,
  `convert`, `validate`, `serve`, with text, CSV and JSON output.
- Local HTTP server on 127.0.0.1 with a JSON API for listing, loading,
  saving, validating, analysing, reporting and converting.
- Ten example projects with known answers.

## 0.2.0

- Project files: systems, loop, analyses and requirements, validated with
  a JSON path for every problem.
- Sampled loops with PID integrator and derivative methods, setpoint
  weights, sensor, prefilter and positive feedback.
- Closed-loop simulation with actuator limits and disturbances.
- Text reports and CSV tables.

## 0.1.0

- Polynomials, robust roots with cluster detection, complex numbers,
  dense matrices with LU, inverse, characteristic polynomial and matrix
  exponential.
- Transfer functions, zeros-poles-gain and state space with conversions
  and interconnections.
- Discretization: zero-order hold, Tustin with prewarping, forward and
  backward Euler.
- Exact step and impulse responses with refined metrics.
- Bode and Nyquist data with unwrapped phase, exact gain and phase
  margins, bandwidth, Nyquist encirclements and error constants.
- PID controllers in parallel, standard and series form with a derivative
  filter and exact conversions.
