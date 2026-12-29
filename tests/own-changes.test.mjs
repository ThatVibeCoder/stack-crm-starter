// An owner adds a field of their own. The full copies they made before that still have to load, and damage still has to show.
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { before, test } from 'node:test';
import { ROOT } from '../scripts/lib.mjs';
import { OWN_CHANGES } from '../src/own-changes.js';
import { appCopy, changed, olderKind, restoreCheck } from './app-copy.mjs';
import { openApp } from './helpers.mjs';

const OWN = '9999_own_last_visit.sql';
let full, folder;
before(async () => {
  // A full copy from this app, and then a copy of the app where the owner has added a field.
  const app = await openApp();
  try { full = (await app.owner.post('/export', {})).body; } finally { await app.close(); }
  folder = appCopy({ [OWN]: "ALTER TABLE clients ADD COLUMN own_last_visit TEXT NOT NULL DEFAULT '', ADD COLUMN own_visits INTEGER NOT NULL DEFAULT 0;" });
});
const check = async (change) => restoreCheck(folder, await changed(full, change));
const everyClient = (act) => (copy) => copy.tables.clients.forEach(act);

test('a full copy says which database changes its rows had', () => {
  assert.deepEqual(full.changes, readdirSync(`${ROOT}migrations`).filter((name) => name.endsWith('.sql')).sort());
  assert.deepEqual(full.changes.filter((name) => name >= '9'), OWN_CHANGES);
});

test('a full copy from before the owner added a field still loads, and says what starts out empty', () => {
  for (const [what, copy] of [['it says which changes it had', full], ['it is from before that was written down', olderKind(full)]]) {
    const { status, output, sql } = restoreCheck(folder, copy);
    assert.ok(status === 0 && sql, `${what}: ${output}`);
    assert.match(output, /clients: this copy is from before own_last_visit, so that starts out empty for everyone/, what);
    assert.match(output, /before own_visits, so that starts out as 0 for everyone/, what);
    assert.match(output, /Everything in this file can be restored/, what);
  }
});

test('a full copy with the owner\'s field in it loads, with nothing to say about it', async () => {
  const { status, output } = await check((copy) => { copy.changes.push(OWN); everyClient((row, i) => Object.assign(row, { own_last_visit: `2026-12-0${i + 1}`, own_visits: i }))(copy); });
  assert.equal(status, 0, output);
  assert.doesNotMatch(output, /is from before/);
});

test('only a newer field of the owner\'s own may be missing', async () => {
  const filled = { own_last_visit: '2026-12-01', own_visits: 1 };
  for (const [what, change, says] of [
    ['their field, from only some rows', (copy) => { copy.changes.push(OWN); Object.assign(copy.tables.clients[0], filled); }, /own_last_visit is different/],
    ['their field, in a copy that says it can\'t have it', (copy) => Object.assign(copy.tables.clients[0], filled), /damaged\. It has own_last_visit in clients/],
    ['their field, from a copy that says it had it', (copy) => { copy.changes.push(OWN); }, /own_last_visit is different/],
    ['a field of ours, from every row', everyClient((row) => { delete row.staff_notes; }), /staff_notes is different/],
    ['a table', (copy) => { delete copy.tables.leads; }, /Missing or damaged: leads/],
  ]) {
    const { status, output, sql } = await check(change);
    assert.deepEqual([status, sql], [1, undefined], `${what}: ${output}`);
    assert.match(output, says, what);
    assert.doesNotMatch(output, /can be restored/, what);
  }
});
