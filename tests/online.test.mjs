// Publishing, with a stand-in for Cloudflare's tool. Nothing here goes online.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { after, before, beforeEach, test } from 'node:test';
import { ROOT, cleanEnv, hideAddresses } from '../scripts/lib.mjs';
import { newDatabase } from './helpers.mjs';

const folder = mkdtempSync(join(tmpdir(), 'client-board-online-'));
const signedIn = join(folder, 'signed-in');
const log = join(folder, 'log.txt');
let database;
before(async () => {
  database = await newDatabase('practice', true);
  for (const name of ['scripts', 'src', 'migrations', 'package.json', 'wrangler.jsonc']) cpSync(`${ROOT}${name}`, join(folder, name), { recursive: true });
  mkdirSync(join(folder, 'node_modules', 'wrangler', 'bin'), { recursive: true });
  for (const name of readdirSync(`${ROOT}node_modules`).filter((one) => one.startsWith('pg') || ['postgres-array', 'postgres-bytea', 'postgres-date', 'postgres-interval', 'xtend', 'split2'].includes(one))) {
    symlinkSync(`${ROOT}node_modules/${name}`, join(folder, 'node_modules', name), 'junction');
  }
  // It keeps "signed in" as a file, writes down each command, and can be told to fail one or to never sign out.
  writeFileSync(join(folder, 'node_modules', 'wrangler', 'bin', 'wrangler.js'), `
    const fs = require('node:fs');
    const [, , ...args] = process.argv;
    const state = ${JSON.stringify(signedIn)};
    fs.appendFileSync(${JSON.stringify(log)}, args.join(' ') + '\\n');
    if (process.env.FAIL && args.join(' ').startsWith(process.env.FAIL)) {
      console.error('[ERROR] No luck with ' + (args[0] === 'secret' ? fs.readFileSync(0, 'utf8') : args[0]));
      process.exit(1);
    }
    if (args[0] === 'whoami') process.exit(fs.existsSync(state) ? 0 : 1);
    if (args[0] === 'login') fs.writeFileSync(state, '');
    if (args[0] === 'logout' && !process.env.STUCK) fs.rmSync(state, { force: true });
    if (['secret', 'deploy'].includes(args[0]) && !fs.existsSync(state)) process.exit(1);
    if (args[0] === 'deploy') console.log('https://made-up.workers.dev');`);
  writeFileSync(join(folder, 'no-internet.mjs'), 'globalThis.fetch = async () => new Response("", { status: 401 });');
});
after(async () => { await database.close(); rmSync(folder, { recursive: true, force: true }); });
beforeEach(() => { for (const file of [signedIn, log]) rmSync(file, { force: true }); });

async function online(args, env = {}) {
  const { CLOUDFLARE_API_TOKEN: _a, CLOUDFLARE_API_KEY: _b, CLAUDECODE: _c, CODEX_THREAD_ID: _d, ...clean } = cleanEnv();
  const child = spawn(process.execPath, ['--import', pathToFileURL(join(folder, 'no-internet.mjs')).href, 'scripts/online.mjs', ...args], {
    cwd: folder, stdio: ['ignore', 'pipe', 'pipe'], env: { ...clean, PRACTICE_DATABASE_URL: database.url, WAIT_MS: '1', ...env } });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => { output += data; });
  const status = await new Promise((resolve) => child.once('close', resolve));
  return { status, output, commands: existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((line) => line.split(' ')[0]) : [] };
}

test('publishing signs in, and always signs out again', async () => {
  const fresh = await online(['practice', 'deploy']);
  assert.equal(fresh.status, 0, fresh.output);
  assert.deepEqual(fresh.commands, ['whoami', 'login', 'secret', 'deploy', 'logout', 'whoami']);
  assert.match(fresh.output, /Signed out of Cloudflare/);

  rmSync(log);
  writeFileSync(signedIn, ''); // someone signed in earlier
  assert.deepEqual((await online(['practice', 'deploy'])).commands, ['whoami', 'secret', 'deploy', 'logout', 'whoami']);
  assert.ok(!existsSync(signedIn));

  for (const step of ['login', 'secret', 'deploy']) {
    const failed = await online(['practice', 'deploy'], { FAIL: step });
    assert.equal(failed.status, 1, step);
    assert.ok(failed.commands.includes('logout') && !existsSync(signedIn), `signed out after ${step} failed`);
  }
});

test('if it cannot sign out it says so, and fails', async () => {
  const { status, output } = await online(['practice', 'deploy'], { STUCK: '1' });
  assert.equal(status, 1);
  assert.match(output, /STILL signed in/);
});

test('a database address is never printed or kept, even when something fails', async () => {
  const { output } = await online(['practice', 'deploy'], { FAIL: 'secret' });
  const kept = readFileSync(join(folder, '.tmp', 'last-error.txt'), 'utf8');
  for (const text of [output, kept, readFileSync(log, 'utf8')]) assert.ok(!text.includes(database.url), text);
  assert.match(kept, /address hidden/, 'the stand-in did print it, so this test means something');
  assert.equal(hideAddresses("at 'postgresql://me:p@ss@db.example.com/x?y=1' now"), "at '(database address hidden)' now");
});

test('a saved key, an address in the command, and an agent on the real copy are all stopped', async () => {
  assert.match((await online(['practice', 'deploy'], { CLOUDFLARE_API_TOKEN: 'made-up' })).output, /key saved in its settings/);
  const typed = await online(['practice', 'load', 'postgresql://me:secret-word@db.example.com/x']);
  assert.match(typed.output, /Never put a database address in a command/);
  assert.doesNotMatch(typed.output, /secret-word/);
  assert.match((await online(['practice', 'db'], { REAL_DATABASE_URL: database.url })).output, /Never put a database address/);
  for (const agent of ['CLAUDECODE', 'CODEX_THREAD_ID']) assert.match((await online(['real', 'deploy'], { [agent]: '1' })).output, /An agent is running this/);
  assert.ok(!existsSync(log), 'Cloudflare was never asked');
});
