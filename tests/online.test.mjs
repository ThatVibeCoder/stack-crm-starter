// Publishing, with a stand-in for Cloudflare's tool. Nothing here goes online.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { after, before, beforeEach, test } from 'node:test';
import { ROOT, WRANGLER, cleanEnv, hideAddresses, neverShow } from '../scripts/lib.mjs';
import { newDatabase } from './helpers.mjs';

const folder = mkdtempSync(join(tmpdir(), 'client-board-online-'));
const temporary = join(folder, 'temporary'); // where the sign-in's own folder is made
const leftBehind = () => readdirSync(temporary);
const log = join(folder, 'log.txt');
let database;
before(async () => {
  database = await newDatabase('practice', true);
  for (const name of ['scripts', 'src', 'migrations', 'package.json', 'wrangler.jsonc']) cpSync(`${ROOT}${name}`, join(folder, name), { recursive: true });
  mkdirSync(temporary);
  mkdirSync(join(folder, 'node_modules', 'wrangler', 'bin'), { recursive: true });
  for (const name of readdirSync(`${ROOT}node_modules`).filter((one) => one.startsWith('pg') || ['postgres-array', 'postgres-bytea', 'postgres-date', 'postgres-interval', 'xtend', 'split2'].includes(one))) {
    symlinkSync(`${ROOT}node_modules/${name}`, join(folder, 'node_modules', name), 'junction');
  }
  // It keeps "signed in" as a file in the folder it was given, writes down each command, and can be told to fail one.
  // With REAL_TOOL, signing in and out is done by the real one, and it writes down which sign-in publishing would use.
  writeFileSync(join(folder, 'node_modules', 'wrangler', 'bin', 'wrangler.js'), `
    const fs = require('node:fs');
    const [, , ...args] = process.argv;
    const real = (stdio, ...more) => require('node:child_process').spawnSync(process.execPath, [...process.execArgv, ${JSON.stringify(WRANGLER)}, ...more], { stdio, encoding: 'utf8' });
    const note = (line) => fs.appendFileSync(${JSON.stringify(log)}, line + '\\n');
    const state = process.env.CLIENT_BOARD_SIGN_IN + '/.wrangler/signed-in';
    note(args.join(' '));
    if (process.env.FAIL && args.join(' ').startsWith(process.env.FAIL)) {
      console.error('[ERROR] No luck with ' + (args[0] === 'secret' ? fs.readFileSync(0, 'utf8') : args[0]));
      process.exit(1);
    }
    if (process.env.REAL_TOOL) {
      if (['login', 'whoami', 'logout'].includes(args[0])) process.exit(real('inherit', ...args, ...(args[0] === 'login' ? ['--callback-host', '127.0.0.1', '--callback-port', process.env.BACK_TO] : [])).status);
      note('used ' + JSON.parse(real('pipe', 'auth', 'token', '--json').stdout).token);
    } else {
      if (args[0] === 'whoami') { if (!fs.existsSync(state)) process.exit(1); console.log('{"accounts":[{"id":"1","name":"One"}]}'); }
      if (args[0] === 'login') fs.writeFileSync(state, '');
      if (args[0] === 'logout') fs.rmSync(state, { force: true });
      if (['secret', 'deploy'].includes(args[0]) && !fs.existsSync(state)) process.exit(1);
    }
    if (args[0] === 'deploy') console.log('https://made-up.workers.dev');`);
  writeFileSync(join(folder, 'no-internet.mjs'), 'globalThis.fetch = async () => new Response("", { status: 401 });');
});
after(async () => { await database.close(); rmSync(folder, { recursive: true, force: true }); });
beforeEach(() => rmSync(log, { force: true }));

async function online(args, env = {}, watch = () => {}) {
  const { CLOUDFLARE_API_TOKEN: _a, CLOUDFLARE_API_KEY: _b, CLAUDECODE: _c, CODEX_THREAD_ID: _d, ...clean } = cleanEnv();
  const child = spawn(process.execPath, ['--import', pathToFileURL(join(folder, 'no-internet.mjs')).href, 'scripts/online.mjs', ...args], {
    cwd: folder, stdio: ['ignore', 'pipe', 'pipe'], env: { ...clean, PRACTICE_DATABASE_URL: database.url, WAIT_MS: '1', NO_OPEN: '1', TMPDIR: temporary, TEMP: temporary, TMP: temporary, ...env } });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => { output += data; watch(output); });
  const status = await new Promise((resolve) => child.once('close', resolve));
  return { status, output, commands: existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((line) => line.split(' ')[0]) : [] };
}

test('publishing signs in, and always leaves no sign-in behind', async () => {
  const fresh = await online(['practice', 'deploy']);
  assert.equal(fresh.status, 0, fresh.output);
  assert.deepEqual(fresh.commands, ['whoami', 'login', 'whoami', 'secret', 'deploy', 'logout']);
  assert.match(fresh.output, /sign-in for this publish is gone/);
  assert.deepEqual(leftBehind(), []);
  for (const step of ['login', 'secret', 'deploy', 'logout']) {
    rmSync(log);
    const failed = await online(['practice', 'deploy'], { FAIL: step });
    assert.equal(failed.status, step === 'logout' ? 0 : 1, step);
    assert.equal(failed.commands.at(-1), 'logout', step);
    assert.deepEqual(leftBehind(), [], step);
  }
});

test('a sign-in left by a publish that was killed is cleared by the next one, but not one still running', async () => {
  const dead = spawnSync(process.execPath, ['-e', '']).pid;
  for (const id of [dead, process.pid]) mkdirSync(join(temporary, `client-board-sign-in-${id}-abc`, '.wrangler'), { recursive: true });
  const { commands } = await online(['practice', 'deploy']);
  assert.equal(commands[0], 'logout', 'cancelled at Cloudflare too, not only deleted');
  assert.deepEqual(leftBehind(), [`client-board-sign-in-${process.pid}-abc`]);
  rmSync(join(temporary, leftBehind()[0]), { recursive: true });
});

test("with Cloudflare's real tool: the person's own sign-in is never used or changed", async () => {
  // A stand-in for Cloudflare itself. It gives out one sign-in, and writes down everything it is sent.
  const heard = [];
  const cloudflare = createServer(async (request, response) => {
    let body = '';
    for await (const data of request) body += data;
    heard.push(`${request.url} ${request.headers.authorization ?? ''} ${body}`);
    const page = (result) => ({ success: true, errors: [], messages: [], result, result_info: { page: 1, per_page: 50, count: 1, total_count: 1, total_pages: 1 } });
    const answers = {
      '/token': { access_token: 'publish-only', refresh_token: 'publish-only-refresh', expires_in: 3600, scope: 'account:read user:read', token_type: 'bearer' },
      '/revoke': {}, '/api/user': page({ id: 'u', email: 'olive@example.com' }), '/api/accounts': page([{ id: 'a'.repeat(32), name: 'Olive' }]),
      '/api/memberships': page([{ id: 'm', account: { id: 'a'.repeat(32), name: 'Olive' }, roles: [] }]),
    };
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify(answers[request.url.split('?')[0]] ?? page({})));
  });
  await new Promise((resolve) => cloudflare.listen(0, '127.0.0.1', resolve));
  const at = `http://127.0.0.1:${cloudflare.address().port}`;

  // The person's own sign-in, in every place the tool may keep it.
  const home = join(folder, 'home');
  const own = `oauth_token = "their-own"\nrefresh_token = "their-own-refresh"\nexpiration_time = "2020-01-01T00:00:00.000Z"\n`;
  const places = ['.wrangler', 'Library/Preferences/.wrangler', '.config/.wrangler', 'xdg/.wrangler', 'roaming/xdg.config/.wrangler'].map((place) => join(home, place, 'config', 'default.toml'));
  for (const place of places) { mkdirSync(dirname(place), { recursive: true }); writeFileSync(place, own); }
  const files = () => readdirSync(home, { recursive: true }).sort();
  const was = files();

  // Its own port for the way back, so another run on this computer can't get in the way.
  const free = createServer();
  const port = await new Promise((resolve) => free.listen(0, '127.0.0.1', () => { const { port: found } = free.address(); free.close(() => resolve(found)); }));
  const env = { REAL_TOOL: '1', BACK_TO: String(port), HOME: home, USERPROFILE: home, APPDATA: join(home, 'roaming'), LOCALAPPDATA: join(home, 'local'), XDG_CONFIG_HOME: join(home, 'xdg'), XDG_CACHE_HOME: join(folder, 'cache'),
    WRANGLER_AUTH_URL: `${at}/auth`, WRANGLER_TOKEN_URL: `${at}/token`, WRANGLER_REVOKE_URL: `${at}/revoke`, CLOUDFLARE_API_BASE_URL: `${at}/api` };
  let allowed = false;
  const { status, output } = await online(['practice', 'deploy'], env, (soFar) => {
    const link = new RegExp(`(${at}/auth\\?\\S+)\\s`).exec(soFar)?.[1];
    if (!link || allowed) return;
    allowed = true; // the click on Allow: the browser goes back to the tool with a code
    const { redirect_uri: usual, state } = Object.fromEntries(new URL(link).searchParams);
    const back = `http://127.0.0.1:${port}${new URL(usual).pathname}?code=yes&state=${state}`;
    // The tool prints the link just before it starts listening, so the first knock can be too early.
    const click = (tries) => fetch(back, { redirect: 'manual' }).catch(() => tries && setTimeout(click, 100, tries - 1));
    click(100);
  });
  await new Promise((resolve) => cloudflare.close(resolve));

  assert.equal(status, 0, output);
  const commands = readFileSync(log, 'utf8');
  assert.equal(commands.match(/used publish-only$/gm)?.length, 2, 'both publishing steps used the new sign-in');
  assert.ok(heard.some((line) => line.startsWith('/revoke') && line.includes('publish-only-refresh')), 'it was cancelled at Cloudflare');
  assert.doesNotMatch(heard.join('\n') + commands + output, /their-own/, 'their own was never sent or shown');
  for (const place of places) assert.equal(readFileSync(place, 'utf8'), own, place);
  assert.deepEqual(files(), was, 'nothing was added to their folders');
  assert.deepEqual(leftBehind().filter((name) => name.startsWith('client-board')), []);
  assert.match(output, /also has its own Cloudflare sign-in/);
});

test('a database address is never printed or kept, even when something fails', async () => {
  const { output } = await online(['practice', 'deploy'], { FAIL: 'secret' });
  const kept = readFileSync(join(folder, '.tmp', 'last-error.txt'), 'utf8');
  for (const text of [output, kept, readFileSync(log, 'utf8')]) assert.ok(!text.includes(database.url), text);
  assert.match(kept, /address hidden/, 'the stand-in did print it, so this test means something');
  assert.equal(hideAddresses("at 'postgresql://me:p@ss@db.example.com/x?y=1' now"), "at '(database address hidden)' now");
  neverShow('postgresql://olive:p%40ss@db.example.com/x');
  assert.equal(hideAddresses('user "olive" p@ss p%40ss at db.example.com'), 'user "(hidden)" (hidden) (hidden) at (hidden)');
});

test('a Cloudflare key saved on the computer stops it, in the settings or in a .env file', async () => {
  // The real tool reads both. Asked who is signed in, it answers from the key, so nothing has to reach Cloudflare.
  const cloudflare = createServer((_, response) => { response.setHeader('content-type', 'application/json'); response.end('{"success":true,"errors":[],"messages":[],"result":[]}'); });
  await new Promise((resolve) => cloudflare.listen(0, '127.0.0.1', resolve));
  const env = { REAL_TOOL: '1', CLOUDFLARE_API_BASE_URL: `http://127.0.0.1:${cloudflare.address().port}/api` };
  const keep = join(folder, '.env');
  try {
    assert.match((await online(['practice', 'deploy'], { ...env, CLOUDFLARE_API_TOKEN: 'made-up' })).output, /key saved in its settings or in a \.env file/);
    writeFileSync(keep, 'CLOUDFLARE_API_TOKEN=made-up\n');
    const { output, commands } = await online(['practice', 'deploy'], env);
    assert.match(output, /key saved in its settings or in a \.env file/);
    assert.ok(!commands.includes('deploy'));
  } finally { rmSync(keep, { force: true }); await new Promise((resolve) => cloudflare.close(resolve)); }
});

test('an address in the command, and an agent on the real copy are all stopped', async () => {
  const typed = await online(['practice', 'load', 'postgresql://me:secret-word@db.example.com/x']);
  assert.match(typed.output, /Never put a database address in a command/);
  assert.doesNotMatch(typed.output, /secret-word/);
  assert.match((await online(['practice', 'db'], { REAL_DATABASE_URL: database.url })).output, /Never put a database address/);
  for (const agent of ['CLAUDECODE', 'CODEX_THREAD_ID']) assert.match((await online(['real', 'deploy'], { [agent]: '1' })).output, /An agent is running this/);
  assert.ok(!existsSync(log), 'Cloudflare was never asked');
});
