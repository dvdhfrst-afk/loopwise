# The math behind loopwise

This page describes what each number means and how it is computed. Module
names in parentheses point at the code.

## Conventions

- Frequencies are in rad/s, times in seconds, phases in degrees, gains as
  plain ratios or in dB (20 log10 |G|).
- Polynomials are arrays of real coefficients in descending powers:
  `[1, 3, 2]` is s^2 + 3 s + 2 (`poly.js`).
- A transfer function G = N / D stores a monic denominator, so `2 / (2 s + 2)`
  and `1 / (s + 1)` are the same object (`tf.js`).
- A sample time `ts` of 0 means continuous time in s. A positive `ts` means
  discrete time in positive powers of z, with z = e^(s ts).
- Everything analysed is single input, single output. State-space systems
  may carry more columns internally but loopwise reads input 0 and output 0.

## Roots of polynomials

Poles, zeros, crossovers and bandwidths all come from polynomial roots, so
the root finder carries most of the numerical weight (`roots.js`).

1. Leading and trailing zero coefficients are stripped (roots at the
   origin are counted exactly, not found numerically).
2. The polynomial is scaled so its roots have modulus near 1.
3. Aberth-Ehrlich iteration refines all roots at once, starting from
   circles whose radii come from the Newton polygon of the coefficients.
4. Each approximation gets an inclusion disk. A connected group of k disks
   holds exactly k roots. A group of several approximations is a repeated
   or tightly clustered root: it is replaced by its mean (far better
   conditioned than the members) and polished with Newton steps on the
   matching derivative.
5. Results are exactly conjugate symmetric: real roots have `im === 0` and
   complex roots come in exact pairs.

A root of multiplicity m is found to roughly machine precision when it is
isolated, and to about eps^(1/m) relative error from the raw iteration,
which the cluster step then improves. See [accuracy.md](accuracy.md).

## Representations

| form | fields | notes |
| --- | --- | --- |
| transfer function | `num`, `den` | coefficients or an expression such as `"(s + 1)^2 (s + 10)"` |
| zeros, poles, gain | `zeros`, `poles`, `gain` | roots as numbers or `[re, im]` pairs; G = k prod(s - z) / prod(s - p) |
| state space | `A`, `B`, `C`, `D` | x' = A x + B u, y = C x + D u |

Conversions (`convert.js`):

- Transfer function to state space uses the controllable canonical form by
  default, or the observable form on request. A proper transfer function
  is split into its strictly proper part and the direct term D.
- State space to transfer function uses
  det(sI - A + B C) = det(sI - A) (1 + C (sI - A)^-1 B), so the numerator is
  charpoly(A - B C) - charpoly(A) + D charpoly(A). Both characteristic
  polynomials come from balanced Hessenberg forms, and numerator terms that
  cancel to rounding level are dropped.
- `minreal` cancels pole and zero pairs closer than a tolerance and keeps
  the gain.

## Interconnections

`connect.js` builds series (G2 G1), parallel (G1 + G2) and feedback
(G / (1 + G H) for negative feedback, G / (1 - G H) for positive).
Transfer functions combine by polynomial algebra with no automatic
cancellation, so the order of the result is the sum of the orders. If
either side is in state space, both are converted and the result is state
space. Both sides must share a sample time; a static gain adopts the other.

## Discretization

`c2d(sys, ts, {method, prewarp})` in `discretize.js`:

| method | substitution | property |
| --- | --- | --- |
| `zoh` | exact | exact for inputs held constant between samples |
| `tustin` | s = c (z - 1) / (z + 1), c = 2 / ts | maps the left half plane onto the unit disk |
| `tustin` with `prewarp` w | c = w / tan(w ts / 2) | discrete and continuous responses agree exactly at w |
| `forward` | s = (z - 1) / ts | forward Euler |
| `backward` | s = (z - 1) / (ts z) | backward Euler |

Zero-order hold comes from one matrix exponential:

    expm([[A, B], [0, 0]] ts) = [[Ad, Bd], [0, I]]

The exponential uses scaling and squaring with a degree 13 Pade
approximant and the norm-based choice of degree and scaling from Higham
(2005) (`matrix.js`). Transfer functions go through a state-space
realization and come back as transfer functions.

Substitutions on transfer functions are exact rational maps: with
s = (a z + b) / (c z + d), a polynomial of degree n in s becomes a polynomial
in z after multiplying through by (c z + d)^n.

## Time responses

Continuous systems are converted to state space and advanced with the
exact zero-order-hold transition over each output interval (`response.js`):

    x[k+1] = Ad x[k] + Bd u[k]

For a step input that is exact at every sample, however coarse the grid.
Impulse responses use the free response from x(0+) = B. Discrete systems
are stepped sample by sample.

When no final time is given, it is 7 time constants of the slowest pole
and at least two periods of the slowest oscillation, rounded up to 1, 2 or
5 times a power of ten. Discrete systems get at least 20 samples. A system
with a pole on or past the stability boundary gets 10 divided by its
fastest pole magnitude, which shows the growth without overflowing.

### Step metrics

All relative to the output change dy = final - initial (`metrics.js`):

| metric | definition |
| --- | --- |
| rise time | from the first crossing of initial + 10% dy to the first crossing of initial + 90% dy (limits configurable) |
| peak, peak time | largest excursion in the direction of dy and its time |
| overshoot | (peak - final) / abs(dy) in percent, 0 when the peak stays below the final value |
| undershoot | largest excursion against dy before the rise, in percent |
| settling time | time after which abs(y - final) stays within 2% of abs(dy) (band configurable) |
| steady state | the DC gain times the step amplitude, not the last sample |

For continuous systems the crossing times and the peak are refined between
samples with the exact response, to near machine precision. Discrete
systems only have samples, so their crossing times are sample instants
(see [accuracy.md](accuracy.md)).

## Frequency response

`freq.js` evaluates G(j w), or G(e^(j w ts)) for discrete systems up to the
Nyquist frequency pi / ts.

The default grid spans one decade below the slowest pole or zero to one
decade above the fastest, rounded to decades, with extra points packed
around lightly damped poles and zeros so narrow peaks and notches are
resolved.

Phase comes from the factored form: the sum of the angles of (x - zero)
minus the sum of the angles of (x - pole), each angle taken on a branch that
is continuous along the frequency axis. The phase is therefore unwrapped by
construction and does not depend on how fine the grid is. A factor on the
imaginary axis or the unit circle gives the true 180 degree jump at its
frequency. A negative gain adds -180 degrees.

Peak gain is found on the grid and refined between neighbouring points by a
golden-section search in log frequency.

### Margins

Crossovers are roots of polynomials, not grid searches, so none can be
missed between grid points (`margins.js`). With L = N / D:

- gain crossovers solve |N(j w)|^2 - |D(j w)|^2 = 0, a polynomial in x = w^2;
- phase crossovers solve Im(N(j w) D(-j w)) = 0 with Re L(j w) < 0, an odd
  polynomial in w, so a polynomial in x after dividing by w.

The gain margin is 1 / |L| at a phase crossover; the reported one is the
one closest to 0 dB. The phase margin is 180 + angle L at a gain
crossover; the reported one is the smallest. A phase crossover at w = 0 (a
loop whose DC gain is negative) is reported at 0 rad/s.

Discrete loops are mapped to the w-plane with z = (1 + v) / (1 - v). On the
unit circle v = j tan(w ts / 2), so the same polynomial equations apply,
each root maps back to w = 2 atan(v) / ts, and the Nyquist frequency is
v = infinity.

Bandwidth is the first frequency where |G| falls to 1 / sqrt(2) of its DC
value (-3.0103 dB), again found as a polynomial root. It is NaN when the DC
gain is zero or infinite.

### Nyquist criterion

`encirclements(L)` follows 1 + L around the Nyquist contour and counts its
winding around the origin, clockwise positive, by adaptive subdivision of
the path. The continuous contour runs up the imaginary axis and closes
with a large semicircle; poles on the axis are passed on the right. The
discrete contour is the unit circle; poles on it are passed outside. With P
open-loop poles outside the stable region, the closed loop has Z = N + P.

## Steady-state errors

For the loop transfer function L, the system type is the number of poles
at s = 0 (z = 1) left after cancelling common factors there. The error
constants are

| constant | continuous | discrete |
| --- | --- | --- |
| Kp | lim L(s), s -> 0 | lim L(z), z -> 1 |
| Kv | lim s L(s) | lim (z - 1) L(z) / ts |
| Ka | lim s^2 L(s) | lim (z - 1)^2 L(z) / ts^2 |

and the errors of the loop error signal to a unit step, ramp and parabola
are 1 / (1 + Kp), 1 / Kv and 1 / Ka. These describe e = r - y inside the
loop; a prefilter changes the reference, not these numbers.

## PID controllers

Three forms, all with a first-order filter on the derivative (`pid.js`):

    parallel   C = kp + ki / s + kd s / (tf s + 1)
    standard   C = kp (1 + 1 / (ti s) + td s / (tf s + 1)),           tf = td / n
    series     C = kc (ti s + 1)(td s + 1) / (ti s (tf s + 1)),       tf = td / n

The parallel gains are the canonical form. Standard to parallel is
kp = kp, ki = kp / ti, kd = kp td. Series to parallel is
kp = kc (1 + td / ti), ki = kc / ti, kd = kc td; going back needs the real
roots of kc^2 - kp kc + kd ki = 0, so the series form exists only when the
PID zeros are real. Conversions are exact up to rounding.

Setpoint weights b and c shape the response to the reference without
changing the loop:

    u = kp (b r - y) + ki int(r - y) + kd d/dt (c r - y)

So the controller has a feedback path C_y (all weights 1, acting on y) and
a reference path C_r (kp b, ki, kd c, acting on r).

A sampled PID discretizes the integrator and the filtered derivative
separately. With `T` the sample time:

| method | integrator ki / s | substitution |
| --- | --- | --- |
| forward | ki T / (z - 1) | s = (z - 1) / T |
| backward | ki T z / (z - 1) | s = (z - 1) / (T z) |
| tustin | ki T (z + 1) / (2 (z - 1)) | s = 2 (z - 1) / (T (z + 1)) |

The derivative kd s / (tf s + 1) takes the same substitutions. A forward
Euler derivative needs tf > 0 and is unstable for T > 2 tf.

## The loop

    r --> [F] --> rf --(+)--> [C] --> u --> [limits] --> plant input
                        ^ -                                   |
                        |                                     v
                       ym <-- [H] <---- y <----------------- [P]

- Loop transfer function: L = C P H (with H = 1 when there is no sensor).
- Closed loop from reference to output: T = F C_r P / (1 + L).
- Positive feedback (`"feedback": "positive"`) is handled by negating L, so
  1 + L is always the characteristic expression.

T is formed directly as N_Cr N_P D_H / (D_L + N_L) when the controller's
reference and feedback paths share a denominator and the sensor
denominator divides out exactly. That gives the closed loop with no
spurious pole and zero pairs. Otherwise the full product is formed and
cancelled numerically.

### Sampled loops

With `loop.sampleTime` set, the controller runs at that sample time:

- the plant (and plant with sensor) is discretized with zero-order hold,
  which is exact for a held command;
- a PID controller uses the integrator and derivative methods from
  `loop.pidMethods` (backward Euler for both by default);
- any other continuous controller is discretized with
  `loop.discretization` (Tustin by default);
- a discrete plant must have the same sample time as the loop.

L and T are then discrete, and margins and Bode plots run up to the
Nyquist frequency.

## Closed-loop simulation

`sim.js` runs the loop in the time domain with the sampled controller, the
actuator limits and optional disturbances:

    r --> [prefilter F] --> rf --(+)--> [controller C] --> u --> [limits] --> us
                                ^ -/+                                        |
                                |                          input disturbance d
                                |                                            v
                           ym <-- [sensor H] <-- y <--(+)-- [plant P] <---- us + d
                                                      ^
                                           output disturbance do

- The controller runs at the loop sample time Tc and its command is held
  until the next sample.
- Plant, sensor and prefilter are continuous and advance with their exact
  zero-order-hold transitions over an internal step h = Tc / substeps, so
  between samples the only approximation is that references and
  disturbances are held over each internal step.
- With no sample time the controller is emulated at the internal step with
  the Tustin method, which approaches the continuous loop as h shrinks.
- At each sample the measurement is taken just before the new command is
  applied.
- Limits clip the command that reaches the plant. The controller does not
  see the clipped value, so its integral action keeps accumulating while
  the command sits at a limit.

Metrics of the simulated output use the same definitions as step metrics,
on the simulated samples with linear interpolation between them.
