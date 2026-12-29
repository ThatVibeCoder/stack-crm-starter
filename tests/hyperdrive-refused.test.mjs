// Cloudflare refuses, is full, or saves something else: nothing is published, and nothing secret is shown. Cloudflare is a stand-in here.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { CERTIFICATE, changes, FAILED, folder, HOST, inUse, NOW, OLDER, origin, publish, server, settled, there } from './hyperdrive-app.mjs';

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
