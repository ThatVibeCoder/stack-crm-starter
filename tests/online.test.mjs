// Publishing, with a stand-in for Cloudflare's tool. Nothing here goes online.
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { ROOT, hideAddresses, neverShow } from '../scripts/lib.mjs';
import { openDoor } from '../scripts/one-at-a-time.mjs';
import { database, folder, leftBehind, log, online, temporary } from './online-app.mjs';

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
