// Which database a published app with a Supabase address uses, when it is moved, changed or published from somewhere else. Cloudflare is
// a stand-in here.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { changes, database, FAILED, folder, inUse, LAST, live, NOW, OLDER, publish, settled, there } from './hyperdrive-app.mjs';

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
