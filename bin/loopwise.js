#!/usr/bin/env node
// Entry point for the loopwise command line.
import { main } from '../src/node/cli.js';

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (err) => {
    process.stderr.write(`loopwise: internal error: ${err && err.stack ? err.stack : err}\n`);
    process.exitCode = 1;
  },
);
