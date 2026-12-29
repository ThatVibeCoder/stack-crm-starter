// Publishing, and which database the app uses: when the address is asked for, and what may move the app to another one.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT } from '../scripts/lib.mjs';
import { newDatabase } from './helpers.mjs';
import { database, folder, leftBehind, log, online } from './online-app.mjs';

test('publishing again needs no address, and asks for it whenever the database could be another one or behind', async () => {
  const noAddress = { PRACTICE_DATABASE_URL: '' }; // nobody is typing here, so asking for it stops the publish
  const publish = async (env = {}, ...more) => { rmSync(log, { force: true }); return online(['practice', 'deploy', ...more], { ...noAddress, ...env }); };
  const asks = async (why, env, ...more) => { const { status, output, commands } = await publish(env, ...more); assert.equal(status, 1, why); assert.match(output, /Paste the practice database's address/, why); assert.ok(!commands.includes('deploy'), why); };
  const checked = async () => assert.equal((await online(['practice', 'deploy'])).status, 0);

  await asks('the first time');
  await checked();
  const again = await publish();
  assert.equal(again.status, 0, again.output);
  assert.deepEqual(again.commands, ['whoami', 'login', 'whoami', 'auth', 'auth', 'deploy', 'logout']);
  assert.doesNotMatch(readFileSync(log, 'utf8'), /secret put/);
  assert.match(again.output, /Nothing to paste/);

  await asks('Cloudflare has no address', { NO_ADDRESS: '1' });
  await asks('another Cloudflare account', { NO_APP: '1' });
  const broken = await publish({ FAIL: 'auth' });
  assert.equal(broken.status, 1);
  assert.doesNotMatch(broken.output, /Paste/, 'any other trouble at Cloudflare just stops');
  assert.ok(!broken.commands.includes('deploy'));

  await online(['practice', 'db']);
  await asks('the owner was working on a database');
  await checked();
  const kept = readFileSync(join(folder, '.online', 'practice.json'), 'utf8');
  assert.ok(!kept.includes('postgres') && !kept.includes('127.0.0.1') && !kept.includes(new URL(database.url).port), kept);
});

test('cut off while the address is stored: neither address can go on by itself, only new-address', async () => {
  const other = await newDatabase('practice', true);
  try {
    assert.equal((await online(['practice', 'deploy'])).status, 0);
    const cutOff = await online(['practice', 'new-address'], { PRACTICE_DATABASE_URL: other.url, FAIL: 'secret put' });
    assert.equal(cutOff.status, 1);
    assert.match(cutOff.output, /may already be using the database you just gave[^]*run npm run practice:new-address again with the same address/);
    for (const env of [{}, { PRACTICE_DATABASE_URL: other.url }]) {
      rmSync(log, { force: true });
      const { status, output } = await online(['practice', 'deploy'], env);
      assert.equal(status, 1);
      assert.match(output, /this folder doesn't know which one[^]*npm run practice:new-address/);
      assert.doesNotMatch(readFileSync(log, 'utf8'), /secret put/);
    }
    assert.equal((await online(['practice', 'new-address'], { PRACTICE_DATABASE_URL: other.url })).status, 0);
    assert.equal((await online(['practice', 'deploy'], { PRACTICE_DATABASE_URL: '' })).status, 0);
  } finally { await other.close(); }
});

test('it shows whose database it is, and only new-address can move the app to another one', async () => {
  const other = await newDatabase('practice', true);
  const { rows: [{ name }] } = await other.db.query("UPDATE accounts SET name = 'Another Studio' RETURNING name");
  await other.db.query("UPDATE clients SET deleted_at = '2026-01-01', deleted_by = 'x' WHERE id = 'client-1'");
  const stores = () => existsSync(log) && /secret put/.test(readFileSync(log, 'utf8'));
  const to = { PRACTICE_DATABASE_URL: other.url };
  try {
    const first = await online(['practice', 'deploy']);
    assert.equal(first.status, 0, first.output);
    assert.match(first.output, /Business: +\S.*\n +Clients: +5\n +Last change: /);
    // Another address, given to a plain publish that asked for one.
    await online(['practice', 'db']);
    rmSync(log, { force: true });
    const wrong = await online(['practice', 'deploy'], to);
    assert.equal(wrong.status, 1);
    assert.match(wrong.output, new RegExp(`Business: +${name}\\n +Clients: +4\\n[^]*isn't the database the practice app uses now[^]*npm run practice:new-address\\n.*can have two addresses`));
    assert.ok(!stores(), 'nothing was moved');
    // The same database again is fine, with another password too.
    const password = new URL(database.url);
    password.password = 'a-new-one';
    assert.equal((await online(['practice', 'deploy'], { PRACTICE_DATABASE_URL: password.href })).status, 0);
    assert.equal((await online(['practice', 'new-address'], to)).status, 0);
    assert.equal((await online(['practice', 'deploy'], to)).status, 0, 'this is the one it uses now');
    // On another computer nothing is known about it.
    rmSync(join(folder, '.online'), { recursive: true });
    rmSync(log);
    const unknown = await online(['practice', 'deploy'], to);
    assert.equal(unknown.status, 1);
    assert.match(unknown.output, /already has a database, and this folder doesn't know which one[^]*npm run practice:new-address/);
    assert.ok(!stores());
    assert.deepEqual(leftBehind(), [], 'and its sign-in is gone');
  } finally { await other.close(); }
});

test('the tests never leave a note in the app\'s own folder, because a real publish runs them first', async () => {
  const was = existsSync(`${ROOT}.online`) ? readdirSync(`${ROOT}.online`).sort() : [];
  const { status } = spawnSync(process.execPath, ['--test', '--test-name-pattern=commands for the real copy stop', 'tests/rules.test.mjs'], { cwd: ROOT, env: { ...process.env, NODE_TEST_CONTEXT: '' } });
  assert.equal(status, 0);
  assert.deepEqual(existsSync(`${ROOT}.online`) ? readdirSync(`${ROOT}.online`).sort() : [], was);
  // However often a command runs, one note is enough.
  for (let times = 0; times < 3; times++) await online(['practice', 'new-address'], { CLAUDECODE: '1' });
  assert.equal(readdirSync(join(folder, '.online')).length, 1);
});

test('two windows: one that started earlier can\'t undo what the later one said', async () => {
  const noAddress = { PRACTICE_DATABASE_URL: '' };
  // Starts a publish, waits until it is at `step`, moves the app in another window as far as `how` lets it, and lets the first one finish.
  const meanwhile = async (step, env, how) => {
    for (const file of [log, join(folder, 'go-on')]) rmSync(file, { force: true });
    const earlier = online(['practice', 'deploy'], { HOLD: step, ...env });
    while (!existsSync(log) || !readFileSync(log, 'utf8').includes(step)) await new Promise((resolve) => setTimeout(resolve, 50));
    const later = await online(['practice', 'new-address'], how);
    writeFileSync(join(folder, 'go-on'), '');
    return { later, earlier: await earlier };
  };
  assert.equal((await online(['practice', 'deploy'])).status, 0);
  const plain = await meanwhile('auth', noAddress, { FAIL: 'login' });
  assert.deepEqual([plain.earlier.status, plain.later.status], [0, 1], plain.earlier.output);
  assert.match((await online(['practice', 'deploy'], noAddress)).output, /Paste the practice database's address/);

  // The earlier one has an address to store. The app may have moved since, so it must not.
  const storing = await meanwhile('login', {}, { FAIL: 'whoami' });
  assert.equal(storing.earlier.status, 1);
  assert.match(storing.earlier.output, /Another window was working on the practice database too/);
  assert.doesNotMatch(readFileSync(log, 'utf8'), /secret put/);

  // The same when the later one got all the way, and nothing of it is waiting any more.
  const other = await newDatabase('practice', true);
  try {
    const moved = await meanwhile('login', {}, { PRACTICE_DATABASE_URL: other.url });
    assert.deepEqual([moved.earlier.status, moved.later.status], [1, 0], moved.later.output);
    assert.match(moved.earlier.output, /Another window was working on the practice database too/);
    assert.equal(readFileSync(log, 'utf8').match(/secret put/g).length, 1, 'only the later one stored its address');
    assert.equal((await online(['practice', 'deploy'], noAddress)).status, 0);
  } finally { await other.close(); }
});
