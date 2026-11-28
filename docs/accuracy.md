# Accuracy and limits

This page says how close the numbers are and where loopwise stops. Every
claim here is backed by a test; the file is named after each one.

## What is exact, and to what

| quantity | accuracy | tested in |
| --- | --- | --- |
| roots, isolated | near machine precision relative to the root size | `roots.test.js` |
| roots, repeated (multiplicity up to 6) | grouped and returned exactly repeated, within 1e-12 for (s + 1)^m | `roots.test.js` |
| roots, random degree 16 with known roots | within 1e-7 relative | `roots.test.js` |
| matrix exponential | Taylor series agreement for small norms; exact decay of stiff stable systems | `matrix.test.js` |
| ZOH discretization | poles map exactly to e^(p T); step samples equal the continuous step | `discretize.test.js` |
| continuous step response | exact at every sample (2e-14 absolute on a 0..10 s grid), however coarse | `response.test.js` |
| rise, peak and settling times (continuous) | refined between samples to near machine precision | `response.test.js`, `metrics.test.js` |
| gain and phase crossovers | polynomial roots, so none is missed; 1e-12 relative on closed-form cases | `margins.test.js` |
| bandwidth | polynomial root, 1e-12 relative on the second-order closed form | `margins.test.js` |
| unwrapped phase | independent of the grid density | `freq.test.js` |
| Nyquist encirclements | agree with the closed-loop pole count on every test loop | `freq.test.js` |
| PID form conversions | exact up to rounding (1e-11 relative round trips) | `pid.test.js`, `test/web/state.test.js` |
| sampled-loop simulation | equals the discrete closed loop at the sample instants | `sim.test.js` |

The examples in `examples/README.md` list closed-form answers next to what
loopwise reports, and `examples.test.js` pins all of them.

## Known limits

### Very fast sampling of slow loops

At 1 kHz the closed-loop poles of the DC motor example sit within 0.005 of
z = 1. Transfer function coefficients for poles that close to 1 lose
digits: the closed-loop DC gain comes out as 0.99999998 instead of 1, an
error near 2e-8 that shows up as the steady-state error in the metrics
panel. Margins and step metrics are unaffected at the printed precision.
If you need more digits at very high sample rates, analyse the continuous
loop or lower the sample rate.

### Sampled responses only have samples

For discrete systems and sampled loops the step response is known only at
the sample instants. Rise time and settling time are sample times, and two
crossings in the same sample interval give a rise time of 0. The discrete
PI example (sampled at 10 Hz) reports a rise time of 0 s for that reason:
the output jumps from 0 to 0.905 in the first sample, past both the 10%
and the 90% levels.

### Simulation metrics interpolate

`simulate` metrics come from the simulated samples with linear
interpolation between them, so crossing times carry an error of order
h^2 times the curvature, where h is the internal step (about 1e-6 s on the
saturated example). Use more substeps for tighter numbers.

### Continuous controllers in simulation

With no `loop.sampleTime`, the simulation emulates the controller with the
Tustin method at the internal step. The result converges to the
continuous loop at first order in the step; with a 2 ms step the
difference is below 3e-3 on the test loop.

### Actuator limits

Limits clip the command that reaches the plant. The controller is not told
about the clipping, so its integral term keeps accumulating while the
command is at a limit, and the overshoot after a long saturation can be
large (33% on the saturated example against 5% for the linear loop). The
linear analyses (step, Bode, margins) ignore limits.

### Scope

- Single input, single output. A state-space system must have one input
  and one output.
- Systems are rational in s or z with real coefficients.
- One controller sample time per loop, and a discrete plant must use the
  same sample time.
- Projects are read whole into memory; the server accepts bodies up to 2 MiB.
- The Nyquist plot in the UI shows the positive-frequency curve and its
  mirror image. For loops with poles on the imaginary axis or the unit
  circle the curve is cut at radius 4 around the origin and the closing arc
  at infinity is not drawn; the encirclement count and the stability
  verdict include it.

### Numbers in the UI

The page computes everything in the browser with the same modules as the
command line, so it reports the same numbers. While a slider is moving,
requirement checks wait until the slider is released; everything else
updates live.
