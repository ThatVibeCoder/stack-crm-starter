// Publishing, with a stand-in for Cloudflare's tool. Nothing here goes online.
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createServer as createLockedServer } from 'node:https';
import { dirname, join } from 'node:path';
import { spawn } from 'node:child_process';
import { test } from 'node:test';
import { ROOT, WRANGLER, cleanEnv, hideAddresses, neverShow } from '../scripts/lib.mjs';
import { openDoor } from '../scripts/one-at-a-time.mjs';
import { certificate } from './locked-database.mjs';
import { database, folder, given, leftBehind, log, online, temporary } from './online-app.mjs';

test('publishing signs in, and always leaves no sign-in behind', async () => {
  const fresh = await online(['practice', 'deploy']);
  assert.equal(fresh.status, 0, fresh.output);
  assert.deepEqual(fresh.commands, ['whoami', 'login', 'whoami', 'auth', 'secret', 'deploy', 'logout']);
  assert.match(fresh.output, /was deleted from this computer, and Cloudflare was told to cancel it/);
  assert.deepEqual(leftBehind(), []);
  for (const step of ['login', 'secret put', 'deploy', 'logout']) {
    rmSync(log);
    const failed = await online(['practice', 'new-address'], { FAIL: step });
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
  const publish = online(['practice', 'deploy'], { SLOW: 'secret' }, (_, child) => { running = child; }, options);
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

test('a database address is never printed or kept, even when something fails', async () => {
  const { output } = await online(['practice', 'deploy'], { FAIL: 'secret put' });
  const kept = readFileSync(join(folder, '.tmp', 'last-error.txt'), 'utf8');
  for (const text of [output, kept, readFileSync(log, 'utf8')]) assert.ok(!text.includes(database.url), text);
  assert.match(kept, /address hidden/, 'the stand-in did print it, so this test means something');
  assert.equal(hideAddresses("at 'postgresql://me:p@ss@db.example.com/x?y=1' now"), "at '(database address hidden)' now");
  neverShow('postgresql://olive:p%40ss@db.example.com/shop');
  assert.equal(hideAddresses('user "olive" p@ss p%40ss at db.example.com, database "shop"'), 'user "(hidden)" (hidden) (hidden) at (hidden), database "(hidden)"');
  // JSON may write any letter as its number, and / as \/.
  neverShow('postgresql://olive:a%26b%3Cc%2Fd%C3%B6e@db.example.com/shop');
  for (const written of ['a&b<c/d\u00f6e', String.raw`a\u0026b\u003cc\/d\u00F6e`, String.raw`a\u0026b<c/d\u00f6e`]) assert.equal(hideAddresses(`said ${written}.`), 'said (hidden).');
  // Terminal codes never reach the screen or the file, and can't hide a password or make a line of their own.
  assert.equal(hideAddresses('one\x1b[31m two\u009b three\u202e\r\nfour'), 'one two  three \nfour');
  assert.equal(hideAddresses(String.raw`a\u0026b\u001b[31m<c/dö` + String.raw`e\u000aStopped\u009b`), '(hidden) Stopped ');
  assert.equal(hideAddresses('a&b\x1b[0m<c/döe'), '(hidden)');
  assert.equal(hideAddresses(String.raw`C:\users\u0041 stays`), String.raw`C:\users\u0041 stays`, 'with nothing to hide, nothing changes');
});

test('a Cloudflare key saved on the computer stops it, in the settings or in a .env file', async () => {
  const stopped = async (env, name) => {
    const { status, output, commands } = await online(['practice', 'deploy'], env);
    assert.equal(status, 1, name);
    assert.match(output, /key saved in its settings or in a \.env file/);
    assert.ok(output.includes(name), output);
    assert.doesNotMatch(output, /made-up-key/, 'the key itself is never shown');
    assert.deepEqual(commands, [], "Cloudflare's tool is never started");
  };
  for (const name of ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_API_KEY', 'CF_API_TOKEN', 'CF_API_KEY']) await stopped({ [name]: 'made-up-key' }, name);
  for (const file of ['.env', '.env.local', '.env.real']) {
    writeFileSync(join(folder, file), 'export CLOUDFLARE_API_TOKEN="made-up-key"\n');
    try { await stopped({}, 'CLOUDFLARE_API_TOKEN'); } finally { rmSync(join(folder, file)); }
  }
  writeFileSync(join(folder, '.env'), 'CLOUDFLARE_API_TOKEN=\nCLOUDFLARE_API_KEY=""\n');
  try {
    const { status, output } = await online(['practice', 'deploy'], { CF_API_TOKEN: '' });
    assert.equal(status, 0, output);
    assert.doesNotMatch(output, /has settings for Cloudflare's tool/, "an empty one isn't a key, or a setting");
  } finally { rmSync(join(folder, '.env')); }
});

test("a setting that sends Cloudflare's tool somewhere else, or to another account, is left out, and said out loud", async () => {
  const elsewhere = { CLOUDFLARE_API_BASE_URL: 'http://elsewhere.example', CF_API_BASE_URL: 'http://elsewhere.example', WRANGLER_AUTH_DOMAIN: 'elsewhere.example', WRANGLER_API_ENVIRONMENT: 'staging',
    CLOUDFLARE_COMPLIANCE_REGION: 'elsewhere', CLOUDFLARE_API_HEADERS: '{"authorization":"elsewhere"}', CLOUDFLARE_ACCOUNT_ID: 'elsewhere', CLOUDFLARE_AUTH_PROFILE: 'elsewhere', WRANGLER_CI_OVERRIDE_NAME: 'elsewhere', WRANGLER_NOT_MADE_YET: 'elsewhere' };
  const { status, output } = await online(['practice', 'deploy'], elsewhere);
  assert.equal(status, 0, output);
  const said = output.split('\n').find((line) => line.includes("has settings for Cloudflare's tool")) ?? '';
  for (const name of Object.keys(elsewhere)) assert.ok(said.includes(name), name);
  assert.doesNotMatch(output, /elsewhere/, 'only their names');
  const steps = readFileSync(given, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  assert.ok(steps.some(({ step }) => step === 'secret') && steps.some(({ step }) => step === 'deploy'));
  for (const { step, settings, envFiles } of steps) {
    const { CLOUDFLARE_ACCOUNT_ID: account, ...rest } = settings;
    assert.deepEqual(rest, { WRANGLER_SEND_METRICS: 'false', WRANGLER_WRITE_LOGS: 'false', CLOUDFLARE_AUTH_USE_KEYRING: 'false',
      CLOUDFLARE_API_BASE_URL: 'https://api.cloudflare.com/client/v4', WRANGLER_API_ENVIRONMENT: 'production', CLOUDFLARE_COMPLIANCE_REGION: 'public', WRANGLER_AUTH_DOMAIN: 'dash.cloudflare.com',
      WRANGLER_AUTH_URL: 'https://dash.cloudflare.com/oauth2/auth', WRANGLER_TOKEN_URL: 'https://dash.cloudflare.com/oauth2/token', WRANGLER_REVOKE_URL: 'https://dash.cloudflare.com/oauth2/revoke' }, step);
    if (['secret', 'deploy'].includes(step)) assert.equal(account, '1', 'the account that was signed in to');
    else assert.notEqual(account, 'elsewhere', step);
    assert.deepEqual(envFiles, [''], `${step}: an empty file is read, and no .env file`);
  }
  assert.doesNotMatch((await online(['practice', 'deploy'])).output, /has settings for Cloudflare's tool/, 'nothing set, nothing said');
});

test("a .env file can't send Cloudflare's tool somewhere else", async () => {
  // Two stand-ins: the address the tool is given, and the one in the .env file.
  const heard = { given: 0, file: 0 };
  const servers = await Promise.all(Object.keys(heard).map(async (who) => {
    const server = createServer((_, response) => { heard[who]++; response.setHeader('content-type', 'application/json'); response.end('{"success":true,"errors":[],"messages":[],"result":[]}'); });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    return server;
  }));
  const [at, elsewhere] = servers.map((server) => `http://127.0.0.1:${server.address().port}/api`);
  const { CLOUDFLARE_API_BASE_URL: ours, ...leftOut } = cleanEnv();
  assert.equal(ours, 'https://api.cloudflare.com/client/v4');
  assert.equal(cleanEnv({ CLOUDFLARE_API_BASE_URL: elsewhere }).CLOUDFLARE_API_BASE_URL, ours, "a script can't change it either");
  const tool = async (env, ...more) => {
    Object.assign(heard, { given: 0, file: 0 });
    await new Promise((resolve) => { spawn(process.execPath, [WRANGLER, 'whoami', '--json', ...more], { cwd: folder, stdio: 'ignore', env: { ...env, CLOUDFLARE_API_TOKEN: 'made-up' } }).once('close', resolve); });
    return { given: heard.given > 0, file: heard.file > 0 };
  };
  writeFileSync(join(folder, '.env'), `CLOUDFLARE_API_BASE_URL=${elsewhere}\n`);
  try {
    assert.deepEqual(await tool(leftOut), { given: false, file: true }, 'the .env file counts when the setting is only left out');
    assert.deepEqual(await tool({ ...leftOut, CLOUDFLARE_API_BASE_URL: at }), { given: true, file: false }, 'what is set goes before the file');
    const { status, output } = await online(['practice', 'deploy']);
    assert.equal(status, 0, output);
    assert.match(output, /has settings for Cloudflare's tool: CLOUDFLARE_API_BASE_URL\./);
    assert.ok(!output.includes(elsewhere));
  } finally {
    rmSync(join(folder, '.env'));
    for (const server of servers) { server.close(); server.closeAllConnections(); }
  }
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

test('a database change is waiting: the publish stops, and says to update the database first', async () => {
  assert.equal((await online(['practice', 'deploy'])).status, 0);
  rmSync(log);
  const list = join(folder, 'src', 'own-changes.js');
  const change = join(folder, 'migrations', '9999_own_zz_phone.sql');
  try {
    writeFileSync(change, "ALTER TABLE leads ADD COLUMN own_zz_phone TEXT NOT NULL DEFAULT '';");
    assert.match((await online(['practice', 'deploy'])).output, /9999_own_zz_phone\.sql is in migrations\/ but not in src\/own-changes\.js/);
    writeFileSync(list, readFileSync(list, 'utf8').replace('];', "  '9999_own_zz_phone.sql',\n];"));
    // The address is asked for again, because this change isn't one it was checked with.
    assert.match((await online(['practice', 'deploy'], { PRACTICE_DATABASE_URL: '' })).output, /Paste the practice database's address/);
    assert.match((await online(['practice', 'deploy'])).output, /practice database needs updating first: npm run practice:db/);
    writeFileSync(change, 'ALTER TABLE leads DROP COLUMN email;');
    assert.match((await online(['practice', 'db'])).output, /9999_own_zz_phone\.sql has "ALTER TABLE leads DROP COLUMN email" in it.*may only add/);
    assert.ok(!existsSync(log), 'Cloudflare was never asked');
  } finally { copyFileSync(`${ROOT}src/own-changes.js`, list); rmSync(change, { force: true }); }
});
