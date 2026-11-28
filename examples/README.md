# Examples

Each file is a complete loopwise project. Run any of them with

```
node bin/loopwise.js analyze examples/<file>.json
```

or open them in the web UI (`npm run serve`, then pick the file from the
project list). The tables below give the numbers loopwise reports and where
each one comes from. "Closed form" numbers follow from a formula you can
check by hand. "Regression" numbers have no simple formula; they were
computed by loopwise, cross-checked as noted, and are pinned by
`test/engine/examples.test.js` so a change in the numerics shows up as a
failing test.

Frequencies are in rad/s, times in seconds, angles in degrees.

## second-order.json

wn^2 / (s^2 + 2 zeta wn s + wn^2) with zeta = 0.5, wn = 2.

| quantity | value | source |
| --- | --- | --- |
| poles | -1 +/- 1.7321j | closed form, -zeta wn +/- j wn sqrt(1 - zeta^2) |
| overshoot | 16.303% | closed form, 100 exp(-pi zeta / sqrt(1 - zeta^2)) |
| peak time | 1.8138 | closed form, pi / (wn sqrt(1 - zeta^2)) |
| rise time (10 to 90%) | 0.8188 | closed form response, crossings solved numerically |
| settling time (2%) | 4.038 | closed form response (the 4 / (zeta wn) rule of thumb says 4) |
| resonant peak | 1.1547 (1.25 dB) at 1.4142 | closed form, 1 / (2 zeta sqrt(1 - zeta^2)) at wn sqrt(1 - 2 zeta^2) |
| bandwidth (-3.01 dB) | 2.5440 | closed form, wn sqrt(1 - 2 zeta^2 + sqrt(4 zeta^4 - 4 zeta^2 + 2)) |

All three requirements pass.

## dc-motor.json

Armature-controlled motor, speed output, PID sampled at 1 kHz, 12 V supply.

| quantity | value | source |
| --- | --- | --- |
| plant poles | -2.0025, -9.9975 | closed form, roots of s^2 + 12 s + 20.02 |
| plant DC gain | 0.0999 rad/s per V | closed form, 0.01 / 0.1001 |
| loop type | 1 | integral action |
| velocity constant Kv | 19.98 | closed form, ki times the plant DC gain |
| error to a unit ramp | 0.05005 | closed form, 1 / Kv |
| phase margin | 83.65 at 20.45 | regression (the unsampled loop gives 84.76 at 20.40; the hold and the backward differences cost about 1.1 deg) |
| gain margin | 39.40 dB at 436.4 | regression (exists only because of sampling) |
| first command sample | 5.02 V | closed form, kp b r + ki T r = 100 (0.5)(0.1) + 200 (0.001)(0.1) |
| peak command | 5.04 V | regression |
| overshoot | 0% | regression, setpoint weight b = 0.5 |
| settling time | 1.136 | regression |

All five requirements pass. At 1 kHz the closed-loop poles sit within 0.005 of
z = 1, so the polynomial coefficients carry relative errors near 1e-8 at
DC; see docs/accuracy.md.

## position-type1.json

L = 200 / (s (s + 10)), unity feedback.

| quantity | value | source |
| --- | --- | --- |
| closed loop | 200 / (s^2 + 10 s + 200) | closed form |
| wn, zeta | 14.142, 0.35355 | closed form, sqrt(200) and 10 / (2 sqrt(200)) |
| overshoot | 30.50% | closed form |
| peak time | 0.2375 | closed form |
| Kv | 20 | closed form, lim s L(s) |
| error to a unit ramp | 0.05 | closed form, 1 / Kv; the ramp simulation ends 0.0500 behind |
| gain crossover | 12.496 | closed form, sqrt(-50 + sqrt(42500)) |
| phase margin | 38.67 | closed form, 90 - atan(wc / 10) |
| gain margin | infinite | the phase never reaches -180 |
| Nyquist | N = 0, P = 0, Z = 0 | closed form |

## resonance.json

A mode with zeta = 0.02, wn = 50.

| quantity | value | source |
| --- | --- | --- |
| poles | -1 +/- 49.99j | closed form |
| resonant peak | 25.005 (27.96 dB) at 49.98 | closed form, as for second-order.json |
| overshoot | 93.91% | closed form |
| peak time | 0.06284 | closed form, pi / 49.99 |

The Bode grid adds points within a few half-power widths of the peak, so the
grid peak is already within 0.1% before refinement.

## discrete-pi.json

1 / (s + 1) through a zero-order hold at T = 0.1, backward-Euler PI. With
a = exp(-0.1) = 0.904837 the plant is (1 - a) / (z - a), and the gains are
chosen so the characteristic polynomial is (z - 0.6)(z - 0.4).

| quantity | value | source |
| --- | --- | --- |
| closed-loop poles | 0.6, 0.4 | closed form, by construction |
| closed loop | (0.904837 z - 0.664837) / (z^2 - z + 0.24) | closed form |
| DC gain | 1 | closed form |
| Kv | 25.22 | closed form, lim (z - 1) / T L(z) = ki |
| gain margin | 2.427 (7.70 dB) at 31.416 | closed form, phase crossover at the Nyquist frequency pi / T, 2 (1 + a) / ((1 - a)(2 kp + ki T)) |
| phase margin | 52.71 at 8.897 | regression |
| overshoot | 16.77% at 0.3 | regression (sample values of the difference equation) |

The simulation runs the same loop with 20 internal steps per sample and
matches the closed-loop step at every sample instant.

## lead-compensator.json

A double integrator 1 / s^2 with the lead K (s + 1) / (s + 10), K = 10 sqrt(10).

| quantity | value | source |
| --- | --- | --- |
| largest phase of the lead | 54.903 at 3.1623 | closed form, asin(9 / 11) at sqrt(1 * 10) |
| gain crossover | 3.1623 | closed form, K chosen so that \|L(j sqrt(10))\| = 1 |
| phase margin | 54.903 | closed form, the plant contributes exactly -180 |
| plant alone (unity gain) | phase margin 0 at 1 | closed form |
| closed-loop overshoot | 23.20% | regression |

## saturated-loop.json

1 / (s + 1) with the PI kp = 10, ti = 0.5 sampled at 100 Hz and the command
limited to +/-1.5. This file fails its second requirement on purpose: it
shows what integrator windup costs.

| quantity | value | source |
| --- | --- | --- |
| linear overshoot | 4.94% | regression (also the unlimited simulation) |
| output while pinned | 1.5 (1 - exp(-t)) | closed form |
| rise time while pinned | 0.8473 | closed form, ln((1 - 0.1 / 1.5) / (1 - 0.9 / 1.5)) = ln(7 / 3) |
| output reaches the reference | 1.0986 | closed form, ln 3, still pinned |
| limited from, until | 0, 2.18 | regression |
| overshoot with limits | 33.44% | regression |

`node bin/loopwise.js analyze examples/saturated-loop.json` exits with code 3
(a requirement failed).

## unstable-plant.json

P = 1 / (s - 1), C = 2, prefilter 0.5.

| quantity | value | source |
| --- | --- | --- |
| closed loop | 1 / (s + 1) | closed form, 0.5 * 2 / (s - 1 + 2) |
| gain margin | 0.5 (-6.02 dB) at 0 | closed form, L(0) = -2 |
| phase margin | 60 at 1.7321 | closed form, \|L\| = 1 at sqrt(3), phase -120 |
| Nyquist | N = -1, P = 1, Z = 0 | closed form |
| rise time | 2.1972 | closed form, ln 9 |
| settling time | 3.912 | closed form, ln 50 |

A gain margin below 1 means the loop becomes unstable when the gain is
reduced below half of its value.

## mass-spring.json

The same second-order physics as a state-space system: m = 1, c = 0.4, k = 4.

| quantity | value | source |
| --- | --- | --- |
| poles | -0.2 +/- 1.98997j | closed form, eigenvalues of A |
| wn, zeta | 2, 0.1 | closed form |
| DC gain | 0.25 | closed form, 1 / k |
| overshoot | 72.92% | closed form |
| peak time | 1.5787 | closed form |
| resonant peak | 1.2563 at 1.9799 | closed form, 0.25 / (2 zeta sqrt(1 - zeta^2)) at wn sqrt(1 - 2 zeta^2) |

## third-order-pid.json

1 / (s + 1)^3 with Ziegler-Nichols PID gains.

| quantity | value | source |
| --- | --- | --- |
| plant gain margin | 8 (18.06 dB) at 1.7321 | closed form, the ultimate gain and frequency |
| ultimate period | 3.6276 | closed form, 2 pi / sqrt(3) |
| PID gains (parallel) | kp 4.8, ki 2.6464, kd 2.1766, tf 0.045345 | closed form from the rule |
| loop phase margin | 29.43 at 1.405 | regression |
| loop gain margin | 9.053 (19.14 dB) at 4.554 | regression |
| step overshoot | 42.73% | regression |
| disturbance rejection | largest output 0.189, back to 0 | regression, integral action removes the offset |
