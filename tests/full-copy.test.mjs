// Is a full copy the same as when it was made, and does every value in it come back exactly?
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { ROOT } from '../scripts/lib.mjs';
import { fullCopy } from '../src/full-copy.js';
import { appCopy, changed, olderKind, restoreCheck, runOwn } from './app-copy.mjs';
import { openApp } from './helpers.mjs';

let app, full;
before(async () => { app = await openApp(); full = (await app.owner.post('/export', {})).body; });
after(() => app.close());
const refused = (copy, says, what) => {
  const { status, output, sql } = restoreCheck(ROOT, copy);
  assert.deepEqual([status, sql], [1, undefined], `${what}: ${output}`);
  assert.match(output, says, what);
  assert.doesNotMatch(output, /can be restored|\n\s+at /, what);
};

test('a file that was edited, or mixed with another, is noticed first', () => {
  assert.equal(restoreCheck(ROOT, full).status, 0);
  for (const [what, change] of [
    ['one note changed', (copy) => { copy.tables.clients[0].staff_notes = 'someone else'; }],
    ['a client gone, and the count lowered to match', (copy) => { copy.tables.clients.pop(); copy.counts.clients -= 1; }],
    ['another date', (copy) => { copy.exported_at = '2026-01-01T00:00:00.000Z'; }],
    ['no fingerprint', (copy) => { delete copy.fingerprint; }],
  ]) {
    const copy = structuredClone(full);
    change(copy);
    refused(copy, /not the same as when it was made/, what);
  }
});

test('a copy that should have a list of its database changes stops without one', async () => {
  const noSteps = (copy) => copy.tables.clients.forEach((row) => { delete row.next_step; delete row.next_step_date; });
  for (const [what, change] of [
    ['an empty list', (copy) => { noSteps(copy); copy.changes = []; }],
    ['no list', (copy) => { noSteps(copy); delete copy.changes; }],
    ['something else', (copy) => { copy.changes = 'all of them'; }],
  ]) refused(await changed(full, change), /doesn't say which database changes it had/, what);
  // Only the clients lost it. The leads still have the phone that came with the same change.
  refused(await changed(full, (copy) => { noSteps(copy); copy.changes = copy.changes.filter((name) => !name.startsWith('0002')); }), /damaged\. It has phone in leads/, 'one gone from the list');
  refused(await changed(full, (copy) => { copy.changes.push('0999_newer.sql'); }), /doesn't know: 0999_newer\.sql.*\n.*Use the version of the app that made this file/, 'from a newer app');

  // The kind of file from before there was a list is still taken, and says what it can't tell.
  const older = olderKind(full);
  noSteps(older);
  const { status, output } = restoreCheck(ROOT, older);
  assert.equal(status, 0, output);
  assert.match(output, /can't tell if it was\nedited[^]*clients: this copy is from before next_step, so that starts out empty/);
});

test('a field with a number in its name is restored, and an app without it doesn\'t call the file damaged', async () => {
  const own = { '9998_own_zz_a.sql': "ALTER TABLE clients ADD COLUMN own_zz_address_2 TEXT NOT NULL DEFAULT ''" };
  const mine = await openApp();
  try {
    await runOwn(mine.db, own);
    await mine.db.query("UPDATE clients SET own_zz_address_2 = 'Floor 2'");
    const copy = (await mine.owner.post('/export', {})).body;
    const { status, output, sql } = restoreCheck(appCopy(own), copy);
    assert.equal(status, 0, output);
    assert.match(sql, /own_zz_address_2.*'Floor 2'/);
    refused(copy, /doesn't know: 9998_own_zz_a\.sql[^]*Use the version of the app that made this file/, 'an app without the field');
  } finally { await mine.close(); }
});

test('very big numbers in the owner\'s own fields come back exactly', async () => {
  const own = { '9998_own_zz_a.sql': `ALTER TABLE clients ADD COLUMN own_zz_ad BIGINT NOT NULL DEFAULT 0, ADD COLUMN own_zz_rate NUMERIC(24, 6) NOT NULL DEFAULT 0,
    ADD COLUMN own_zz_price NUMERIC(12, 2), ADD COLUMN own_zz_vip BOOLEAN NOT NULL DEFAULT FALSE, ADD COLUMN own_zz_size DOUBLE PRECISION, ADD COLUMN own_zz_none INTEGER DEFAULT 3` };
  const mine = await openApp();
  try {
    await runOwn(mine.db, own);
    await mine.db.query("UPDATE clients SET own_zz_ad = 120210000000000123, own_zz_rate = 123456789012345.123456, own_zz_price = 10.50, own_zz_vip = TRUE, own_zz_size = 1e-7, own_zz_none = NULL");
    await mine.db.query("UPDATE clients SET own_zz_ad = -9007199254740993, own_zz_size = 'NaN' WHERE id = 'client-1'");
    const copy = (await mine.owner.post('/export', {})).body;
    const { id: _, ...values } = Object.fromEntries(Object.entries(copy.tables.clients.find((row) => row.id === 'client-2')).filter(([key]) => /^(id|own_zz_)/.test(key)));
    assert.deepEqual(values, { own_zz_ad: '120210000000000123', own_zz_rate: '123456789012345.123456', own_zz_price: 10.5, own_zz_vip: true, own_zz_size: 1e-7, own_zz_none: null });
    const { status, output, sql } = restoreCheck(appCopy(own), copy);
    assert.equal(status, 0, output);

    // Loaded into another database, every value is the same in the database's own words.
    const other = await openApp({ madeUpData: false });
    try {
      await runOwn(other.db, own);
      await other.db.query(sql);
      const inWords = async (db) => (await db.query('SELECT row_to_json(clients)::text AS words FROM clients ORDER BY id')).rows.map((row) => row.words);
      assert.match((await inWords(other.db)).join(), /120210000000000123.*123456789012345\.123456/);
      assert.deepEqual(await inWords(other.db), await inWords(mine.db));
    } finally { await other.close(); }
  } finally { await mine.close(); }
});

test('dates, times, JSON and lists in the owner\'s own fields come back exactly, wherever the server is', async () => {
  const fields = ['own_zz_at TIMESTAMPTZ', 'own_zz_seen TIMESTAMP', 'own_zz_day DATE', 'own_zz_wait INTERVAL', 'own_zz_more JSONB', 'own_zz_tags TEXT[]', 'own_zz_file BYTEA', 'own_zz_size DOUBLE PRECISION'].map((field) => `ALTER TABLE clients ADD COLUMN ${field}`);
  const own = { '9998_own_zz_a.sql': fields.join('; ') };
  const mine = await openApp();
  try {
    await runOwn(mine.db, own);
    await mine.db.query(`UPDATE clients SET own_zz_at = '2026-12-28 19:00:00.123456-05', own_zz_seen = '2026-12-28 19:00:00.123456', own_zz_day = '2026-12-28', own_zz_wait = '1 day 02:03:04',
      own_zz_more = '{"by": "O''Brien", "ad": 120210000000000123}', own_zz_file = '\\x00ff27', own_zz_size = 0.30000000000000004, own_zz_tags = ARRAY['a, b', 'say "hi"', NULL] WHERE id <> 'client-1'`);
    const copy = (await mine.owner.post('/export', {})).body;
    const folder = appCopy(own);
    const { status, output, sql } = restoreCheck(folder, copy);
    assert.equal(status, 0, output);
    // The same from a server that is set to another place and writes its dates another way.
    await mine.db.query("SET TimeZone = 'Asia/Tokyo'; SET DateStyle = 'German'; SET bytea_output = 'escape'; SET extra_float_digits = 0");
    const elsewhere = (await mine.owner.post('/export', {})).body;
    assert.deepEqual(elsewhere.tables.clients, copy.tables.clients);
    assert.equal(copy.tables.clients.find((row) => row.id === 'client-2').own_zz_at, '2026-12-29 00:00:00.123456+00');
    const other = await openApp({ madeUpData: false });
    try {
      await runOwn(other.db, own);
      await other.db.query(sql);
      const inWords = async (db) => { await db.query("SET TimeZone = 'UTC'; SET DateStyle = 'ISO'; SET bytea_output = 'hex'; SET extra_float_digits = 1"); return (await db.query('SELECT row_to_json(clients)::text AS words FROM clients ORDER BY id')).rows; };
      assert.deepEqual(await inWords(other.db), await inWords(mine.db));
    } finally { await other.close(); }
  } finally { await mine.close(); }
});

test('no full copy is made of a database that lost its list of changes', async () => {
  await assert.rejects(fullCopy({ clients: [] }, [], 'now'), /lost its list of the changes it had.*nothing was saved/);
  await assert.rejects(fullCopy({ clients: [] }, ['9001_own_zz_a.sql'], 'now'), /lost its list/);
});

test('a file that an editor saved again, with a mark at the start, is still read', () => {
  const { status, output } = restoreCheck(ROOT, full, '\uFEFF');
  assert.equal(status, 0, output);
});
