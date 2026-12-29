// Publishing with Cloudflare's real tool, and a stand-in for Cloudflare itself: what is already there.
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { folder, log, online, ours, withRealTool } from './online-app.mjs';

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
  assert.ok(has.heard.some((line) => /\/scripts\/client-board-practice\/versions\/v1 Bearer publish-only /.test(line)), "asked with this publish's own sign-in");
  const never = await again(undefined); // never published in this account
  assert.equal(never.status, 1);
  assert.match(never.output, /doesn't have the address after all[\s\S]*Paste the practice database's address/, never.output);
  assert.deepEqual(ours(), []);
});
