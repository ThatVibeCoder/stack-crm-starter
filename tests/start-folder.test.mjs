// Only one app at a time may use a folder's database.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT } from '../scripts/lib.mjs';
import { claimFolder } from '../scripts/one-at-a-time.mjs';
import { folder, freePort } from './start-app.mjs';

test('one folder, one app: something left over never locks anyone out, and a running app always does', async () => {
  const state = join(folder, 'claimed');
  mkdirSync(state);
  writeFileSync(join(state, 'in-use'), String(process.pid)); // an older version's file, with a number that is now some other program's
  const left = (note) => {
    for (const name of readdirSync(state).filter((one) => /^in-use-/.test(one))) rmSync(join(state, name), { recursive: true });
    mkdirSync(join(state, 'in-use-7'));
    if (note !== null) writeFileSync(join(state, 'in-use-7', 'door'), note);
  };
  const other = createServer((socket) => socket.end('hello')).listen(0, '127.0.0.1'); // some other program has that port now
  const paused = createServer(() => {}).listen(0, '127.0.0.1'); // answers the door but says nothing
  await Promise.all([other, paused].map((server) => new Promise((resolve) => (server.listening ? resolve() : server.once('listening', resolve)))));
  try {
    for (const old of [null, '', '0', String(process.pid), `${await freePort()}-abc`, `${other.address().port}-abc`, '99999-abc']) {
      left(old);
      const { letGo } = await claimFolder(state);
      assert.ok(letGo, `"${old}" is left over`);
      assert.ok((await claimFolder(state)).runningIn, 'now it is running');
      assert.deepEqual(readdirSync(state).sort(), ['in-use', 'in-use-8'], 'nothing piles up');
      letGo();
    }
    left(`${paused.address().port}-abc`);
    assert.ok((await claimFolder(state)).runningIn, 'may be the app, paused');
  } finally { other.close(); paused.close(); }
});

test('one folder, one app: with many starting at the same moment, over and over, only ever one gets in', async () => {
  const state = join(folder, 'crowd');
  mkdirSync(state);
  const crowd = await Promise.all([1, 2, 3, 4].map(() => new Promise((resolve) => {
    const child = spawn(process.execPath, [`${ROOT}tests/claim-worker.mjs`, state, '60'], { stdio: ['ignore', 'ignore', 'pipe'] });
    let said = '';
    child.stderr.on('data', (data) => { said += data; });
    child.once('close', (status) => resolve({ status, said }));
  })));
  assert.deepEqual(crowd, Array(4).fill({ status: 0, said: '' })); // 240 turns, each one after an app that just ended
});
