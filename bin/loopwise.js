#!/usr/bin/env node
// Entry point for the loopwise command line.
import { main } from '../src/node/cli.js';

// Output piped into a command that stops reading early (head, a pager)
// closes the pipe; that is not an error worth a stack trace.
process.stdout.on('error', (err) => {
  if (err.code === 'EPIPE') process.exit(0);
  throw err;
});

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (err) => {
    process.stderr.write(`loopwise: internal error: ${err && err.stack ? err.stack : err}\n`);
    process.exitCode = 1;
  },
);
