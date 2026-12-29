// The published app with a Supabase database: reached through Cloudflare's Hyperdrive. Cloudflare is a stand-in here.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { settingsWith } from '../scripts/hyperdrive.mjs';
import { ROOT, WRANGLER, cleanEnv } from '../scripts/lib.mjs';
import { atSupabase, connectionSettings, reason } from '../src/db.js';
import { CERTIFICATE, changes, database, FAILED, folder, HOST, inUse, live, NOW, OLDER, publish, server, settled, signer, there } from './hyperdrive-app.mjs';
import { openApp } from './helpers.mjs';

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
  const connect = () => {};
  assert.equal(connectionSettings({ connectionString: door, connect }).ssl, false);
  assert.equal(connectionSettings({ connectionString: 'postgresql://a:b@any-name-cloudflare-makes-up:5432/x', connect }).ssl, false, 'a published app gets a name we have never seen');
  assert.deepEqual(connectionSettings({ connectionString: door }).ssl, { rejectUnauthorized: true }, 'the right name without the real door gets the lock');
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

test('the log says why it could not connect, without any part of the address', () => {
  const settings = connectionSettings('postgresql://made-up-user:p%40ss%2Fword@db.example.com:5432/made-up-data');
  const said = reason(new Error('no entry for made-up-user p@ss/word p%40ss%2Fword at db.example.com, made-up-data, postgresql://a:b@c/d: Connection terminated'), settings);
  assert.match(said, /Connection terminated/);
  assert.doesNotMatch(said, /made-up|p@ss|p%40|example|a:b/);
  assert.equal(reason(new Error(''), settings), 'no message');
});
