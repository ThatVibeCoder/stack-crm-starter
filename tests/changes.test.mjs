// Database changes on a database that already has people in it. An empty one hides the mistakes that lose data.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { ROOT, differences } from '../scripts/lib.mjs';
import { startDatabase } from '../scripts/local-database.mjs';
import { everyRow, migrate, migrationFiles } from '../scripts/migrate.mjs';
import { openData } from '../src/data.js';
import { TABLES } from '../src/fields.js';

const folder = mkdtempSync(join(tmpdir(), 'client-board-changes-'));
after(() => rmSync(folder, { recursive: true, force: true }));
const FIRST = '0001_start.sql';
// A folder of database changes: the real first one, plus whatever a test wants to try.
function only(name, extra) {
  const place = join(folder, name);
  mkdirSync(place);
  copyFileSync(`${ROOT}migrations/${FIRST}`, join(place, FIRST));
  for (const [file, sql] of Object.entries(extra)) writeFileSync(join(place, file), sql);
  return place;
}

async function filled() {
  const database = await startDatabase();
  await migrate(database.db, 'practice', only(`first-${crypto.randomUUID()}`, {}));
  await database.db.query(readFileSync(`${ROOT}tests/filled-0001.sql`, 'utf8'));
  return database;
}
async function everything(db) {
  const found = {};
  for (const table of TABLES) {
    const { rows: [{ here }] } = await db.query('SELECT to_regclass($1) IS NOT NULL AS here', [table]); // a new one isn't there yet before its change has run
    found[table] = here ? (await db.query(`SELECT * FROM ${table} ORDER BY id`)).rows : [];
  }
  return found;
}
// New columns are fine. Every old value has to still be there. A change that means to alter some needs its own check here.
const lost = (was, now) => TABLES.flatMap((table) => differences(was[table], now[table].map((row) => {
  const old = was[table].find(({ id }) => id === row.id);
  return old ? Object.fromEntries(Object.entries(row).filter(([key]) => key in old)) : row;
})).map((line) => `${table} ${line}`));

test('every database change so far keeps everyone in a filled database, and the app still works on it', async () => {
  const { db, close } = await filled();
  try {
    const was = await everything(db);
    assert.ok(was.leads.length > 500);
    await migrate(db, 'practice');
    assert.deepEqual((await db.query('SELECT name FROM schema_changes ORDER BY name')).rows.map((row) => row.name), migrationFiles());
    assert.deepEqual(lost(was, await everything(db)), []);
    const data = await openData(db, 'olive@example.com', 'practice');
    assert.equal((await data.listLeads()).length, was.leads.filter((lead) => !lead.deleted_at).length);
    assert.equal((await data.saveLead('many-1', { version: 1, changes: { stage_id: 'stage-won' } })).made_client, 'Lead 1');
  } finally { await close(); }
});

test('the backup made just before an update works on a database that is still behind, and loads into the newer app', async () => {
  const { db, close } = await filled();
  try {
    const copy = await everyRow(db);
    assert.deepEqual([copy.counts.clients > 0, copy.counts.leads > 500, 'months' in copy.tables], [true, true, false]);
    const file = join(folder, 'behind.json');
    writeFileSync(file, JSON.stringify(copy));
    const check = spawnSync(process.execPath, ['scripts/restore-check.mjs', file], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, CLIENT_BOARD_BACKUPS: folder } });
    assert.equal(check.status, 0, check.stderr);
    await migrate(db, 'practice');
    assert.deepEqual(Object.keys((await everyRow(db)).tables), TABLES);
  } finally { await close(); }
});

test('the check above would notice lost people, notes or places', async () => {
  const { db, close } = await filled();
  try {
    const was = await everything(db);
    await migrate(db, 'practice', only('careless', { '0002_careless.sql': "DELETE FROM leads WHERE id = 'many-7'; UPDATE leads SET staff_notes = '' WHERE id = 'many-8'; ALTER TABLE leads ALTER COLUMN position TYPE REAL; UPDATE clients SET name = upper(name) WHERE id = 'client-1'" }));
    assert.deepEqual(lost(was, await everything(db)), ['clients client-1: name is different', 'leads many-7: missing', 'leads many-8: staff_notes is different']);
  } finally { await close(); }
});

test('a change that fails halfway leaves the database exactly as it was', async () => {
  const { db, close } = await filled();
  try {
    const was = await everything(db);
    const bad = only('bad', { '0002_fine.sql': 'ALTER TABLE leads ADD COLUMN extra TEXT', '0003_bad.sql': "UPDATE leads SET name = 'Gone'; ALTER TABLE leads ADD CONSTRAINT nope CHECK (value > 100)" });
    await assert.rejects(migrate(db, 'practice', bad), /nope/);
    assert.deepEqual(await everything(db), was);
    const noLost = only('no-lost', { '0002_no_lost.sql': "UPDATE stages SET kind = 'open' WHERE kind = 'lost'" });
    await assert.rejects(migrate(db, 'practice', noLost), /exactly one lost stage/);
    assert.deepEqual(await everything(db), was);
  } finally { await close(); }
});

test('renaming one stage and adding another moves nobody', async () => {
  const { db, close } = await filled();
  try {
    const was = await everything(db);
    await migrate(db, 'practice', only('stages', { '0002_stages.sql': "UPDATE stages SET name = 'Booked' WHERE name = 'Talking'; INSERT INTO stages (id, account_id, name, kind, color, position) SELECT gen_random_uuid(), id, 'No-show', 'open', 'pink', 3.5 FROM accounts" }));
    const now = await everything(db);
    assert.deepEqual(now.leads, was.leads);
    const { stages } = await (await openData(db, 'sam@example.com', 'practice')).me();
    assert.deepEqual(stages.map((stage) => stage.name), ['New', 'Booked', 'Proposal', 'No-show', 'Won', 'Lost']);
  } finally { await close(); }
});
