// An owner adds a field of their own. The full copies they made before that still have to load, and damage still has to show.
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { before, test } from 'node:test';
import { ROOT } from '../scripts/lib.mjs';
import { OWN_CHANGES } from '../src/own-changes.js';
import { appCopy, changed, olderKind, restoreCheck, runOwn } from './app-copy.mjs';
import { openApp } from './helpers.mjs';

const OWN = '9999_own_zz_last_visit.sql';
let full, folder;
before(async () => {
  // A full copy from this app, and then a copy of the app where the owner has added a field.
  const app = await openApp();
  try { full = (await app.owner.post('/export', {})).body; } finally { await app.close(); }
  folder = appCopy({ [OWN]: "ALTER TABLE clients ADD COLUMN own_zz_last_visit TEXT NOT NULL DEFAULT '', ADD COLUMN own_zz_visits INTEGER NOT NULL DEFAULT 0;" });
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
    assert.match(output, /clients: this copy is from before own_zz_last_visit, so that starts out empty for everyone/, what);
    assert.match(output, /before own_zz_visits, so that starts out as 0 for everyone/, what);
    assert.match(output, /Everything in this file can be restored/, what);
  }
});

test('a full copy with the owner\'s field in it loads, with nothing to say about it', async () => {
  const { status, output } = await check((copy) => { copy.changes.push(OWN); everyClient((row, i) => Object.assign(row, { own_zz_last_visit: `2026-12-0${i + 1}`, own_zz_visits: i }))(copy); });
  assert.equal(status, 0, output);
  assert.doesNotMatch(output, /is from before/);
});

test('only a newer field of the owner\'s own may be missing', async () => {
  const filled = { own_zz_last_visit: '2026-12-01', own_zz_visits: 1 };
  for (const [what, change, says] of [
    ['their field, from only some rows', (copy) => { copy.changes.push(OWN); Object.assign(copy.tables.clients[0], filled); }, /own_zz_last_visit is different/],
    ['their field, in a copy that says it can\'t have it', (copy) => Object.assign(copy.tables.clients[0], filled), /damaged\. It has own_zz_last_visit in clients/],
    ['their field, from a copy that says it had it', (copy) => { copy.changes.push(OWN); }, /own_zz_last_visit is different/],
    ['a field of ours, from every row', everyClient((row) => { delete row.staff_notes; }), /staff_notes is different/],
    ['a table', (copy) => { delete copy.tables.leads; }, /Missing or damaged: leads/],
  ]) {
    const { status, output, sql } = await check(change);
    assert.deepEqual([status, sql], [1, undefined], `${what}: ${output}`);
    assert.match(output, says, what);
    assert.doesNotMatch(output, /can be restored/, what);
  }
});

test('a table of the owner\'s own: it comes back exactly, and an older full copy may miss it', async () => {
  const own = { '9998_own_zz_visits.sql': `CREATE TABLE own_zz_visits (id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts (id), client_id TEXT REFERENCES clients (id) ON DELETE SET NULL, at TIMESTAMPTZ, day DATE, more JSONB, places NUMERIC(24, 6), who TEXT[]);
    ALTER TABLE own_zz_visits ENABLE ROW LEVEL SECURITY` };
  const theirs = appCopy(own, { tables: ['own_zz_visits'] });
  const older = restoreCheck(theirs, full);
  assert.ok(older.status === 0 && older.sql, older.output);
  assert.match(older.output, /own_zz_visits: this copy is from before that table, so it starts out empty/);

  // The export is made by the built app, which doesn't have the table. So this puts the rows in as the export reads them.
  const app = await openApp();
  let rows;
  try {
    await runOwn(app.db, own);
    await app.db.query(`INSERT INTO own_zz_visits VALUES ('visit-1', 'acct-demo', 'client-1', '2026-12-28 19:00:00.123456-05', '2026-12-28', '{"with": "O''Brien", "id": 120210000000000123}', 123456789012345.123456, ARRAY['a, b', NULL]), ('visit-2', 'acct-demo', NULL, NULL, NULL, NULL, NULL, NULL)`);
    ({ rows } = await app.db.query('SELECT * FROM own_zz_visits ORDER BY id'));
  } finally { await app.close(); }
  const having = await changed(full, (copy) => { copy.changes.push('9998_own_zz_visits.sql'); copy.tables.own_zz_visits = rows; copy.counts.own_zz_visits = 2; });
  const good = restoreCheck(theirs, having);
  assert.equal(good.status, 0, good.output);
  assert.match(good.output, /own_zz_visits: 2 in the file, 2 restored, every field the same/);
  assert.match(good.sql, /INSERT INTO own_zz_visits .*00\.123456.*120210000000000123.*123456789012345\.123456/);

  const gone = (name) => (copy) => { delete copy.tables[name]; delete copy.counts[name]; };
  for (const [what, copy, says] of [
    ['it should have had it', await changed(having, gone('own_zz_visits')), /Missing or damaged: own_zz_visits/],
    ['a table of the app\'s own', await changed(full, gone('leads')), /Missing or damaged: leads/],
    ['only the count is left', await changed(full, (one) => { one.counts.own_zz_visits = 2; }), /Missing or damaged: own_zz_visits/],
    ['rows its list says it can\'t have', await changed(having, (one) => { one.changes.pop(); }), /damaged\. It has rows in own_zz_visits/],
    ['too old to have a list', olderKind(full), /no own_zz_visits\. It is too old to say/],
  ]) {
    const { status, output, sql } = restoreCheck(theirs, copy);
    assert.deepEqual([status, sql], [1, undefined], `${what}: ${output}`);
    assert.match(output, says, what);
  }
});
