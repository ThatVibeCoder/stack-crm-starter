// Publishing with Cloudflare's real tool, and a stand-in for Cloudflare itself: whose sign-in is used, and what is already there.
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { database, folder, log, online, ours, withRealTool } from './online-app.mjs';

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

test("with Cloudflare's real tool: a .env file here can't change who asks to sign in", async () => {
  const home = join(folder, 'env-file-home');
  mkdirSync(home);
  writeFileSync(join(folder, '.env'), 'WRANGLER_CLIENT_ID=from-the-file\n');
  try {
    const { status, output, heard } = await withRealTool(home);
    assert.equal(status, 0, output);
    assert.match(output, /has settings for Cloudflare's tool: WRANGLER_CLIENT_ID\./);
    assert.doesNotMatch(output + heard.join('\n'), /from-the-file/); // it would be in the sign-in link
  } finally { rmSync(join(folder, '.env')); }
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
  assert.ok(has.heard.some((line) => /\/scripts\/client-board-practice\/versions\/v1 Bearer publish-only /.test(line)), "asked with this publish's own sign-in");
  const never = await again(undefined); // never published in this account
  assert.equal(never.status, 1);
  assert.match(never.output, /doesn't have the address after all[\s\S]*Paste the practice database's address/, never.output);
  assert.deepEqual(ours(), []);
});
