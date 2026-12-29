// For the tests that run `npm start` for real. They are in several files because each file gets 90 seconds in all.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after } from 'node:test';
import { cleanEnv } from '../scripts/lib.mjs';

export const folder = mkdtempSync(join(tmpdir(), 'client-board-start-'));
after(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5 }));

// Runs a start script until it prints `until`, or ends. stop() ends it the way Control and C does.
export async function start(script, until, env) {
  const child = spawn(process.execPath, [script], { env: cleanEnv({ NO_OPEN: '1', ...env }), stdio: ['ignore', 'pipe', 'pipe'] });
  const ended = new Promise((resolve) => child.once('close', resolve));
  const run = { output: '', stop: async (how = 'SIGTERM') => { child.kill(how); await ended; } };
  await Promise.race([ended.then((status) => { run.status = status; }), new Promise((resolve) => {
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => { run.output += data; if (until.test(run.output)) resolve(); });
  })]);
  return run;
}

export async function freePort() {
  const free = createServer();
  return new Promise((resolve) => free.listen(0, '127.0.0.1', () => { const { port } = free.address(); free.close(() => resolve(port)); }));
}
