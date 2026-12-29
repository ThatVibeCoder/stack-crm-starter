// Cloudflare's answer can't be read, or the app's Hyperdrive is gone: the publish stops and changes nothing. Cloudflare is a stand-in here.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { changes, FAILED, live, NOW, OLDER, publish, settled, there } from './hyperdrive-app.mjs';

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
  // Lists with something missing inside. Once each, because every publish here takes a while.
  for (const DEPLOYMENTS of ['{"deployments":[null]}', '{"deployments":[{"versions":[{"percentage":100}]}]}']) await stops({ HAS, DEPLOYMENTS }, /didn't say what the published app uses/, '');
  for (const binding of ['null', '{"type":"secret_text"}', '{"name":"DATABASE_URL"}', '{"type":"hyperdrive","name":"HYPERDRIVE"}']) {
    writeFileSync(live, `[[${binding}]]`);
    await stops({ HAS }, /didn't say what the published app uses/, '');
  }
  writeFileSync(live, versions);
  await stops({ HAS, DEPLOYMENTS: '{"deployments":[]}' }, /Paste the practice database's address/, '');
  await stops({ HAS: there(OLDER, ['a-new-one', 'not-made-by-publishing']) }, /isn't in this Cloudflare account any more[^]*npm run practice:new-address/, '');
  writeFileSync(live, '[[]]'); // the app is there, but has no database at all
  await stops({ HAS }, /Paste the practice database's address/, '');
  // The one in use isn't on the list, so we can't tell which others are spare.
  writeFileSync(live, versions);
  const { status, questions } = await publish({ HAS: there(OLDER, FAILED), NEW: 'newer' }, undefined, 'new-address');
  assert.deepEqual([status, changes(questions)], [0, ['POST /hyperdrive/configs']]);
});
