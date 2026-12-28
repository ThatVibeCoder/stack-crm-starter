// Publishing, with a stand-in for Cloudflare's tool. Nothing here goes online.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { after, before, beforeEach, test } from 'node:test';
import { ROOT, WRANGLER, cleanEnv, hideAddresses, neverShow } from '../scripts/lib.mjs';
import { openDoor } from '../scripts/one-at-a-time.mjs';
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
    const state = process.env.CLIENT_BOARD_SIGN_IN + '/.wrangler/config/default.toml';
    note(args.join(' '));
    if (process.env.FAIL && args.join(' ').startsWith(process.env.FAIL)) {
      console.error('[ERROR] No luck with ' + (args[0] === 'secret' ? fs.readFileSync(0, 'utf8') : args[0]));
      process.exit(1);
    }
    if (process.env.SLOW && args[0] === 'secret') Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5000);
    if (process.env.REAL_TOOL) {
      if (['login', 'whoami', 'logout'].includes(args[0]) || args[1] === 'list') process.exit(real('inherit', ...args, ...(args[0] === 'login' ? ['--callback-host', '127.0.0.1', '--callback-port', process.env.BACK_TO] : [])).status);
      if (process.env.DROP) { // the connection goes away in the middle of this step
        require('node:child_process').spawnSync(process.execPath, ['-e', 'fetch(process.env.DROP).catch(() => {})']);
        console.error('[ERROR] fetch failed');
        process.exit(1);
      }
      note('used ' + JSON.parse(real('pipe', 'auth', 'token', '--json').stdout).token);
    } else {
      if (args[0] === 'whoami') { if (!fs.existsSync(state)) process.exit(1); console.log('{"accounts":[{"id":"1","name":"One"}]}'); }
      if (args[0] === 'login') { fs.mkdirSync(require('node:path').dirname(state), { recursive: true }); fs.writeFileSync(state, ''); }
      if (args[0] === 'logout') { fs.rmSync(state, { force: true }); require('node:diagnostics_channel').channel('undici:request:headers').publish({ request: { path: '/oauth2/revoke' }, response: { statusCode: 200 } }); }
      if (['secret', 'deploy'].includes(args[0]) && !fs.existsSync(state)) process.exit(1);
    }
    if (args[1] === 'list') {
      if (process.env.NO_APP) { console.error('[ERROR] Worker "client-board-practice" (env: practice) not found.'); process.exit(1); }
      console.log(process.env.NO_ADDRESS ? '[]' : '[{"name":"DATABASE_URL","type":"secret_text"}]');
    }
    if (args[0] === 'deploy') console.log('https://made-up.workers.dev');`);
  writeFileSync(join(folder, 'no-internet.mjs'), 'globalThis.fetch = async () => new Response("", { status: 401 });');
});
after(async () => { await database.close(); rmSync(folder, { recursive: true, force: true }); });
beforeEach(() => { rmSync(log, { force: true }); rmSync(join(folder, '.online'), { recursive: true, force: true }); });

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
    if (step === 'login') assert.doesNotMatch(failed.output, /was told|did not confirm/);
    if (step === 'logout') assert.match(failed.output, /deleted from this computer, but Cloudflare did not confirm/);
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
async function withRealTool(home, extra = () => ({}), secrets = undefined, revoke = 200) {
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
    if (request.url.split('?')[0].endsWith('/scripts/client-board-practice/secrets')) {
      if (!secrets) response.statusCode = 404;
      answers[request.url.split('?')[0]] = secrets ? page(secrets) : { success: false, errors: [{ code: 10007, message: 'This Worker does not exist on your account.' }], messages: [], result: null };
    }
    if (request.url === '/revoke') response.statusCode = revoke;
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
  assert.match(output, /and Cloudflare was told to cancel it/);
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
  assert.match(output, /deleted from this computer, but Cloudflare did not confirm that it is cancelled/);
});

test("with Cloudflare's real tool: Cloudflare answers the cancel with an error, so it doesn't say it was cancelled", async () => {
  const home = join(folder, 'refused-home');
  mkdirSync(home);
  const { status, output, heard } = await withRealTool(home, undefined, undefined, 500);
  assert.equal(status, 0, output);
  assert.ok(heard.some((line) => line.startsWith('/revoke')));
  assert.match(output, /deleted from this computer, but Cloudflare did not confirm that it is cancelled/);
  assert.doesNotMatch(output, /was told/);
  assert.deepEqual(ours(), []);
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

test('an address in the command, and an agent on the real copy are all stopped', async () => {
  const typed = await online(['practice', 'load', 'postgresql://me:secret-word@db.example.com/x']);
  assert.match(typed.output, /Never put a database address in a command/);
  assert.doesNotMatch(typed.output, /secret-word/);
  assert.match((await online(['practice', 'db'], { REAL_DATABASE_URL: database.url })).output, /Never put a database address/);
  for (const agent of ['CLAUDECODE', 'CODEX_THREAD_ID']) {
    // Practice too: it is the same Cloudflare account, so its sign-in could change the real copy.
    for (const copy of ['real', 'practice']) assert.match((await online([copy, 'deploy'], { [agent]: '1' })).output, /An agent is running this.*Give the owner this command/, `${agent} ${copy}`);
    assert.equal((await online(['practice', 'db'], { [agent]: '1' })).status, 0, 'the rest of practice is fine');
  }
  assert.ok(!existsSync(log), 'Cloudflare was never asked');
});

test('the real copy is not published while another Cloudflare sign-in is on this computer', async () => {
  const home = join(folder, 'other-home');
  const env = { HOME: home, USERPROFILE: home, APPDATA: join(home, 'roaming'), XDG_CONFIG_HOME: join(home, 'xdg') };
  const signedIn = async (...files) => {
    rmSync(home, { recursive: true, force: true });
    for (const file of files) { mkdirSync(dirname(join(home, file)), { recursive: true }); writeFileSync(join(home, file), 'private'); }
    const { status, output } = await online(['real', 'deploy'], env);
    assert.equal(status, 1);
    for (const file of files) assert.equal(readFileSync(join(home, file), 'utf8'), 'private', 'it was left alone');
    return output;
  };
  const usual = "Run npx wrangler logout, then try again. You'll sign in again next time another project needs it.";
  for (const place of ['.wrangler', 'Library/Preferences/.wrangler', '.config/.wrangler', 'xdg/.wrangler', 'roaming/xdg.config/.wrangler']) {
    for (const kind of ['toml', 'enc']) assert.ok((await signedIn(`${place}/config/default.${kind}`)).includes(usual), `${place} ${kind}`);
  }
  assert.match(await signedIn('.wrangler/config/work.toml'), /Run npx wrangler auth delete work, then try again/);
  assert.match(await signedIn('.wrangler/config/default.toml', 'xdg/cloudflare/config/default.json'), /Run npx wrangler logout, and cf auth logout, then try again/);
  // Nothing else is mistaken for one. Then it goes on to the next check: is a person typing?
  assert.match(await signedIn('.wrangler/logs/one.log', 'cloudflare/config/mine.json'), /only be changed by the owner, in their own terminal window/);
  assert.ok(!existsSync(log), 'Cloudflare was never asked');
});

test('publishing again needs no address, and asks for it whenever the database could be another one or behind', async () => {
  const noAddress = { PRACTICE_DATABASE_URL: '' }; // nobody is typing here, so asking for it stops the publish
  const publish = async (env = {}, ...more) => { rmSync(log, { force: true }); return online(['practice', 'deploy', ...more], { ...noAddress, ...env }); };
  const asks = async (why, env, ...more) => { const { status, output, commands } = await publish(env, ...more); assert.equal(status, 1, why); assert.match(output, /Paste the practice database's address/, why); assert.ok(!commands.includes('deploy'), why); };
  const checked = async () => assert.equal((await online(['practice', 'deploy'])).status, 0);

  await asks('the first time');
  await checked();
  const again = await publish();
  assert.equal(again.status, 0, again.output);
  assert.deepEqual(again.commands, ['whoami', 'login', 'whoami', 'secret', 'deploy', 'logout']);
  assert.match(readFileSync(log, 'utf8'), /^secret list --env practice$/m);
  assert.doesNotMatch(readFileSync(log, 'utf8'), /secret put/);
  assert.match(again.output, /Nothing to paste/);

  await asks('Cloudflare has no address', { NO_ADDRESS: '1' });
  await asks('another Cloudflare account', { NO_APP: '1' });
  const broken = await publish({ FAIL: 'secret list' });
  assert.equal(broken.status, 1);
  assert.doesNotMatch(broken.output, /Paste/, 'any other trouble at Cloudflare just stops');
  assert.ok(!broken.commands.includes('deploy'));

  await online(['practice', 'db']);
  await asks('the owner was working on a database');
  await checked();
  const kept = readFileSync(join(folder, '.online', 'practice.json'), 'utf8');
  assert.ok(!kept.includes('postgres'), kept);
});

test("with Cloudflare's real tool: it can tell whether the app already has its address", async () => {
  const home = join(folder, 'third-home');
  mkdirSync(home);
  const again = async (secrets) => {
    rmSync(log, { force: true });
    mkdirSync(join(folder, '.online'), { recursive: true });
    copyFileSync(join(folder, 'checked.json'), join(folder, '.online', 'practice.json'));
    return withRealTool(home, () => ({ PRACTICE_DATABASE_URL: '' }), secrets);
  };
  assert.equal((await online(['practice', 'deploy'])).status, 0);
  copyFileSync(join(folder, '.online', 'practice.json'), join(folder, 'checked.json'));
  const has = await again([{ name: 'DATABASE_URL', type: 'secret_text' }]);
  assert.equal(has.status, 0, has.output);
  assert.match(readFileSync(log, 'utf8'), /^deploy --env practice$/m);
  const never = await again(undefined); // never published in this account
  assert.equal(never.status, 1);
  assert.match(never.output, /doesn't have the address after all[\s\S]*Paste the practice database's address/, never.output);
  assert.deepEqual(ours(), []);
});

test('once told the database is a new one, no later publish can quietly stay on the old one', async () => {
  const noAddress = { PRACTICE_DATABASE_URL: '' };
  const checked = async () => { assert.equal((await online(['practice', 'deploy'])).status, 0); assert.equal((await online(['practice', 'deploy'], noAddress)).status, 0); };
  const nextOneAsks = async (why) => { rmSync(log, { force: true }); const { status, output, commands } = await online(['practice', 'deploy'], noAddress); assert.equal(status, 1, why); assert.match(output, /Paste the practice database's address/, why); assert.ok(!commands.includes('deploy'), why); };

  await checked();
  const cutOff = await online(['practice', 'new-address'], { FAIL: 'login' }); // stopped at the sign-in
  assert.equal(cutOff.status, 1);
  await nextOneAsks('cut off at the sign-in');
  await checked();
  assert.equal((await online(['practice', 'new-address'], { CLAUDECODE: '1' })).status, 1);
  await nextOneAsks('refused before it began');
  await checked();
  rmSync(log);
  const moved = await online(['practice', 'new-address']);
  assert.equal(moved.status, 0, moved.output);
  assert.match(readFileSync(log, 'utf8'), /^secret put DATABASE_URL/m);

  // Any other spelling stops, and says the one that works. npm keeps a flag it doesn't know as a setting, and doesn't pass it on.
  for (const [words, env] of [[['new-address']], [['newaddress']], [['--new-address']], [['anything']], [[], { npm_config_new_address: 'true' }], [[], { npm_config_newaddress: 'true' }]]) {
    await checked();
    rmSync(log);
    const { status, output } = await online(['practice', 'deploy', ...words], { ...noAddress, ...env });
    assert.equal(status, 1, String(words));
    assert.match(output, /npm run practice:new-address/, String(words));
    assert.ok(!existsSync(log), 'Cloudflare was never asked');
    await nextOneAsks(`after ${words}`);
  }
});

test('a database change is waiting: the publish stops, and says to update the database first', async () => {
  assert.equal((await online(['practice', 'deploy'])).status, 0);
  rmSync(log);
  const list = join(folder, 'src', 'changes.js');
  const change = join(folder, 'migrations', '0003_phone.sql');
  try {
    writeFileSync(change, "ALTER TABLE leads ADD COLUMN phone TEXT NOT NULL DEFAULT '';");
    assert.match((await online(['practice', 'deploy'])).output, /0003_phone\.sql is in migrations\/ but not in src\/changes\.js/);
    writeFileSync(list, "export const CHANGES = ['0001_start.sql', '0002_next_steps_and_phone.sql', '0003_phone.sql'];");
    // The address is asked for again, because this change isn't one it was checked with.
    assert.match((await online(['practice', 'deploy'], { PRACTICE_DATABASE_URL: '' })).output, /Paste the practice database's address/);
    assert.match((await online(['practice', 'deploy'])).output, /practice database needs updating first: npm run practice:db/);
    writeFileSync(change, 'ALTER TABLE leads DROP COLUMN email;');
    assert.match((await online(['practice', 'db'])).output, /0003_phone\.sql has "DROP" in it.*may only add/);
    assert.ok(!existsSync(log), 'Cloudflare was never asked');
  } finally { copyFileSync(`${ROOT}src/changes.js`, list); rmSync(change, { force: true }); }
});
