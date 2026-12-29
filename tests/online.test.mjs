// Publishing, with a stand-in for Cloudflare's tool. Nothing here goes online.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createServer as createLockedServer } from 'node:https';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { after, before, beforeEach, test } from 'node:test';
import { ROOT, WRANGLER, cleanEnv, hideAddresses, neverShow } from '../scripts/lib.mjs';
import { openDoor } from '../scripts/one-at-a-time.mjs';
import { newDatabase } from './helpers.mjs';
import { certificate } from './locked-database.mjs';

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
    const state = process.env.CLIENT_BOARD_SIGN_IN + '/.wrangler/config/default.toml';
    note(args.join(' '));
    if (process.env.FAIL && args.join(' ').startsWith(process.env.FAIL)) {
      console.error('[ERROR] No luck with ' + (args[0] === 'secret' ? fs.readFileSync(0, 'utf8') : args[0]));
      process.exit(1);
    }
    if (process.env.SLOW && args[0] === 'secret') Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5000);
    if (process.env.REAL_TOOL) {
      if (['login', 'whoami', 'logout'].includes(args[0])) process.exit(real('inherit', ...args, ...(args[0] === 'login' ? ['--callback-host', '127.0.0.1', '--callback-port', process.env.BACK_TO] : [])).status);
      if (process.env.DROP) { // the connection goes away in the middle of this step
        require('node:child_process').spawnSync(process.execPath, ['-e', 'fetch(process.env.DROP).catch(() => {})']);
        console.error('[ERROR] fetch failed');
        process.exit(1);
      }
      note('used ' + JSON.parse(real('pipe', 'auth', 'token', '--json').stdout).token);
    } else {
      if (args[0] === 'whoami') { if (!fs.existsSync(state)) process.exit(1); console.log('{"accounts":[{"id":"1","name":"One"}]}'); }
      if (args[0] === 'login') { fs.mkdirSync(require('node:path').dirname(state), { recursive: true }); fs.writeFileSync(state, ''); }
      if (args[0] === 'logout') fs.rmSync(state, { force: true });
      if (['secret', 'deploy'].includes(args[0]) && !fs.existsSync(state)) process.exit(1);
    }
    if (args[0] === 'deploy') console.log('https://made-up.workers.dev');`);
  writeFileSync(join(folder, 'no-internet.mjs'), `const real = fetch;
    globalThis.fetch = async (_, options) => (process.env.VISIT ? real(process.env.VISIT, options) : new Response('', { status: 401 }));`);
});
after(async () => { await database.close(); rmSync(folder, { recursive: true, force: true }); });
beforeEach(() => rmSync(log, { force: true }));

async function online(args, env = {}, watch = () => {}, options = {}) {
  const { CLOUDFLARE_API_TOKEN: _a, CLOUDFLARE_API_KEY: _b, CLAUDECODE: _c, CODEX_THREAD_ID: _d, ...clean } = cleanEnv();
  const child = spawn(process.execPath, ['--import', pathToFileURL(join(folder, 'no-internet.mjs')).href, 'scripts/online.mjs', ...args], {
    cwd: folder, stdio: ['ignore', 'pipe', 'pipe'], env: { ...clean, PRACTICE_DATABASE_URL: database.url, WAIT_MS: '1', NO_OPEN: '1', TMPDIR: temporary, TEMP: temporary, TMP: temporary, ...env }, ...options });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => { output += data; watch(output, child); });
  const status = await new Promise((resolve) => child.once('close', resolve));
  return { status, output, commands: existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((line) => line.split(' ')[0]) : [] };
}

test('publishing signs in, and always leaves no sign-in behind', async () => {
  const fresh = await online(['practice', 'deploy']);
  assert.equal(fresh.status, 0, fresh.output);
  assert.deepEqual(fresh.commands, ['whoami', 'login', 'whoami', 'secret', 'deploy', 'logout']);
  assert.match(fresh.output, /was deleted from this computer, and Cloudflare was told to cancel it/);
  assert.deepEqual(leftBehind(), []);
  for (const step of ['login', 'secret', 'deploy', 'logout']) {
    rmSync(log);
    const failed = await online(['practice', 'deploy'], { FAIL: step });
    assert.equal(failed.status, step === 'logout' ? 0 : 1, step);
    // With no sign-in finished, there is nothing to cancel.
    assert.equal(failed.commands.at(-1), step === 'login' ? 'login' : 'logout', step);
    if (step === 'login') assert.doesNotMatch(failed.output, /was told|could NOT be told/);
    if (step === 'logout') assert.match(failed.output, /deleted from this computer, but Cloudflare could NOT be told/);
    assert.deepEqual(leftBehind(), [], step);
  }
});

// Starts a publish and does `act` to it while it is saving the address.
async function interrupted(act, options) {
  let running;
  const publish = online(['practice', 'deploy'], { SLOW: '1' }, (_, child) => { running = child; }, options);
  while (!existsSync(log) || !readFileSync(log, 'utf8').includes('secret')) await new Promise((resolve) => setTimeout(resolve, 50));
  act(running);
  return publish;
}

test('the window is closed in the middle: the sign-in is cancelled and gone', async () => {
  // Closing a window tells everything in it to stop. Windows has no such message, and ends the program outright instead.
  if (process.platform === 'win32') return;
  const { commands } = await interrupted((child) => process.kill(-child.pid, 'SIGHUP'), { detached: true });
  assert.equal(commands.at(-1), 'logout');
  assert.deepEqual(leftBehind(), []);
});

test('killed outright, it can\'t clean up, so the next command does, but never while a publish is still going', async () => {
  await interrupted((child) => child.kill('SIGKILL'));
  const [left] = leftBehind();
  assert.ok(existsSync(join(temporary, left, '.wrangler', 'config', 'default.toml')), 'the sign-in is still there, so this test means something');
  const door = await openDoor();
  const going = `client-board-sign-in-${door.note}`;
  mkdirSync(join(temporary, going));
  rmSync(log);
  const next = await online(['practice', 'db']); // any online command, not only publishing
  assert.equal(next.status, 0, next.output);
  assert.deepEqual(next.commands, ['logout'], 'cancelled at Cloudflare too');
  assert.match(next.output, /An earlier publish was cut off/);
  assert.deepEqual(leftBehind(), [going]);
  door.close();
  rmSync(join(temporary, going), { recursive: true });
});

// The real tool, with a stand-in for Cloudflare itself. It gives out one sign-in, and writes down everything it is sent.
async function withRealTool(home, extra = () => ({})) {
  const heard = [];
  const cloudflare = createServer(async (request, response) => {
    let body = '';
    for await (const data of request) body += data;
    heard.push(`${request.url} ${request.headers.authorization ?? ''} ${body}`);
    if (request.url === '/drop') { cloudflare.close(); cloudflare.closeAllConnections(); return; }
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
  // Its own port for the way back, so another run on this computer can't get in the way.
  const free = createServer();
  const port = await new Promise((resolve) => free.listen(0, '127.0.0.1', () => { const { port: found } = free.address(); free.close(() => resolve(found)); }));
  const env = { REAL_TOOL: '1', BACK_TO: String(port), HOME: home, USERPROFILE: home, APPDATA: join(home, 'roaming'), LOCALAPPDATA: join(home, 'local'), XDG_CONFIG_HOME: join(home, 'xdg'), XDG_CACHE_HOME: join(folder, 'cache'),
    WRANGLER_AUTH_URL: `${at}/auth`, WRANGLER_TOKEN_URL: `${at}/token`, WRANGLER_REVOKE_URL: `${at}/revoke`, CLOUDFLARE_API_BASE_URL: `${at}/api`, ...extra(at) };
  let allowed = false;
  const result = await online(['practice', 'deploy'], env, (soFar) => {
    const link = new RegExp(`(${at}/auth\\?\\S+)\\s`).exec(soFar)?.[1];
    if (!link || allowed) return;
    allowed = true; // the click on Allow: the browser goes back to the tool with a code
    const { redirect_uri: usual, state } = Object.fromEntries(new URL(link).searchParams);
    const back = `http://127.0.0.1:${port}${new URL(usual).pathname}?code=yes&state=${state}`;
    // The tool prints the link just before it starts listening, so the first knock can be too early.
    const click = (tries) => fetch(back, { redirect: 'manual' }).catch(() => tries && setTimeout(click, 100, tries - 1));
    click(100);
  });
  if (cloudflare.listening) await new Promise((resolve) => { cloudflare.close(resolve); cloudflare.closeAllConnections(); });
  return { ...result, heard };
}
const ours = () => leftBehind().filter((name) => name.startsWith('client-board'));

test("with Cloudflare's real tool: the person's own sign-in is never used or changed", async () => {
  // The person's own sign-in, in every place the tool may keep it.
  const home = join(folder, 'home');
  const own = `oauth_token = "their-own"\nrefresh_token = "their-own-refresh"\nexpiration_time = "2020-01-01T00:00:00.000Z"\n`;
  const places = ['.wrangler', 'Library/Preferences/.wrangler', '.config/.wrangler', 'xdg/.wrangler', 'roaming/xdg.config/.wrangler'].map((place) => join(home, place, 'config', 'default.toml'));
  for (const place of places) { mkdirSync(dirname(place), { recursive: true }); writeFileSync(place, own); }
  const files = () => readdirSync(home, { recursive: true }).sort();
  const was = files();

  const { status, output, heard } = await withRealTool(home);
  assert.equal(status, 0, output);
  const commands = readFileSync(log, 'utf8');
  assert.equal(commands.match(/used publish-only$/gm)?.length, 2, 'both publishing steps used the new sign-in');
  assert.ok(heard.some((line) => line.startsWith('/revoke') && line.includes('publish-only-refresh')), 'it was cancelled at Cloudflare');
  assert.doesNotMatch(heard.join('\n') + commands + output, /their-own/, 'their own was never sent or shown');
  for (const place of places) assert.equal(readFileSync(place, 'utf8'), own, place);
  assert.deepEqual(files(), was, 'nothing was added to their folders');
  assert.deepEqual(ours(), []);
  assert.match(output, /also has its own Cloudflare sign-in/);
});

test("with Cloudflare's real tool: the connection drops in the middle, and it doesn't pretend it signed out", async () => {
  const home = join(folder, 'empty-home');
  mkdirSync(home);
  const { status, output, heard } = await withRealTool(home, (at) => ({ DROP: `${at}/drop` }));
  assert.equal(status, 1);
  assert.ok(heard.some((line) => line.startsWith('/token')) && heard.at(-1).startsWith('/drop'), 'it was signed in, and then cut off');
  const kept = [home, temporary].flatMap((place) => readdirSync(place, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => join(one.parentPath, one.name)));
  assert.deepEqual(kept.filter((file) => readFileSync(file, 'utf8').includes('publish-only')), [], `no sign-in is left on this computer\n${output}`);
  assert.deepEqual(ours(), []);
  assert.doesNotMatch(output, /signed out|was told/i);
  assert.match(output, /deleted from this computer, but Cloudflare could NOT be told to cancel it/);
});

test('a database address is never printed or kept, even when something fails', async () => {
  const { output } = await online(['practice', 'deploy'], { FAIL: 'secret' });
  const kept = readFileSync(join(folder, '.tmp', 'last-error.txt'), 'utf8');
  for (const text of [output, kept, readFileSync(log, 'utf8')]) assert.ok(!text.includes(database.url), text);
  assert.match(kept, /address hidden/, 'the stand-in did print it, so this test means something');
  assert.equal(hideAddresses("at 'postgresql://me:p@ss@db.example.com/x?y=1' now"), "at '(database address hidden)' now");
  neverShow('postgresql://olive:p%40ss@db.example.com/shop');
  assert.equal(hideAddresses('user "olive" p@ss p%40ss at db.example.com, database "shop"'), 'user "(hidden)" (hidden) (hidden) at (hidden), database "(hidden)"');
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

test("a setting on the computer, or in a .env file, can't turn off the check that it's really Cloudflare", async () => {
  // Says it's Cloudflare, but nobody trusted signed for it. `knocks` counts who came by, `heard` who went on to tell it something.
  const own = certificate({ of: 'Made-up Cloudflare', by: certificate({ of: 'Made-up Signer' }), host: 'localhost' });
  const seen = { knocks: 0, heard: 0 };
  const impostor = createLockedServer({ key: own.key.export({ type: 'pkcs8', format: 'pem' }), cert: own.text }, (_, response) => {
    seen.heard++;
    response.setHeader('content-type', 'application/json');
    response.end('{"success":true,"errors":[],"messages":[],"result":[]}');
  });
  impostor.on('connection', () => { seen.knocks++; });
  await new Promise((resolve) => impostor.listen(0, '127.0.0.1', resolve));
  const at = `https://127.0.0.1:${impostor.address().port}`;
  const during = async (act) => { Object.assign(seen, { knocks: 0, heard: 0 }); await act(); return { ...seen }; };
  // The real tool, asked who is signed in.
  const tool = (env) => during(() => new Promise((resolve) => {
    spawn(process.execPath, [WRANGLER, 'whoami', '--json'], { cwd: folder, stdio: 'ignore', env: { ...env, CLOUDFLARE_API_TOKEN: 'made-up', CLOUDFLARE_API_BASE_URL: `${at}/api` } }).once('close', resolve);
  }));
  const refused = ({ knocks, heard }, where) => { assert.ok(knocks, `${where}: it did try`); assert.equal(heard, 0, `${where}: it was told nothing`); };

  const name = 'NODE_TLS_REJECT_UNAUTHORIZED';
  const was = process.env[name];
  const keep = join(folder, '.env');
  try {
    process.env[name] = '0';
    assert.ok((await tool({ ...cleanEnv(), [name]: '0' })).heard, 'with the setting passed on it is told, so this test means something');
    refused(await tool(cleanEnv()), 'the setting');
    assert.equal(cleanEnv({ [name]: '0' })[name], '1', "a script can't turn it off either");
    delete process.env[name];
    writeFileSync(keep, `${name}=0\n`);
    const { [name]: _, ...leftOut } = cleanEnv();
    assert.ok((await tool(leftOut)).heard, 'the .env file counts when the setting is only left out');
    refused(await tool(cleanEnv()), 'the .env file');
    rmSync(keep);
    // The script's own look at the published app, as a signed-out visitor.
    let publish;
    refused(await during(async () => { publish = await online(['practice', 'deploy'], { [name]: '0', VISIT: at }); }), 'the signed-out check');
    assert.match(publish.output, /the signed-out check has NOT been done/);
  } finally {
    if (was === undefined) delete process.env[name]; else process.env[name] = was;
    rmSync(keep, { force: true });
    impostor.close(); impostor.closeAllConnections();
  }
});

test('an address in the command, and an agent on the real copy are all stopped', async () => {
  const typed = await online(['practice', 'load', 'postgresql://me:secret-word@db.example.com/x']);
  assert.match(typed.output, /Never put a database address in a command/);
  assert.doesNotMatch(typed.output, /secret-word/);
  assert.match((await online(['practice', 'db'], { REAL_DATABASE_URL: database.url })).output, /Never put a database address/);
  for (const agent of ['CLAUDECODE', 'CODEX_THREAD_ID']) assert.match((await online(['real', 'deploy'], { [agent]: '1' })).output, /An agent is running this/);
  assert.ok(!existsSync(log), 'Cloudflare was never asked');
});
