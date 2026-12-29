// The published app with a Supabase database: reached through Cloudflare's Hyperdrive. Cloudflare is a stand-in here, so this
// shows what we ask it for, not what it does. Nothing goes online.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { after, before, beforeEach, test } from 'node:test';
import { settingsWith } from '../scripts/hyperdrive.mjs';
import { ROOT, WRANGLER, cleanEnv } from '../scripts/lib.mjs';
import { atSupabase, connectionSettings } from '../src/db.js';
import { newDatabase, openApp } from './helpers.mjs';
import { certificate, lockedDatabase } from './locked-database.mjs';

const HOST = 'aws-0-made-up.pooler.supabase.com';
const CERTIFICATE = '2458ce5a-0c35-4c7f-82c7-8e9487d3ff60';
const folder = mkdtempSync(join(tmpdir(), 'client-board-hyperdrive-'));
const temporary = join(folder, 'temporary');
const [asked, commands] = [join(folder, 'asked.txt'), join(folder, 'commands.txt')];
const live = join(folder, 'live.json'); // the bindings of each version that people are using now
const older = certificate({ of: 'Made-up Older Signer' });
const signer = certificate({ of: 'Made-up Signer' });
let database, server;

before(async () => {
  database = await newDatabase('practice', true);
  server = await lockedDatabase({ url: database.url, by: signer, host: HOST });
  for (const name of ['scripts', 'src', 'migrations', 'package.json', 'wrangler.jsonc']) cpSync(`${ROOT}${name}`, join(folder, name), { recursive: true });
  // Two made-up signers in place of Supabase's own. This database uses the second.
  writeFileSync(join(folder, 'src', 'supabase-certificates.js'), `export const SUPABASE_CERTIFICATES = ${JSON.stringify([older.text, signer.text])};`);
  mkdirSync(temporary);
  mkdirSync(join(folder, 'node_modules', 'wrangler', 'bin'), { recursive: true });
  for (const name of readdirSync(`${ROOT}node_modules`).filter((one) => one.startsWith('pg') || ['postgres-array', 'postgres-bytea', 'postgres-date', 'postgres-interval', 'xtend', 'split2'].includes(one))) {
    symlinkSync(`${ROOT}node_modules/${name}`, join(folder, 'node_modules', name), 'junction');
  }
  // Cloudflare's tool: writes down each command, and is signed in once it has been asked to.
  writeFileSync(join(folder, 'node_modules', 'wrangler', 'bin', 'wrangler.js'), `
    const fs = require('node:fs');
    const args = process.argv.slice(2).filter((word) => !word.startsWith('--env-file='));
    const state = process.env.CLIENT_BOARD_SIGN_IN + '/.wrangler/config/default.toml';
    fs.appendFileSync(${JSON.stringify(commands)}, args.join(' ') + '\\n');
    if (args[0] === 'login') { fs.mkdirSync(require('node:path').dirname(state), { recursive: true }); fs.writeFileSync(state, ''); }
    if (args[0] === 'whoami') { if (!fs.existsSync(state)) process.exit(1); console.log('{"accounts":[{"id":"account-one","name":"One"}]}'); }
    if (args[0] === 'auth') console.log('{"type":"oauth","token":"publish-only"}');
    if (args[0] === 'logout') fs.rmSync(state, { force: true });
    if (args[0] === 'deploy' && process.env.FAIL) { console.error('[ERROR] No luck with deploy'); process.exit(1); }
    // Like the real one: a secret stays with the app until it's changed, and anything else is only what this publish names.
    const now = fs.existsSync(${JSON.stringify(live)}) ? JSON.parse(fs.readFileSync(${JSON.stringify(live)})).flat() : [];
    const secret = { type: 'secret_text', name: 'DATABASE_URL' };
    const save = (bindings) => fs.writeFileSync(${JSON.stringify(live)}, JSON.stringify([bindings]));
    if (args[1] === 'put') save([...now.filter((one) => one.type === 'hyperdrive'), secret]);
    if (args[0] === 'deploy') {
      const named = args.includes('--config') ? JSON.parse(fs.readFileSync(args[args.indexOf('--config') + 1])).env.practice.hyperdrive : [];
      save([...now.filter((one) => one.type === 'secret_text'), ...named.map(({ binding, id }) => ({ type: 'hyperdrive', name: binding, id }))]);
      console.log('https://made-up.workers.dev');
    }`);
  // Cloudflare itself: writes down each question, and answers in the shape its own API pages show.
  writeFileSync(join(folder, 'cloudflare.mjs'), `
    import dns from 'node:dns';
    import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
    dns.lookup = (host, options, done) => (options.all ? done(null, [{ address: '127.0.0.1', family: 4 }]) : done(null, '127.0.0.1', 4));
    const START = 'https://api.cloudflare.com/client/v4/accounts/account-one';
    const { HAS = '[]', REFUSE, FULL, DEPLOYMENTS, NOT_FOUND, CHANGE, HOLD, NEW = 'a-new-one' } = process.env;
    let binds = 0;
    globalThis.fetch = async (url, { method, headers, body } = {}) => {
      if (!String(url).startsWith(START)) return new Response('', { status: 401 });
      const path = String(url).slice(START.length);
      const said = body && JSON.parse(body);
      appendFileSync(${JSON.stringify(asked)}, JSON.stringify({ method, path, said, signedIn: headers.authorization === 'Bearer publish-only', checks: process.env.NODE_TLS_REJECT_UNAUTHORIZED !== '0' }) + '\\n');
      const answer = (result) => Response.json({ success: true, errors: [], messages: [], result, ...(Array.isArray(result) && { result_info: { total_count: result.length } }) });
      if (REFUSE && path.startsWith(REFUSE)) return Response.json({ success: false, errors: [{ code: 2008, message: 'No luck with secret-word at ${HOST} for publish-only: ' + body + encodeURIComponent(said?.origin?.password ?? '') }], messages: [], result: null }, { status: 400 });
      if (FULL && method === 'POST' && path === '/hyperdrive/configs') return Response.json({ success: false, errors: [{ code: 1, message: 'Too many' }], messages: [], result: null }, { status: 400 });
      if (NOT_FOUND && path.startsWith('/workers/scripts/')) return Response.json({ success: false, errors: JSON.parse(NOT_FOUND).map((code) => ({ code, message: 'Something else' })) }, { status: 404 });
      if (DEPLOYMENTS && path.endsWith('/deployments')) return answer(JSON.parse(DEPLOYMENTS));
      if (path.startsWith('/workers/scripts/')) {
        if (!existsSync(${JSON.stringify(live)})) return Response.json({ success: false, errors: [{ code: 10007, message: 'This Worker does not exist on your account.' }] }, { status: 404 });
        const versions = JSON.parse(readFileSync(${JSON.stringify(live)}, 'utf8'));
        if (path.endsWith('/deployments')) return answer({ deployments: [{ versions: versions.map((_, i) => ({ version_id: String(i), percentage: 100 / versions.length })) }, { versions: [{ version_id: 'long-gone', percentage: 100 }] }] });
        return answer({ resources: { bindings: versions[Number(path.split('/').at(-1))] } });
      }
      if (path.startsWith('/mtls_certificates')) return answer(method === 'POST' ? { id: '${CERTIFICATE}' } : HAS !== '[]' ? [{ id: 'another', certificates: 'x' }, { id: '${CERTIFICATE}', certificates: ${JSON.stringify(signer.text.trim())} }] : []);
      if (path === '/hyperdrive/mtls/bind') return answer({ mtls_certificate_id: said.mtls_certificate_id, binding_status: ++binds < 3 ? 'pending_deployment' : 'active' });
      if (HOLD) { // this window waits here until the test lets it go on
        writeFileSync(HOLD + '-waiting', '');
        for (let tries = 0; !existsSync(HOLD) && tries < 600; tries++) await new Promise((resolve) => setTimeout(resolve, 100));
      }
      if (method === 'GET') return answer(JSON.parse(HAS));
      if (method === 'DELETE') return answer(null);
      const { password, ...origin } = said.origin;
      return answer({ ...said, id: NEW, origin, ...(CHANGE && JSON.parse(CHANGE)) });
    };`);
});
after(async () => { server.close(); await database.close(); rmSync(folder, { recursive: true, force: true }); });
beforeEach(() => { for (const file of [asked, commands, live, join(folder, '.online')]) rmSync(file, { recursive: true, force: true }); });

const lines = (file) => (existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n') : []);
const inUse = () => JSON.parse(readFileSync(live, 'utf8')).map((bindings) => bindings.find(({ name }) => name === 'HYPERDRIVE')?.id);
// Runs one publish. What was asked and run before it is forgotten first. No address means nothing is pasted.
async function publish(env = {}, address = `postgresql://postgres.ref:secret-word@${HOST}:${server.port}/postgres`, job = 'deploy') {
  for (const file of [asked, commands]) rmSync(file, { force: true });
  const others = readdirSync(temporary); // another window's
  const { CLAUDECODE: _d, CODEX_THREAD_ID: _e, CLIENT_BOARD_ONLINE: _f, ...clean } = cleanEnv();
  const child = spawn(process.execPath, ['--import', pathToFileURL(join(folder, 'cloudflare.mjs')).href, 'scripts/online.mjs', 'practice', job], {
    cwd: folder, stdio: ['ignore', 'pipe', 'pipe'], env: { ...clean, PRACTICE_DATABASE_URL: address, WAIT_MS: '1', NO_OPEN: '1', TMPDIR: temporary, TEMP: temporary, TMP: temporary, ...env } });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => { output += data; });
  const status = await new Promise((resolve) => child.once('close', resolve));
  assert.deepEqual(readdirSync(temporary).filter((name) => !others.includes(name)), [], 'no sign-in is left behind');
  return { status, output, questions: lines(asked).map((line) => JSON.parse(line)), commands: lines(commands) };
}

test('publishing with a Supabase address: the full check on, no remembered answers, and the password in no command', async () => {
  const { status, output, questions, commands: ran } = await publish();
  assert.equal(status, 0, output);
  assert.ok(questions.every((one) => one.signedIn), "with this publish's own sign-in");
  const upload = questions.find((one) => one.method === 'POST' && one.path === '/mtls_certificates').said;
  assert.deepEqual([upload.ca, upload.certificates], [true, signer.text], 'the one this database is signed with, not the first on the list');
  assert.equal(questions.filter((one) => one.path === '/hyperdrive/mtls/bind').length, 3, 'it waits until the certificate is ready');
  const made = questions.at(-1);
  assert.match(made.said.name, /^client-board-practice-\d{14}$/);
  assert.deepEqual([made.method, made.path], ['POST', '/hyperdrive/configs']);
  assert.deepEqual(made.said, {
    name: made.said.name, caching: { disabled: true }, mtls: { ca_certificate_id: CERTIFICATE, sslmode: 'verify-full' }, origin_connection_limit: 5,
    origin: { scheme: 'postgresql', host: HOST, port: server.port, database: 'postgres', user: 'postgres.ref', password: 'secret-word' },
  });
  assert.ok(ran.includes('deploy --env practice --config .tmp/publish-practice.json'), ran.join('\n'));
  assert.ok(!ran.some((line) => line.startsWith('secret')), 'the address is in the Hyperdrive, so there is no secret');
  const settings = readFileSync(join(folder, '.tmp', 'publish-practice.json'), 'utf8');
  assert.deepEqual(JSON.parse(settings).env.practice.hyperdrive, [{ binding: 'HYPERDRIVE', id: 'a-new-one' }]);
  for (const text of [output, ran.join('\n'), settings]) assert.doesNotMatch(text, /secret-word|publish-only|pooler\.supabase/);
});

// Hyperdrives already in the account: an id, a name, and where it leads if not to this shop's database.
const origin = () => ({ scheme: 'postgresql', host: HOST, port: server.port, database: 'postgres', user: 'postgres.ref' });
const there = (...ones) => JSON.stringify(ones.map(([id, name, elsewhere]) => ({ id, name, caching: { disabled: true }, mtls: { ca_certificate_id: CERTIFICATE, sslmode: 'verify-full' }, origin: { ...origin(), ...elsewhere } })));
const changes = (questions) => questions.filter((one) => one.method !== 'GET' && one.path.startsWith('/hyperdrive/configs')).map((one) => `${one.method} ${one.path}`);
const OLDER = ['older', 'client-board-practice-20260101000000'];
const LAST = ['last', 'client-board-practice-20260202000000'];

const NOW = ['a-new-one', 'client-board-practice-20260303000000']; // what the first publish of a test made
const FAILED = ['failed', 'client-board-practice-20260404000000']; // newer, but its publish failed
const settled = async () => { const { status, output } = await publish(); assert.equal(status, 0, output); };

test("publishing again with an address makes a new Hyperdrive, keeps the last one that worked, and never changes one that's there", async () => {
  await settled();
  const justMade = ['just-made', `client-board-practice-${new Date().toISOString().replace(/\D/g, '').slice(0, 14)}`];
  const later = ['later', 'client-board-practice-29990101000000']; // a computer whose clock was wrong
  const HAS = there(OLDER, NOW, FAILED, justMade, later, ['by-hand', 'client-board-practice', { user: 'postgres.other' }], ['another-app', 'client-board-practice-two-20260101000000', { user: 'postgres.other' }]);
  const { status, output, questions } = await publish({ HAS, NEW: 'newer' });
  assert.equal(status, 0, output);
  assert.deepEqual(inUse(), ['newer']);
  assert.ok(!questions.some((one) => one.method === 'POST' && one.path === '/mtls_certificates'), 'the certificate is only uploaded once');
  assert.deepEqual(changes(questions), ['POST /hyperdrive/configs', 'DELETE /hyperdrive/configs/older', 'DELETE /hyperdrive/configs/failed'], 'the last one that worked stays, and so does one another window may be about to use');
  const failed = await publish({ HAS, FAIL: '1' });
  assert.equal(failed.status, 1);
  assert.deepEqual(changes(failed.questions), ['POST /hyperdrive/configs'], 'nothing goes until the new one is in use');
});

test('publishing again with nothing pasted: the app keeps the same Hyperdrive, also when an old address is still stored', async () => {
  assert.equal((await publish({}, database.url)).status, 0); // connected directly at first, so its address is stored
  const moved = await publish({}, undefined, 'new-address');
  assert.equal(moved.status, 0, moved.output);
  assert.deepEqual(inUse(), ['a-new-one']);
  for (const time of ['second', 'third']) {
    const { status, output, questions, commands: ran } = await publish({ HAS: there(NOW), NEW: 'not-this-one' }, '');
    assert.equal(status, 0, output);
    assert.match(output, /Nothing to paste/);
    assert.deepEqual(inUse(), ['a-new-one'], time);
    assert.deepEqual(changes(questions), [], 'no Hyperdrive is made, changed or deleted');
    assert.ok(!ran.some((line) => line.startsWith('secret')), 'and no address is stored');
  }
  const kept = readFileSync(join(folder, '.online', 'practice.json'), 'utf8');
  assert.doesNotMatch(kept, /postgres|secret-word|supabase/);
});

test("an app published from the start on a Hyperdrive never gets its address stored as a secret, and a failed publish leaves it as it was", async () => {
  await settled();
  assert.equal((await publish({ HAS: there(NOW), FAIL: '1' }, '')).status, 1);
  assert.deepEqual(inUse(), ['a-new-one']);
  assert.equal((await publish({ HAS: there(NOW) }, '')).status, 0);
  assert.deepEqual(JSON.parse(readFileSync(live, 'utf8')), [[{ type: 'hyperdrive', name: 'HYPERDRIVE', id: 'a-new-one' }]]);
  // Made a new one, but the publish on it failed. Whether the app has it can't be known here, so only new-address goes on.
  assert.equal((await publish({ HAS: there(NOW), NEW: 'failed', FAIL: '1' })).status, 1);
  const { status, output } = await publish({ HAS: there(NOW, FAILED) });
  assert.equal(status, 1);
  assert.match(output, /doesn't know which one[^]*npm run practice:new-address/);
  assert.equal((await publish({ HAS: there(NOW, FAILED), NEW: 'newer' }, undefined, 'new-address')).status, 0);
  assert.deepEqual(inUse(), ['newer']);
});

test("another window moves the app while this one publishes with nothing pasted: this one stops, and the app stays where it was moved", async () => {
  await settled();
  const HOLD = join(folder, 'go-on');
  const first = publish({ HAS: there(NOW), HOLD }, '');
  try {
    for (let tries = 0; !existsSync(`${HOLD}-waiting`) && tries < 300; tries++) await new Promise((resolve) => setTimeout(resolve, 100));
    assert.ok(existsSync(`${HOLD}-waiting`), 'it had already asked what the app uses');
    const moved = await publish({ HAS: there(NOW), NEW: 'newer' }, undefined, 'new-address');
    assert.equal(moved.status, 0, moved.output);
  } finally { writeFileSync(HOLD, ''); await first; for (const file of [HOLD, `${HOLD}-waiting`]) rmSync(file, { force: true }); }
  const { status, output } = await first;
  assert.equal(status, 1, output);
  assert.match(output, /Another window was working on the practice database too, so this one stopped, and nothing was published/);
  assert.deepEqual(inUse(), ['newer']);
  const next = await publish({ HAS: there(NOW, ['newer', LAST[1]]) }, '');
  assert.equal(next.status, 0, next.output);
  assert.deepEqual(inUse(), ['newer']);
});

test("new-address stored the address, but the publish failed: it says the app may have moved, and how to finish or go back", async () => {
  const says = /may already be using the database you just gave, with the older version of the app\. To finish, run npm run practice:new-address again with the same address\. To go back, run it with the old address/;
  assert.doesNotMatch((await publish({ FAIL: '1' }, database.url)).output, says, 'the very first publish has no older version');
  assert.equal((await publish({}, database.url, 'new-address')).status, 0);
  const failed = await publish({ FAIL: '1' }, database.url, 'new-address');
  assert.equal(failed.status, 1);
  assert.match(failed.output, says);
  assert.equal((await publish({}, database.url, 'new-address')).status, 0, 'the same command finishes it');
  const toSupabase = await publish({ FAIL: '1' }, undefined, 'new-address');
  assert.equal(toSupabase.status, 1);
  assert.doesNotMatch(toSupabase.output, says, "with a Hyperdrive the app hasn't moved");
});

test("published from another computer since, or split between two versions: nothing pasted isn't enough", async () => {
  await settled();
  const door = (id) => [{ type: 'hyperdrive', name: 'HYPERDRIVE', id }];
  for (const versions of [[door('theirs')], [door('a-new-one'), door('theirs')], [[{ type: 'secret_text', name: 'DATABASE_URL' }]]]) {
    writeFileSync(live, JSON.stringify(versions));
    const { status, output, questions, commands: ran } = await publish({}, '');
    assert.equal(status, 1);
    assert.match(output, /doesn't know which one, so nothing was published[^]*npm run practice:new-address/);
    assert.deepEqual(changes(questions), []);
    assert.ok(!ran.some((line) => /^(deploy|secret)/.test(line)));
  }
});

test("the Hyperdrive was changed by hand at Cloudflare: a publish with nothing pasted doesn't keep it", async () => {
  await settled();
  const [now] = JSON.parse(there(NOW));
  for (const change of [{ caching: { disabled: false } }, { caching: undefined }, { mtls: undefined }, { mtls: { ...now.mtls, sslmode: 'require' } }, { mtls: { sslmode: 'verify-full' } }]) {
    const { status, output, commands: ran } = await publish({ HAS: JSON.stringify([{ ...now, ...change }]) }, '');
    assert.equal(status, 1, JSON.stringify(change));
    assert.match(output, /Someone changed client-board-practice-\d{14}[^]*nothing was published[^]*npm run practice:new-address/);
    assert.ok(!ran.some((line) => /^(deploy|secret)/.test(line)));
  }
  const fresh = await publish({ HAS: JSON.stringify([{ ...now, caching: { disabled: false } }]), NEW: 'newer' }, undefined, 'new-address');
  assert.equal(fresh.status, 0, fresh.output);
  assert.deepEqual(inUse(), ['newer']);
});

test('after going back to an earlier version, or with visitors split between two, none of the live ones is deleted', async () => {
  const door = (id) => [{ type: 'hyperdrive', name: 'HYPERDRIVE', id }];
  for (const [versions, gone] of [[[door('older')], ['a-new-one', 'failed']], [[door('older'), door('a-new-one')], ['failed']]]) {
    writeFileSync(live, JSON.stringify(versions));
    const { status, output, questions } = await publish({ HAS: there(OLDER, NOW, FAILED), NEW: 'newer' }, undefined, 'new-address');
    assert.equal(status, 0, output);
    assert.deepEqual(changes(questions), ['POST /hyperdrive/configs', ...gone.map((id) => `DELETE /hyperdrive/configs/${id}`)]);
  }
});

test('new-address moves the app to another database: a new Hyperdrive, and the old one is left alone', async () => {
  await settled();
  const old = { user: 'postgres.old' };
  const HAS = there([...OLDER, old], [...NOW, old]);
  const moved = await publish({ HAS, NEW: 'newer' }, undefined, 'new-address');
  assert.equal(moved.status, 0, moved.output);
  assert.deepEqual(inUse(), ['newer']);
  assert.deepEqual(changes(moved.questions), ['POST /hyperdrive/configs']);
  assert.match(moved.output, new RegExp(`${NOW[1]}, the Hyperdrive this app used until now, still leads to the old database`));
  // The old ones are still there, and don't stop the publishes after it.
  const after = await publish({ HAS: there([...OLDER, old], [...NOW, old], ['newer', LAST[1]]), NEW: 'newest' });
  assert.equal(after.status, 0, after.output);
  assert.deepEqual(changes(after.questions), ['POST /hyperdrive/configs']);
});

test("if Cloudflare's answer can't be read, or the Hyperdrive is gone: nothing is published, stored or deleted", async () => {
  await settled();
  const HAS = there(OLDER, NOW);
  const versions = readFileSync(live, 'utf8');
  const stops = async (env, about, address) => {
    const { status, output, questions, commands: ran } = await publish(env, address);
    assert.equal(status, 1, output);
    assert.match(output, about);
    assert.deepEqual(changes(questions), []);
    assert.ok(!ran.some((line) => /^(deploy|secret)/.test(line)), ran.join('\n'));
  };
  for (const address of ['', undefined]) {
    await stops({ HAS, REFUSE: '/workers/scripts' }, /It said: No luck/, address);
    writeFileSync(live, '[null]');
    await stops({ HAS }, /didn't say what the published app uses/, address);
    for (const DEPLOYMENTS of ['{}', '{"deployments":null}', '{"deployments":[{}]}', '{"deployments":[{"versions":[]}]}']) await stops({ HAS, DEPLOYMENTS }, /didn't say what the published app uses/, address);
    await stops({ HAS, NOT_FOUND: '[10007,1]' }, /It said: Something else/, address); // the same code, but not only that
    writeFileSync(live, versions);
  }
  await stops({ HAS, DEPLOYMENTS: '{"deployments":[]}' }, /Paste the practice database's address/, '');
  await stops({ HAS: there(OLDER, ['a-new-one', 'not-made-by-publishing']) }, /isn't in this Cloudflare account any more[^]*npm run practice:new-address/, '');
  writeFileSync(live, '[[]]'); // the app is there, but has no database at all
  await stops({ HAS }, /Paste the practice database's address/, '');
  // The one in use isn't on the list, so we can't tell which others are spare.
  writeFileSync(live, versions);
  const { status, questions } = await publish({ HAS: there(OLDER, FAILED), NEW: 'newer' }, undefined, 'new-address');
  assert.deepEqual([status, changes(questions)], [0, ['POST /hyperdrive/configs']]);
});

test("at Cloudflare's limit, it says which Hyperdrives can go, and that the one in use can't", async () => {
  await settled();
  const others = Array.from({ length: 7 }, (_, i) => [`other-${i}`, `other-${i}`, { user: 'postgres.other' }]);
  const { status, output, commands: ran } = await publish({ HAS: there(OLDER, NOW, FAILED, ...others), FULL: '1' });
  assert.equal(status, 1);
  assert.match(output, /It said: Too many[^]*has 10 Hyperdrives, and its free plan allows 10/);
  assert.match(output, new RegExp(`Never delete this one, the app that's online uses it: ${NOW[1]}\n`));
  assert.match(output, new RegExp(`delete them, then run the same command again: ${OLDER[1]}, ${FAILED[1]}\n`));
  assert.doesNotMatch(output, /other-\d/);
  assert.ok(!ran.some((line) => line.startsWith('deploy')));
  assert.deepEqual(inUse(), ['a-new-one']);
  // The same rules as the tidying: one that was just made isn't called safe, and none is when the one in use can't be seen.
  const recent = ['recent', `client-board-practice-${new Date().toISOString().replace(/\D/g, '').slice(0, 14)}`];
  const wait = await publish({ HAS: there(OLDER, NOW, recent, ...others), FULL: '1' });
  assert.match(wait.output, new RegExp(`delete them, then run the same command again: ${OLDER[1]}\n.*less than an hour old.*: ${recent[1]}\n`));
  const unseen = await publish({ HAS: there(OLDER, FAILED, ...others, ['z', 'z', {}]), FULL: '1' }, undefined, 'new-address');
  assert.match(unseen.output, new RegExp(`we can't see which one the app uses.*: ${OLDER[1]}, ${FAILED[1]}\n`));
  assert.doesNotMatch(unseen.output, /delete them, then run/);
  await settled();
  const none = await publish({ HAS: there(NOW, ...others, ['x', 'x', {}], ['y', 'y', {}]), FULL: '1' });
  assert.match(none.output, /None of them is a spare one of this app\. Before you delete any, find out which app uses it/);
  assert.doesNotMatch((await publish({ HAS: there(NOW), FULL: '1' })).output, /free plan/, 'any other refusal is only what Cloudflare said');
});

test("a name that's taken by an app with another database stops it, before anything is changed", async () => {
  for (const elsewhere of [{ user: 'postgres.other' }, { host: 'aws-1-made-up.pooler.supabase.com' }, { port: 1 }, { database: 'other' }]) {
    const { status, output, questions, commands: ran } = await publish({ HAS: there(['taken', LAST[1], elsewhere]) });
    assert.equal(status, 1, JSON.stringify(elsewhere));
    assert.match(output, /Nothing was changed or published\..*client-board-practice is already used by an app with a different database/);
    assert.ok(questions.length && questions.every((one) => one.method === 'GET'), 'it only looked');
    assert.ok(!ran.some((line) => /^(deploy|secret)/.test(line)), 'not published');
  }
});

test("an app with its own name is fine beside it, and the computer's settings can't turn the check on Cloudflare off", async () => {
  const file = join(folder, 'wrangler.jsonc');
  const was = readFileSync(file, 'utf8');
  try {
    writeFileSync(file, was.replace('"client-board-practice"', '"second-shop-practice"'));
    const { status, output, questions } = await publish({ HAS: there([...OLDER, { user: 'postgres.other' }], [...LAST, { user: 'postgres.other' }]), NODE_TLS_REJECT_UNAUTHORIZED: '0' });
    assert.equal(status, 0, output);
    assert.deepEqual(changes(questions), ['POST /hyperdrive/configs']);
    assert.match(questions.at(-1).said.name, /^second-shop-practice-\d{14}$/);
    assert.ok(questions.every((one) => one.checks));
  } finally { writeFileSync(file, was); }
});

test('if Cloudflare refuses, or saves something else, nothing is published and nothing secret is shown', async () => {
  const wrong = [{ caching: { disabled: false } }, { caching: {} }, { mtls: { ca_certificate_id: CERTIFICATE, sslmode: 'require' } }, { mtls: {} }, { origin: { ...origin(), user: 'postgres.other' } }, { id: null }];
  for (const env of [{ REFUSE: '/mtls_certificates' }, { REFUSE: '/hyperdrive/mtls' }, { REFUSE: '/hyperdrive/configs' }, ...wrong.map((one) => ({ CHANGE: JSON.stringify(one) }))]) {
    const { status, output, questions, commands: ran } = await publish(env);
    assert.equal(status, 1, JSON.stringify(env));
    if (env.REFUSE?.includes('mtls')) assert.match(output, /Nothing was published, and an app that's already online wasn't changed\.\n.*leave every permission on/);
    assert.match(output, env.REFUSE ? /It said: No luck/ : /didn't save the new Hyperdrive.*Nothing was published, and an app that's already online wasn't changed/);
    if (env.CHANGE) assert.deepEqual(changes(questions), ['POST /hyperdrive/configs', ...(env.CHANGE.includes('null') ? [] : ['DELETE /hyperdrive/configs/a-new-one'])], 'the wrong one is taken away again');
    assert.ok(!ran.some((line) => line.startsWith('deploy')), 'not published');
    for (const text of [output, readFileSync(join(folder, '.tmp', 'last-error.txt'), 'utf8')]) assert.doesNotMatch(text, /secret-word|publish-only|pooler\.supabase/);
  }
});

test('a password with odd characters is hidden too, however it is written', async () => {
  const password = `q"uo\\te%'`;
  const { status, output } = await publish({ REFUSE: '/hyperdrive/configs' }, `postgresql://postgres.ref:${encodeURIComponent(password)}@${HOST}:${server.port}/postgres`);
  assert.equal(status, 1);
  assert.match(output, /It said: No luck/);
  for (const text of [output, readFileSync(join(folder, '.tmp', 'last-error.txt'), 'utf8')]) {
    for (const form of [password, JSON.stringify(password).slice(1, -1), encodeURIComponent(password)]) assert.ok(!text.includes(form), form);
    assert.doesNotMatch(text, /q"uo|q\\"uo|q%22uo|te%/);
  }
});

test('any other address still connects directly, and Hyperdrive is never asked', async () => {
  const { status, output, questions, commands: ran } = await publish({}, database.url);
  assert.equal(status, 0, output);
  assert.ok(!questions.some((one) => /hyperdrive|mtls/.test(one.path)));
  assert.ok(ran.includes('secret put DATABASE_URL --env practice') && ran.includes('deploy --env practice'), ran.join('\n'));
  assert.deepEqual(['postgresql://a:b@ep-made-up.neon.tech/x', 'postgresql://a:b@supabase.co.example.com/x', 'nonsense', undefined].filter(atSupabase), []);
});

test('the app works through a Hyperdrive: it reads, saves, and sees its own saves at once', async () => {
  const app = await openApp({ hyperdrive: true });
  try {
    const lead = (await app.owner.post('/leads', { name: 'Through the door', value: 12.34 })).body;
    assert.strictEqual((await app.owner.get('/leads')).body.find((one) => one.id === lead.id).value, 12.34);
    assert.equal((await app.owner.patch(`/leads/${lead.id}`, { version: 1, changes: { stage_id: 'stage-won' } })).status, 200);
    assert.equal((await app.owner.patch(`/leads/${lead.id}`, { version: 1, changes: { name: 'Too late' } })).status, 409, 'an old copy is still refused');
  } finally { await app.close(); }
});

test("only Cloudflare's own door skips our lock, never an address that looks like one", () => {
  const door = 'postgresql://a:b@made-up.hyperdrive.local:5432/x?sslmode=disable';
  assert.equal(connectionSettings({ connectionString: door }).ssl, false);
  assert.deepEqual(connectionSettings(door).ssl, { rejectUnauthorized: true });
  const looksLikeOne = connectionSettings({ connectionString: 'postgresql://a:b@db.example.com/x?sslmode=disable' });
  assert.deepEqual(looksLikeOne.ssl, { rejectUnauthorized: true }, 'a door that leads somewhere else still gets the lock');
  for (const bad of [{}, null, { connectionString: '' }]) assert.throws(() => connectionSettings(bad), /not set up/);
});

test("Cloudflare's real tool accepts the settings we publish with", () => {
  const own = readFileSync(`${ROOT}wrangler.jsonc`, 'utf8');
  const id = 'a'.repeat(32);
  const { status, stdout, stderr } = spawnSync(process.execPath, [WRANGLER, 'deploy', '--env', 'practice', '--config', settingsWith('practice', id), '--dry-run', '--outdir', `${ROOT}.tmp/through-hyperdrive`],
    { cwd: ROOT, env: cleanEnv(), encoding: 'utf8' });
  assert.equal(status, 0, stderr);
  assert.match(stdout, new RegExp(`HYPERDRIVE[^\\n]*${id}`));
  assert.match(stdout, /practice/);
  assert.ok(readdirSync(`${ROOT}.tmp/through-hyperdrive`).includes('index.js'));
  assert.equal(readFileSync(`${ROOT}wrangler.jsonc`, 'utf8'), own, "the owner's own file is untouched");
});
