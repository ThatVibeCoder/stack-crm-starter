// Publishing with Cloudflare's real tool, and a stand-in for Cloudflare itself: what it says when signing out goes wrong.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { folder, ours, temporary, withRealTool } from './online-app.mjs';

test("with Cloudflare's real tool: the connection drops in the middle, and it doesn't pretend it signed out", async () => {
  const home = join(folder, 'empty-home');
  mkdirSync(home);
  const { status, output, heard } = await withRealTool(home, (at) => ({ DROP: `${at}/drop` }));
  assert.equal(status, 1);
  assert.ok(heard.some((line) => line.startsWith('/token')) && heard.at(-1).startsWith('/drop'), 'it was signed in, and then cut off');
  const kept = [home, temporary].flatMap((place) => readdirSync(place, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => join(one.parentPath, one.name)));
  assert.deepEqual(kept.filter((file) => readFileSync(file, 'utf8').includes('publish-only')), [], `no sign-in is left on this computer\n${output}`);
  assert.deepEqual(ours(), []);
  assert.doesNotMatch(output, /signed out|was told/i);
  assert.match(output, /deleted from this computer, but Cloudflare did not confirm that it is cancelled/);
});

test("with Cloudflare's real tool: Cloudflare answers the cancel with an error, so it doesn't say it was cancelled", async () => {
  const home = join(folder, 'refused-home');
  mkdirSync(home);
  const { status, output, heard } = await withRealTool(home, undefined, undefined, 500);
  assert.equal(status, 0, output);
  assert.ok(heard.some((line) => line.startsWith('/revoke')));
  assert.match(output, /deleted from this computer, but Cloudflare did not confirm that it is cancelled/);
  assert.doesNotMatch(output, /was told/);
  assert.deepEqual(ours(), []);
});
