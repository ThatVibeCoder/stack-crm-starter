// An owner adds a field of their own. The full copies they made before that still have to load, and damage still has to show.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { ROOT } from '../scripts/lib.mjs';
import { OWN_CHANGES } from '../src/own-changes.js';
import { openApp } from './helpers.mjs';

const OWN = '9999_own_last_visit.sql';
const folder = mkdtempSync(join(tmpdir(), 'client-board-own-'));
const backups = mkdtempSync(join(tmpdir(), 'client-board-kept-')); // never inside the app's folder
after(() => { for (const one of [folder, backups]) rmSync(one, { recursive: true, force: true }); });
let full;
before(async () => {
  // A full copy from this app, and then a copy of the app where the owner has added a field.
  const app = await openApp();
  try { full = (await app.owner.post('/export', {})).body; } finally { await app.close(); }
  for (const name of ['scripts', 'src', 'migrations', 'package.json']) cpSync(`${ROOT}${name}`, join(folder, name), { recursive: true });
  mkdirSync(join(folder, 'node_modules'));
  for (const name of readdirSync(`${ROOT}node_modules`).filter((one) => !one.startsWith('.'))) symlinkSync(`${ROOT}node_modules/${name}`, join(folder, 'node_modules', name), 'junction');
  writeFileSync(join(folder, 'migrations', OWN), "ALTER TABLE clients ADD COLUMN own_last_visit TEXT NOT NULL DEFAULT '', ADD COLUMN own_visits INTEGER NOT NULL DEFAULT 0;");
  const list = join(folder, 'src', 'own-changes.js');
  writeFileSync(list, readFileSync(list, 'utf8').replace('];', `  '${OWN}',\n];`));
});
function check(change) {
  const copy = structuredClone(full);
  change(copy);
  writeFileSync(join(folder, 'copy.json'), JSON.stringify(copy));
  const kept = mkdtempSync(join(backups, 'kept-'));
  const run = spawnSync(process.execPath, ['scripts/restore-check.mjs', 'copy.json'], { cwd: folder, encoding: 'utf8', env: { ...process.env, CLIENT_BOARD_BACKUPS: kept } });
  return { status: run.status, output: run.stdout + run.stderr, saved: readdirSync(kept).length };
}
const everyClient = (act) => (copy) => copy.tables.clients.forEach(act);

test('a full copy says which database changes its rows had', () => {
  assert.deepEqual(full.changes, readdirSync(`${ROOT}migrations`).filter((name) => name.endsWith('.sql')).sort());
  assert.deepEqual(full.changes.filter((name) => name >= '9'), OWN_CHANGES);
});

test('a full copy from before the owner added a field still loads, and says what starts out empty', () => {
  for (const [what, change] of [['it says which changes it had', () => {}], ['it is from before that was written down', (copy) => { delete copy.changes; }]]) {
    const { status, output, saved } = check(change);
    assert.deepEqual([status, saved], [0, 1], `${what}: ${output}`);
    assert.match(output, /clients: this copy is from before own_last_visit, so that starts out empty for everyone/, what);
    assert.match(output, /before own_visits, so that starts out as 0 for everyone/, what);
    assert.match(output, /Everything in this file can be restored/, what);
  }
});

test('a full copy with the owner\'s field in it loads, with nothing to say about it', () => {
  const { status, output } = check((copy) => { copy.changes.push(OWN); everyClient((row, i) => Object.assign(row, { own_last_visit: `2026-12-0${i + 1}`, own_visits: i }))(copy); });
  assert.equal(status, 0, output);
  assert.doesNotMatch(output, /is from before/);
});

test('only a newer field of the owner\'s own may be missing', () => {
  const filled = { own_last_visit: '2026-12-01', own_visits: 1 };
  for (const [what, change, says] of [
    ['their field, from only some rows', (copy) => Object.assign(copy.tables.clients[0], filled), /own_last_visit is different/],
    ['their field, from a copy that says it had it', (copy) => { copy.changes.push(OWN); }, /own_last_visit is different/],
    ['a field of ours, from every row', everyClient((row) => { delete row.staff_notes; }), /staff_notes is different/],
    ['a table', (copy) => { delete copy.tables.leads; }, /Missing or damaged: leads/],
    ['the list of changes', (copy) => { copy.changes = 'all of them'; }, /list of database changes can't be read/],
  ]) {
    const { status, output, saved } = check(change);
    assert.deepEqual([status, saved], [1, 0], `${what}: ${output}`);
    assert.match(output, says, what);
    assert.doesNotMatch(output, /can be restored/, what);
  }
});
