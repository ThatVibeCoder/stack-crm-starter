// For the tests that run `npm start` for real. They are in several files because each file gets 90 seconds in all.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after } from 'node:test';
import { cleanEnv, portIsFree } from '../scripts/lib.mjs';

export const folder = mkdtempSync(join(tmpdir(), 'client-board-start-'));
const runs = [];
after(async () => {
  await Promise.all(runs.map((run) => run.stop())); // a test that failed can leave its app running, and then the file never ends
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
});

// Runs a start script until it prints `until`, or ends. stop() ends it the way Control and C does.
export async function start(script, until, env) {
  const child = spawn(process.execPath, [script], { env: cleanEnv({ NO_OPEN: '1', ...env }), stdio: ['ignore', 'pipe', 'pipe'] });
  const ended = new Promise((resolve) => child.once('close', resolve));
  const run = { output: '', stop: async (how = 'SIGTERM') => { child.kill(how); await ended; } };
  runs.push(run);
  await Promise.race([ended.then((status) => { run.status = status; }), new Promise((resolve) => {
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => { run.output += data; if (until.test(run.output)) resolve(); });
  })]);
  return run;
}

// A port for `npm start`, with the 19 after it that it may try next. The computer gives any program that asks a port from 32768 up
// (49152 on a Mac or Windows), so one from there can be gone before the app opens. These are below that. And the port just before
// them stays taken until this file's tests end, so no other test file gets the same ones.
export async function freePort() {
  for (let mark = 20_000; mark < 32_000; mark += 25) {
    const held = createServer().unref();
    const got = await new Promise((resolve) => held.once('error', () => resolve(false)).listen(mark, '127.0.0.1', () => resolve(true)));
    if (got && await portIsFree(mark + 1)) return mark + 1;
    if (got) held.close();
  }
  throw new Error('No free port from 20000 to 32000.');
}
