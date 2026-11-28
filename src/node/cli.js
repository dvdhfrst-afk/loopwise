// The loopwise command line.

import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { loadProject, ProjectError, validateProject, LOOP_TARGETS } from '../project.js';
import { runAnalysis, runProject } from '../analyze.js';
import { textReport, resultToCsv, summaryRows, systemLine } from '../report.js';
import { stringifyResult } from '../jsonout.js';
import { parseCoefficients } from '../expr.js';
import { describe as describeSystem, toSS, toTF } from '../convert.js';
import { c2d, METHODS } from '../discretize.js';
import { Pid } from '../pid.js';
import { fmt, fmtData, fmtFixed, textTable } from '../format.js';
import { bode as bodeData, logspace } from '../freq.js';
import { readProjectFile } from './files.js';
import { startServer } from './server.js';
import { VERSION } from '../version.js';

export const EXIT = { ok: 0, error: 1, usage: 2, requirements: 3 };

class UsageError extends Error {}

const INLINE = {
  num: { type: 'string' },
  den: { type: 'string' },
  ts: { type: 'string' },
};

const COMMANDS = {
  analyze: {
    summary: 'run every analysis in a project and check its requirements',
    usage: 'loopwise analyze <project.json> [--format text|json] [--only ID ...] [--out FILE]',
    options: {
      format: { type: 'string', default: 'text' },
      only: { type: 'string', multiple: true },
      out: { type: 'string' },
    },
    help: [
      'Prints a report of every analysis listed in the project (or a default set',
      'when it lists none) and a pass or FAIL line for each requirement.',
      'Exit status is 3 when a requirement fails or an analysis errors.',
    ],
    run: cmdAnalyze,
  },
  step: {
    summary: 'step or impulse response of a loop target or system',
    usage: 'loopwise step <project.json> [--of TARGET] [--t-final T] [--points N] [--amplitude A] [--impulse] [--format text|csv|json] [--out FILE]',
    options: {
      of: { type: 'string' },
      't-final': { type: 'string' },
      points: { type: 'string' },
      amplitude: { type: 'string' },
      impulse: { type: 'boolean', default: false },
      format: { type: 'string', default: 'text' },
      out: { type: 'string' },
      ...INLINE,
    },
    help: [
      'TARGET is one of plant, controller, sensor, prefilter, open, closed (the',
      'default when the project has a loop), or the name of any system.',
      'Continuous responses are exact at every sample (exact discretization).',
    ],
    run: cmdStep,
  },
  bode: {
    summary: 'Bode magnitude and phase of a loop target or system',
    usage: 'loopwise bode <project.json> [--of TARGET] [--w-min W] [--w-max W] [--points N] [--hz] [--format text|csv|json] [--out FILE]',
    options: {
      of: { type: 'string' },
      'w-min': { type: 'string' },
      'w-max': { type: 'string' },
      points: { type: 'string' },
      hz: { type: 'boolean', default: false },
      format: { type: 'string', default: 'text' },
      out: { type: 'string' },
      ...INLINE,
    },
    help: [
      'Frequencies are in rad/s; --hz labels the CSV frequency column in Hz instead.',
      'Phase is unwrapped and given in degrees. The default target is open (the loop',
      'transfer function) when the project has a loop.',
    ],
    run: cmdBode,
  },
  margins: {
    summary: 'gain and phase margins with their crossover frequencies',
    usage: 'loopwise margins <project.json> [--of TARGET] [--all] [--format text|json]',
    options: {
      of: { type: 'string' },
      all: { type: 'boolean', default: false },
      format: { type: 'string', default: 'text' },
      ...INLINE,
    },
    help: [
      'Margins of the loop transfer function L = C P H by default. The reported gain',
      'margin is the one closest to 0 dB and the phase margin the smallest; --all',
      'lists every crossover.',
    ],
    run: cmdMargins,
  },
  simulate: {
    summary: 'closed-loop simulation with the sampled controller and actuator limits',
    usage: 'loopwise simulate <project.json> [--t-final T] [--dt H] [--amplitude A] [--reference step|ramp|sine] [--limits=MIN,MAX | --no-limits] [--format text|csv|json] [--out FILE]',
    options: {
      't-final': { type: 'string' },
      dt: { type: 'string' },
      substeps: { type: 'string' },
      reference: { type: 'string' },
      amplitude: { type: 'string' },
      slope: { type: 'string' },
      frequency: { type: 'string' },
      disturbance: { type: 'string' },
      'disturbance-time': { type: 'string' },
      limits: { type: 'string' },
      'no-limits': { type: 'boolean', default: false },
      id: { type: 'string' },
      format: { type: 'string', default: 'text' },
      out: { type: 'string' },
    },
    help: [
      'Uses the first simulate analysis in the project (or --id) for defaults, then',
      'applies the options given here. --disturbance adds a step of that size at the',
      'plant input at --disturbance-time seconds. --frequency is in rad/s. Write limits',
      'with an equals sign when MIN is negative: --limits=-12,12.',
    ],
    run: cmdSimulate,
  },
  convert: {
    summary: 'show a system as a transfer function, zeros-poles-gain or state space',
    usage: 'loopwise convert <project.json> (--system NAME | --of TARGET) [--to tf|zpk|ss] [--form controllable|observable] [--c2d zoh|tustin|forward|backward --ts T [--prewarp W]] [--pid parallel|standard|series] [--format text|json]',
    options: {
      system: { type: 'string' },
      of: { type: 'string' },
      to: { type: 'string', default: 'tf' },
      form: { type: 'string' },
      c2d: { type: 'string' },
      ts: { type: 'string' },
      prewarp: { type: 'string' },
      pid: { type: 'string' },
      format: { type: 'string', default: 'text' },
      num: { type: 'string' },
      den: { type: 'string' },
    },
    help: [
      '--c2d discretizes a continuous system with the given method and sample time',
      '(for an inline --num/--den system, --ts is the sample time of the conversion).',
      '--pid rewrites a PID system in another form.',
    ],
    run: cmdConvert,
  },
  validate: {
    summary: 'check a project file and list every problem',
    usage: 'loopwise validate <project.json> [--format text|json]',
    options: { format: { type: 'string', default: 'text' } },
    help: ['Exit status is 2 when the project has errors. Warnings do not fail.'],
    run: cmdValidate,
  },
  serve: {
    summary: 'start the web UI and JSON API on 127.0.0.1',
    usage: 'loopwise serve [--port N] [--dir FOLDER]',
    options: {
      port: { type: 'string', default: '8730' },
      dir: { type: 'string', default: 'examples' },
    },
    help: [
      'Serves the UI at http://127.0.0.1:PORT/ and the API under /api. Projects are',
      'listed from and saved to FOLDER (default: examples). Port 0 picks a free port.',
    ],
    run: cmdServe,
  },
};

function mainHelp() {
  const w = Math.max(...Object.keys(COMMANDS).map((k) => k.length));
  return [
    `loopwise ${VERSION}: design and check feedback control loops`,
    '',
    'Usage: loopwise <command> [options]',
    '',
    'Commands:',
    ...Object.entries(COMMANDS).map(([k, c]) => `  ${k.padEnd(w)}  ${c.summary}`),
    `  ${'help'.padEnd(w)}  show help for a command`,
    '',
    'step, bode, margins and convert also take a system on the command line',
    'instead of a project file: --num "10" --den "(s + 1)^2 (s + 5)" [--ts 0.01]',
    '',
    'Run "loopwise help <command>" for the options of a command.',
  ].join('\n');
}

function commandHelp(name) {
  const c = COMMANDS[name];
  return [`Usage: ${c.usage}`, '', `${c.summary[0].toUpperCase()}${c.summary.slice(1)}.`, '', ...c.help].join('\n');
}

/**
 * Run the command line. Returns the exit status; output goes to the given
 * streams so tests can capture it.
 */
export async function main(argv, io = { out: process.stdout, err: process.stderr }) {
  const write = (s) => io.out.write(s.endsWith('\n') ? s : s + '\n');
  const warn = (s) => io.err.write(s.endsWith('\n') ? s : s + '\n');
  const [cmd, ...rest] = argv;
  if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h') {
    const topic = rest[0];
    if (topic && COMMANDS[topic]) write(commandHelp(topic));
    else if (topic) {
      warn(`unknown command "${topic}"`);
      write(mainHelp());
      return EXIT.usage;
    } else write(mainHelp());
    return EXIT.ok;
  }
  if (cmd === '--version' || cmd === 'version') {
    write(VERSION);
    return EXIT.ok;
  }
  const spec = COMMANDS[cmd];
  if (!spec) {
    warn(`unknown command "${cmd}"\n`);
    warn(mainHelp());
    return EXIT.usage;
  }
  if (rest.includes('--help') || rest.includes('-h')) {
    write(commandHelp(cmd));
    return EXIT.ok;
  }
  let parsed;
  try {
    parsed = parseArgs({ args: rest, options: spec.options, allowPositionals: true, strict: true });
  } catch (err) {
    warn(`loopwise ${cmd}: ${err.message.replace(/^.*?: /, '')}`);
    warn(`Usage: ${spec.usage}`);
    return EXIT.usage;
  }
  try {
    return (await spec.run(parsed.values, parsed.positionals, { write, warn, io })) ?? EXIT.ok;
  } catch (err) {
    if (err instanceof ProjectError) {
      warn(err.message);
      return EXIT.usage;
    }
    if (err instanceof UsageError || err.code === 'USAGE') {
      warn(`loopwise ${cmd}: ${err.message}`);
      return EXIT.usage;
    }
    if (err instanceof RangeError || err instanceof TypeError || err.name === 'ExpressionError') {
      warn(`loopwise ${cmd}: ${err.message}`);
      return EXIT.error;
    }
    throw err;
  }
}

// ------------------------------------------------------------------ helpers

function numberOpt(v, name, { positive = false, integer = false } = {}) {
  if (v === undefined) return undefined;
  const x = Number(v);
  if (v.trim() === '' || !Number.isFinite(x)) throw new UsageError(`--${name} must be a number (got "${v}")`);
  if (positive && !(x > 0)) throw new UsageError(`--${name} must be greater than zero`);
  if (integer && !Number.isInteger(x)) throw new UsageError(`--${name} must be a whole number`);
  return x;
}

function formatOpt(v, allowed) {
  if (!allowed.includes(v)) throw new UsageError(`--format must be one of ${allowed.join(', ')} (got "${v}")`);
  return v;
}

/** Load the project named on the command line, or build one from --num/--den. */
function projectFrom(values, positionals, { inlineName = 'sys' } = {}) {
  if (values.num !== undefined || values.den !== undefined) {
    if (positionals.length) throw new UsageError('give either a project file or --num/--den, not both');
    if (values.num === undefined || values.den === undefined) throw new UsageError('an inline system needs both --num and --den');
    const ts = values.ts !== undefined && values.c2d === undefined ? numberOpt(values.ts, 'ts', { positive: true }) : undefined;
    const variable = ts ? 'z' : 's';
    const spec = { type: 'tf', num: parseCoefficients(values.num, { variable }), den: parseCoefficients(values.den, { variable }) };
    if (ts) spec.ts = ts;
    return { project: loadProject({ name: 'command line system', systems: { [inlineName]: spec } }), inline: inlineName };
  }
  if (positionals.length === 0) throw new UsageError('missing the project file (or an inline --num/--den system)');
  if (positionals.length > 1) throw new UsageError(`unexpected extra argument "${positionals[1]}"`);
  const obj = readProjectFile(positionals[0]);
  return { project: loadProject(obj, positionals[0]), inline: null };
}

function targetOf(values, project, inline, fallback) {
  if (inline) {
    if (values.of && values.of !== inline) throw new UsageError('--of does not apply to an inline system');
    return inline;
  }
  const of = values.of ?? (project.loop ? fallback : Object.keys(project.raw.systems)[0]);
  if (!LOOP_TARGETS.includes(of) && !project.systems.has(of)) {
    throw new UsageError(`unknown target "${of}" (use ${LOOP_TARGETS.join(', ')} or a system: ${[...project.systems.keys()].join(', ')})`);
  }
  if (LOOP_TARGETS.includes(of) && !project.loop) throw new UsageError(`"${of}" needs a project with a loop section`);
  return of;
}

function emit(text, values, ctx) {
  if (values.out) {
    fs.writeFileSync(values.out, text, 'utf8');
    ctx.warn(`wrote ${values.out}`);
  } else ctx.write(text);
}

function resultText(res) {
  const rows = summaryRows(res);
  const lw = Math.max(...rows.map((r) => r[0].length));
  const lines = [];
  if (res.system) lines.push(`${res.system.text}${res.system.ts > 0 ? `   [discrete, ts ${fmt(res.system.ts)} s]` : ''}`);
  for (const [k, v] of rows) lines.push(`${k.padEnd(lw)}  ${v}`);
  for (const w of res.warnings ?? []) lines.push(`note: ${w}`);
  return lines.join('\n') + '\n';
}

function failIfError(res) {
  if (!res.ok) throw new RangeError(res.error);
  return res;
}

// ----------------------------------------------------------------- commands

function cmdAnalyze(values, positionals, ctx) {
  const format = formatOpt(values.format, ['text', 'json']);
  if (positionals.length !== 1) throw new UsageError(positionals.length ? 'give one project file' : 'missing the project file');
  const obj = readProjectFile(positionals[0]);
  const project = loadProject(obj, positionals[0]);
  const run = runProject(project, { only: values.only });
  const text = format === 'json' ? stringifyResult(run) + '\n' : textReport(project, run);
  emit(text, values, ctx);
  return run.passed ? EXIT.ok : EXIT.requirements;
}

function cmdStep(values, positionals, ctx) {
  const format = formatOpt(values.format, ['text', 'csv', 'json']);
  const { project, inline } = projectFrom(values, positionals);
  const of = targetOf(values, project, inline, 'closed');
  const a = {
    type: values.impulse ? 'impulse' : 'step',
    id: values.impulse ? 'impulse' : 'step',
    of,
    tFinal: numberOpt(values['t-final'], 't-final', { positive: true }),
    points: numberOpt(values.points, 'points', { positive: true, integer: true }),
    amplitude: numberOpt(values.amplitude, 'amplitude'),
  };
  const res = failIfError(runAnalysis(project, a));
  if (format === 'csv') emit(resultToCsv(res), values, ctx);
  else if (format === 'json') emit(stringifyResult(res) + '\n', values, ctx);
  else emit(resultText(res), values, ctx);
}

function cmdBode(values, positionals, ctx) {
  const format = formatOpt(values.format, ['text', 'csv', 'json']);
  const { project, inline } = projectFrom(values, positionals);
  const of = targetOf(values, project, inline, 'open');
  const a = {
    type: 'bode',
    id: 'bode',
    of,
    wMin: numberOpt(values['w-min'], 'w-min', { positive: true }),
    wMax: numberOpt(values['w-max'], 'w-max', { positive: true }),
    points: numberOpt(values.points, 'points', { positive: true, integer: true }),
  };
  const res = failIfError(runAnalysis(project, a));
  if (format === 'csv') return emit(resultToCsv(res, { hz: values.hz }), values, ctx);
  if (format === 'json') return emit(stringifyResult(res) + '\n', values, ctx);
  // Text: summary plus a short table on a coarse logarithmic grid.
  const sys = project.target(of);
  const w = res.data.w;
  const lo = Math.log10(w[0]);
  const hi = Math.log10(w[w.length - 1]);
  const coarse = logspace(lo, hi, Math.min(13, Math.max(2, Math.round((hi - lo) * 3) + 1)));
  const b = bodeData(sys, { w: coarse });
  const freqCol = values.hz ? 'f (Hz)' : 'w (rad/s)';
  const rows = Array.from(coarse, (x, i) => [fmt(values.hz ? x / (2 * Math.PI) : x, 5), fmtFixed(b.magDb[i], 3), fmtFixed(b.phase[i], 3)]);
  emit(resultText(res) + '\n' + textTable([freqCol, 'mag (dB)', 'phase (deg)'], rows) + '\n', values, ctx);
}

function cmdMargins(values, positionals, ctx) {
  const format = formatOpt(values.format, ['text', 'json']);
  const { project, inline } = projectFrom(values, positionals);
  const of = targetOf(values, project, inline, 'open');
  const res = failIfError(runAnalysis(project, { type: 'margins', id: 'margins', of }));
  if (format === 'json') return emit(stringifyResult(res) + '\n', values, ctx);
  const s = res.summary;
  const lines = [res.system.text + (res.system.ts > 0 ? `   [discrete, ts ${fmt(res.system.ts)} s]` : '')];
  lines.push(`gain margin   ${fmt(s.gainMargin, 6)} (${fmtFixed(s.gainMarginDb, 3)} dB) at ${fmt(s.phaseCrossover, 6)} rad/s`);
  lines.push(`phase margin  ${fmtFixed(s.phaseMargin, 3)} deg at ${fmt(s.gainCrossover, 6)} rad/s`);
  lines.push(`closed loop   ${s.closedLoopStable ? 'stable' : 'UNSTABLE'}`);
  if (values.all) {
    lines.push('');
    const rows = [];
    for (const g of s.gainMargins) rows.push(['phase crossover', fmt(g.w, 6), `${fmtFixed(g.marginDb, 3)} dB`]);
    for (const p of s.phaseMargins) rows.push(['gain crossover', fmt(p.w, 6), `${fmtFixed(p.margin, 3)} deg`]);
    lines.push(rows.length ? textTable(['crossing', 'w (rad/s)', 'margin'], rows, { align: ['l', 'r', 'r'] }) : 'no crossovers');
  }
  for (const w of res.warnings) lines.push(`note: ${w}`);
  emit(lines.join('\n') + '\n', values, ctx);
}

function cmdSimulate(values, positionals, ctx) {
  const format = formatOpt(values.format, ['text', 'csv', 'json']);
  if (positionals.length !== 1) throw new UsageError(positionals.length ? 'give one project file' : 'missing the project file');
  const project = loadProject(readProjectFile(positionals[0]), positionals[0]);
  if (!project.loop) throw new UsageError('simulate needs a project with a loop section');
  const base = values.id
    ? project.analyses.find((a) => a.id === values.id && a.type === 'simulate')
    : project.analyses.find((a) => a.type === 'simulate');
  if (values.id && !base) throw new UsageError(`no simulate analysis with id "${values.id}"`);
  const a = { ...(base ?? {}), type: 'simulate', id: base?.id ?? 'simulate' };
  const tf = numberOpt(values['t-final'], 't-final', { positive: true });
  if (tf !== undefined) a.tFinal = tf;
  const dt = numberOpt(values.dt, 'dt', { positive: true });
  if (dt !== undefined) a.dt = dt;
  const sub = numberOpt(values.substeps, 'substeps', { positive: true, integer: true });
  if (sub !== undefined) a.substeps = sub;
  if (values.reference || values.amplitude || values.slope || values.frequency) {
    const kind = values.reference ?? (a.reference?.kind || 'step');
    if (!['step', 'ramp', 'sine'].includes(kind)) throw new UsageError('--reference must be step, ramp or sine');
    const ref = { kind };
    if (kind === 'ramp') ref.slope = numberOpt(values.slope, 'slope') ?? 1;
    else ref.amplitude = numberOpt(values.amplitude, 'amplitude') ?? 1;
    if (kind === 'sine') ref.frequency = numberOpt(values.frequency, 'frequency', { positive: true }) ?? 1;
    a.reference = ref;
  }
  if (values.disturbance !== undefined) {
    a.inputDisturbance = {
      kind: 'step',
      amplitude: numberOpt(values.disturbance, 'disturbance'),
      start: numberOpt(values['disturbance-time'], 'disturbance-time') ?? 0,
    };
  }
  if (values['no-limits'] && values.limits) throw new UsageError('give --limits or --no-limits, not both');
  if (values['no-limits']) a.limits = null;
  else if (values.limits) {
    const parts = values.limits.split(',').map((x) => Number(x.trim()));
    if (parts.length !== 2 || !parts.every(Number.isFinite) || !(parts[0] < parts[1])) {
      throw new UsageError('--limits must be MIN,MAX with MIN < MAX, for example --limits=-12,12');
    }
    a.limits = { min: parts[0], max: parts[1] };
  }
  const res = failIfError(runAnalysis(project, a));
  if (format === 'csv') emit(resultToCsv(res), values, ctx);
  else if (format === 'json') emit(stringifyResult(res) + '\n', values, ctx);
  else emit(resultText({ ...res, system: null }), values, ctx);
}

function cmdConvert(values, positionals, ctx) {
  const format = formatOpt(values.format, ['text', 'json']);
  const to = values.to;
  if (!['tf', 'zpk', 'ss'].includes(to)) throw new UsageError('--to must be tf, zpk or ss');
  if (values.form && !['controllable', 'observable'].includes(values.form)) throw new UsageError('--form must be controllable or observable');
  const { project, inline } = projectFrom(values, positionals);
  let name;
  let sys;
  if (inline) {
    name = inline;
    sys = project.system(inline);
  } else if (values.system) {
    if (values.of) throw new UsageError('give --system or --of, not both');
    if (!project.systems.has(values.system)) throw new UsageError(`no system named "${values.system}" (systems: ${[...project.systems.keys()].join(', ')})`);
    name = values.system;
    sys = project.system(values.system);
  } else if (values.of) {
    name = targetOf(values, project, null, 'open');
    sys = project.target(name);
  } else throw new UsageError('say which system to convert with --system NAME or --of TARGET');

  if (values.pid) {
    if (!(sys instanceof Pid)) throw new UsageError(`"${name}" is not a PID system`);
    const out = { type: 'pid', ...sys.toForm(values.pid) };
    if (format === 'json') return emit(stringifyResult(out) + '\n', values, ctx);
    const lines = Object.entries(out).map(([k, v]) => `${k.padEnd(4)}  ${typeof v === 'number' ? fmt(v, 10) : v === null ? 'none' : v}`);
    return emit(lines.join('\n') + '\n', values, ctx);
  }
  if (sys instanceof Pid) sys = sys.toTF();
  if (values.c2d) {
    if (!METHODS.includes(values.c2d)) throw new UsageError(`--c2d must be one of ${METHODS.join(', ')}`);
    const ts = numberOpt(values.ts, 'ts', { positive: true });
    if (ts === undefined) throw new UsageError('--c2d needs --ts');
    sys = c2d(sys, ts, { method: values.c2d, prewarp: numberOpt(values.prewarp, 'prewarp', { positive: true }) });
  } else if (values.prewarp) throw new UsageError('--prewarp goes with --c2d tustin');
  if (to === 'ss' && values.form) sys = toSS(toTF(sys), { form: values.form });
  const out = describeSystem(sys, to);
  if (format === 'json') return emit(stringifyResult(out) + '\n', values, ctx);
  emit(convertText(out, sys) + '\n', values, ctx);
}

function convertText(out, sys) {
  const tsLine = out.ts ? `ts = ${fmtData(out.ts)} s` : 'continuous';
  if (out.type === 'tf') return [`num = [${out.num.map(fmtData).join(', ')}]`, `den = [${out.den.map(fmtData).join(', ')}]`, tsLine, '', systemLine(sys)].join('\n');
  if (out.type === 'zpk') {
    const show = (r) => (Array.isArray(r) ? `${fmtData(r[0])} ${r[1] < 0 ? '-' : '+'} ${fmtData(Math.abs(r[1]))}j` : fmtData(r));
    return [`zeros: ${out.zeros.length ? out.zeros.map(show).join(', ') : 'none'}`, `poles: ${out.poles.length ? out.poles.map(show).join(', ') : 'none'}`, `gain:  ${fmtData(out.gain)}`, tsLine].join('\n');
  }
  const mat = (name, X) => `${name} =\n` + (X.length && X[0].length ? X.map((r) => '  ' + r.map((v) => fmtData(v).padStart(14)).join(' ')).join('\n') : '  (empty)');
  return [mat('A', out.A), mat('B', out.B), mat('C', out.C), mat('D', out.D), tsLine].join('\n');
}

function cmdValidate(values, positionals, ctx) {
  const format = formatOpt(values.format, ['text', 'json']);
  if (positionals.length !== 1) throw new UsageError(positionals.length ? 'give one project file' : 'missing the project file');
  const obj = readProjectFile(positionals[0]);
  let { errors, warnings } = validateProject(obj);
  if (errors.length === 0) {
    try {
      loadProject(obj);
    } catch (err) {
      if (err instanceof ProjectError) errors = err.errors;
      else throw err;
    }
  }
  if (format === 'json') {
    ctx.write(stringifyResult({ valid: errors.length === 0, errors, warnings }));
  } else {
    for (const e of errors) ctx.write(`error: ${e.path ? e.path + ': ' : ''}${e.message}`);
    for (const w of warnings) ctx.write(`warning: ${w.path ? w.path + ': ' : ''}${w.message}`);
    ctx.write(errors.length ? `${positionals[0]}: ${errors.length} error(s)` : `${positionals[0]}: valid${warnings.length ? ` with ${warnings.length} warning(s)` : ''}`);
  }
  return errors.length ? EXIT.usage : EXIT.ok;
}

async function cmdServe(values, positionals, ctx) {
  if (positionals.length) throw new UsageError(`unexpected argument "${positionals[0]}"`);
  const port = numberOpt(values.port, 'port', { integer: true });
  if (port < 0 || port > 65535) throw new UsageError('--port must be from 0 to 65535');
  if (!fs.existsSync(values.dir) || !fs.statSync(values.dir).isDirectory()) throw new UsageError(`project folder "${values.dir}" does not exist`);
  const { url, close } = await startServer({ port, dir: values.dir });
  ctx.write(`loopwise UI at ${url} (projects in ${values.dir}); press Ctrl+C to stop`);
  await new Promise((resolve) => {
    const stop = () => {
      close().then(resolve);
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  });
  return EXIT.ok;
}
