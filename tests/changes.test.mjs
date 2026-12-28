// Database changes on a database that already has people in it. An empty one hides the mistakes that lose data.
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { ROOT, differences } from '../scripts/lib.mjs';
import { startDatabase } from '../scripts/local-database.mjs';
import { checkList, migrate, migrationFiles, takesAway } from '../scripts/migrate.mjs';
import { openData } from '../src/data.js';
import { openDatabase } from '../src/db.js';
import { TABLES } from '../src/fields.js';
import { openApp, token } from './helpers.mjs';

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
  for (const table of TABLES) found[table] = (await db.query(`SELECT * FROM ${table} ORDER BY id`)).rows;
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

test('the app stays closed on a filled database that is behind, says so to each person, and opens once it is updated', async () => {
  const { db, close } = await filled();
  try {
    const next = only('next', { '0002_next.sql': "ALTER TABLE leads ADD COLUMN phone TEXT NOT NULL DEFAULT ''" });
    const needed = migrationFiles(next); // what a newer app would ask for
    const was = await everything(db);
    const open = (who, copy = 'practice') => openData(db, `${who}@example.com`, copy, needed);
    const refused = async (...args) => { const error = await open(...args).then(() => assert.fail('it opened'), (e) => e); assert.equal(error.status, 503); return error.message; };
    assert.match(await refused('olive'), /newer than its database.*closed loses nothing.*npm run practice:db/);
    for (const who of ['sam', 'nobody']) {
      const message = await refused(who);
      assert.match(message, /closed for now.*closed loses nothing.*tell the owner/, who);
      assert.doesNotMatch(message, /npm|run|Terminal|database/, 'nothing they can\'t do anything about');
    }
    assert.match(await refused('olive', 'real'), /different copy/, 'the wrong database is still the bigger problem');
    assert.deepEqual(await everything(db), was, 'refusing changes nothing');

    await migrate(db, 'practice', next);
    assert.equal((await (await open('sam')).listLeads()).length, was.leads.filter((lead) => !lead.deleted_at).length);
    assert.deepEqual(lost(was, await everything(db)), []);
    // And the app from before the change still works on it, until the new one is published.
    const older = await openData(db, 'sam@example.com', 'practice', [FIRST]);
    assert.equal((await older.saveLead('many-1', { version: 1, changes: { name: 'Still works' } })).name, 'Still works');
  } finally { await close(); }
});

test('the published app on a filled database: closed the moment it is behind, even in the middle of a day, and open again after', async () => {
  const { db, url, close } = await filled();
  await migrate(db, 'practice');
  const app = await openApp({ vars: { DATABASE_URL: url } });
  try {
    const save = (version) => app.staff.patch('/leads/many-1', { version, changes: { name: `Name ${version}` } });
    assert.equal((await save(1)).status, 200);
    const was = await everything(db);
    const { rows: [last] } = await db.query('DELETE FROM schema_changes WHERE name = (SELECT max(name) FROM schema_changes) RETURNING *'); // as after going back to an earlier time
    const refused = await save(2);
    assert.deepEqual([refused.status, /tell the owner/.test(refused.body.error) && !/npm/.test(refused.body.error)], [503, true]);
    for (const path of ['/me', '/leads', '/history']) assert.match((await app.owner.get(path)).body.error, /npm run practice:db/, path);
    assert.equal((await app.owner.post('/export', {})).status, 503);
    const page = await app.raw('/', { headers: { 'cf-access-jwt-assertion': await token('olive@example.com'), accept: 'text/html' } });
    assert.equal(page.status, 503);
    assert.match(await page.text(), /Not open.*npm run practice:db/s);
    assert.equal((await (await app.as('nobody@example.com')).get('/me')).status, 503);
    assert.deepEqual(await everything(db), was);
    await db.query('INSERT INTO schema_changes (name, applied_at) VALUES ($1, $2)', [last.name, last.applied_at]);
    assert.equal((await save(2)).status, 200);
  } finally { await app.close(); await close(); }

  const empty = await startDatabase();
  const fresh = await openApp({ vars: { DATABASE_URL: empty.url } });
  try { assert.deepEqual(await fresh.owner.get('/me'), { status: 503, body: { error: 'The database for this app is not set up yet.' } }); } finally { await fresh.close(); await empty.close(); }
});

test('the check comes before anyone\'s data is read, and if it fails the app is closed in plain words', async () => {
  const { db, close } = await filled();
  try {
    const asked = [];
    const watched = { query: (text, values) => { asked.push(text); return db.query(text, values); } };
    await assert.rejects(openData(watched, 'olive@example.com', 'practice', [FIRST, '0002_next.sql']), { status: 503 });
    assert.equal(asked.length, 2, 'the check, then only whether to show this person the owner\'s fix');
    assert.match(asked[1], /^SELECT role FROM team/);
    assert.doesNotMatch(asked[0], new RegExp(`\\b(${TABLES.join('|')})\\b`), 'only the list of changes and the copy were read');
    // Behind, and the person can't be looked up either: still closed, with the words anyone may see.
    const half = { query: (text, values) => (/FROM team/.test(text) ? Promise.reject(new Error('gone')) : db.query(text, values)) };
    await assert.rejects(openData(half, 'olive@example.com', 'practice', [FIRST, '0002_next.sql']), { status: 503, message: /closed for now.*tell the owner/ });
    // The check itself fails: the database can't be reached, or its table is broken, or gone.
    const nowhere = openDatabase('postgresql://someone@127.0.0.1:1/none');
    try { await assert.rejects(openData(nowhere, 'olive@example.com', 'practice'), { status: 503, message: /couldn't be reached just now/ }); } finally { await nowhere.close(); }
    await db.query('ALTER TABLE schema_changes RENAME COLUMN name TO other');
    await assert.rejects(openData(db, 'olive@example.com', 'practice'), { status: 503, message: /couldn't check its database, so it is closed.*tell the owner/ });
    await db.query('DROP TABLE schema_changes');
    await assert.rejects(openData(db, 'olive@example.com', 'practice'), { status: 503, message: /not set up yet/ });
  } finally { await close(); }
});

test('a database change may only add, so the app from before it keeps working', () => {
  for (const sql of ['ALTER TABLE leads DROP COLUMN email', 'alter table leads\n  rename column email to mail', 'DELETE FROM leads', 'TRUNCATE activity', 'ALTER TABLE leads ALTER COLUMN position TYPE REAL',
    'ALTER TABLE leads ADD COLUMN phone TEXT NOT NULL', 'ALTER TABLE leads ADD phone TEXT, ADD COLUMN size NUMERIC(10, 2) NOT NULL',
    "UPDATE clients SET staff_notes = ''", 'DELETE\nFROM leads', 'INSERT INTO team (id) VALUES (1) ON CONFLICT (id) DO UPDATE SET role = 1',
    "INSERT INTO notes (words) VALUES ('a -- b'); DROP TABLE leads", "INSERT INTO notes (words) VALUES (E'it\\'s -- b'); DROP TABLE leads", 'CREATE TABLE "a -- b" (id TEXT); DROP TABLE leads',
    "INSERT INTO notes (words) VALUES ('/*'); DROP TABLE leads; INSERT INTO notes (words) VALUES ('*/')", "/* it's */ DROP TABLE leads; -- it's", 'DO $$ BEGIN UPDATE leads SET value = 0; END $$', "DO $a$ BEGIN DROP TABLE leads; END $a$"]) assert.ok(takesAway(sql), sql);
  for (const sql of ["ALTER TABLE leads ADD COLUMN phone TEXT NOT NULL DEFAULT ''", 'ALTER TABLE leads ADD COLUMN phone TEXT; -- don\'t DROP email', "INSERT INTO stages (name) VALUES ('DROP it; ADD x NOT NULL')",
    'CREATE TABLE tags (id TEXT PRIMARY KEY, name TEXT NOT NULL)', 'CREATE INDEX leads_phone ON leads (phone)', "INSERT INTO notes (words) VALUES ('it''s -- UPDATE'), (E'don\\'t DROP')", 'ALTER TABLE leads ADD COLUMN "update" TEXT', '/* DELETE */ CREATE TABLE a (b TEXT REFERENCES c (d) ON DELETE CASCADE ON UPDATE CASCADE)']) assert.equal(takesAway(sql), undefined, sql);
});

test('a change that is missing from the app\'s list, or only on the list, stops everything', () => {
  checkList();
  assert.throws(() => checkList([FIRST, '0002_new.sql'], [FIRST]), /0002_new\.sql is in migrations\/ but not in src\/changes\.js/);
  assert.throws(() => checkList([FIRST], [FIRST, '0002_gone.sql']), /0002_gone\.sql is in src\/changes\.js but not in migrations\//);
});

test('renaming one stage and adding another moves nobody', async () => {
  const { db, close } = await filled();
  try {
    const was = await everything(db);
    await migrate(db, 'practice', only('stages', { '0002_stages.sql': "UPDATE stages SET name = 'Booked' WHERE name = 'Talking'; INSERT INTO stages (id, account_id, name, kind, color, position) SELECT gen_random_uuid(), id, 'No-show', 'open', 'pink', 3.5 FROM accounts" }));
    const now = await everything(db);
    assert.deepEqual(now.leads, was.leads);
    const { stages } = await (await openData(db, 'sam@example.com', 'practice', [FIRST])).me();
    assert.deepEqual(stages.map((stage) => stage.name), ['New', 'Booked', 'Proposal', 'No-show', 'Won', 'Lost']);
  } finally { await close(); }
});
