// Database changes on a database that already has people in it. An empty one hides the mistakes that lose data.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { ROOT, differences } from '../scripts/lib.mjs';
import { startDatabase } from '../scripts/local-database.mjs';
import { adds, checkList, migrate, migrationFiles, tablesComing, takesAway } from '../scripts/migrate.mjs';
import { changesHad, everyRow, openData } from '../src/data.js';
import { openDatabase } from '../src/db.js';
import { TABLES } from '../src/fields.js';
import { fullCopy } from '../src/full-copy.js';
import { appCopy, restoreCheck } from './app-copy.mjs';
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
  const { rows } = await db.query('SELECT tablename FROM pg_tables WHERE schemaname = current_schema()'); // one that a later change makes isn't there yet
  for (const table of TABLES.filter((name) => rows.some((row) => row.tablename === name))) found[table] = (await db.query(`SELECT * FROM ${table} ORDER BY id`)).rows;
  return found;
}
// New columns are fine. Every old value has to still be there. A change that means to alter some needs its own check here.
const lost = (was, now) => Object.keys(was).flatMap((table) => differences(was[table], now[table].map((row) => {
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

const through0004 = Object.fromEntries(migrationFiles().filter((name) => name > FIRST && name < '0005')
  .map((name) => [name, readFileSync(`${ROOT}migrations/${name}`, 'utf8')]));

test('0005 keeps a filled 0004 database and restores a full copy made before the update', async () => {
  const { db, close } = await startDatabase();
  try {
    const old = only('through-0004', through0004);
    await migrate(db, 'practice', old);
    await db.query(readFileSync(`${ROOT}scripts/made-up-data.sql`, 'utf8'));
    await db.query("INSERT INTO to_dos (id, account_id, client_id, name, created_at, updated_at) VALUES ('first', 'acct-demo', 'client-1', 'Call back', 'x', 'x')");
    const was = await everything(db);
    assert.ok(was.clients.length && was.leads.length && was.to_dos.length && !was.meetings);
    const copy = await fullCopy(was, migrationFiles(old), new Date().toISOString());
    const restored = restoreCheck(ROOT, copy);
    assert.equal(restored.status, 0, restored.output);
    assert.match(restored.output, /OK +meetings: 0 in the file, 0 restored/);
    await migrate(db, 'practice');
    const now = await everything(db);
    assert.deepEqual(lost(was, now), []);
    assert.deepEqual(now.meetings, []);
    assert.equal(now.to_dos[0].meeting_id, null);
    const data = await openData(db, 'olive@example.com', 'practice');
    assert.equal((await data.getSetup()).version, 1);
    await data.addMeeting({ client_id: 'client-1', title: 'After the update', meeting_date: '2026-12-29' });
    assert.equal((await data.listMeetings()).length, 1);
  } finally { await close(); }
});

test('0005 arrives after a member’s 9001 and keeps their table and its rows in full copies', async () => {
  const own = { '9001_own_zz_visits.sql': `CREATE TABLE own_zz_visits (id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts (id), notes TEXT);
    ALTER TABLE own_zz_visits ENABLE ROW LEVEL SECURITY;` };
  const updated = appCopy(own, { tables: ['own_zz_visits'] });
  const changes = await import(pathToFileURL(join(updated, 'scripts/migrate.mjs')).href);
  const app = await import(pathToFileURL(join(updated, 'src/data.js')).href);
  const { db, close } = await startDatabase();
  try {
    await migrate(db, 'practice', only('with-9001', { ...through0004, ...own }));
    await db.query(readFileSync(`${ROOT}scripts/made-up-data.sql`, 'utf8'));
    await db.query("INSERT INTO own_zz_visits VALUES ('visit', 'acct-demo', 'Keep this')");
    assert.equal((await changes.pending(db))[0], '0005_meetings_and_setup.sql');
    await changes.migrate(db, 'practice');
    assert.deepEqual(await changes.pending(db), []);
    const data = await app.openData(db, 'olive@example.com', 'practice');
    await data.addMeeting({ lead_id: 'lead-3', title: 'New call', meeting_date: '2026-12-29' });
    const copy = await data.exportAll();
    assert.deepEqual(copy.tables.own_zz_visits, [{ id: 'visit', account_id: 'acct-demo', notes: 'Keep this' }]);
    assert.equal(copy.tables.meetings[0].title, 'New call');
    const restored = restoreCheck(updated, copy);
    assert.equal(restored.status, 0, restored.output);
  } finally { await close(); }
});

test('the backup made just before an update works on a database that is still behind, and loads into the newer app', async () => {
  const { db, close } = await filled();
  try {
    const backUp = async (coming) => {
      const sql = async (text) => (await db.query(text)).rows;
      return fullCopy(await everyRow((text) => db.transaction(async (tx) => (await tx.query(text)).rows), coming), await changesHad(sql), new Date().toISOString());
    };
    const waiting = migrationFiles().slice(1);
    const copy = await backUp(tablesComing(waiting));
    assert.deepEqual([copy.changes, copy.counts.leads > 500, copy.tables.months], [[FIRST], true, []]);
    const file = join(folder, 'behind.json');
    writeFileSync(file, JSON.stringify(copy));
    const check = spawnSync(process.execPath, ['scripts/restore-check.mjs', file], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, CLIENT_BOARD_BACKUPS: folder } });
    assert.equal(check.status, 0, check.stderr);
    await migrate(db, 'practice');
    assert.deepEqual(Object.keys((await backUp()).tables), TABLES);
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
    const open = (who, copy = 'practice') => openData(db, `${who}@example.com`, copy, { needed });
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
    const older = await openData(db, 'sam@example.com', 'practice', { needed: [FIRST] });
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
    await assert.rejects(openData(watched, 'olive@example.com', 'practice', { needed: [FIRST, '0002_next.sql'] }), { status: 503 });
    assert.equal(asked.length, 2, 'the check, then only whether to show this person the owner\'s fix');
    assert.match(asked[1], /^SELECT role FROM team/);
    assert.doesNotMatch(asked[0], new RegExp(`\\b(${TABLES.join('|')})\\b`), 'only the list of changes and the copy were read');
    // Behind, and the person can't be looked up either: still closed, with the words anyone may see.
    const half = { query: (text, values) => (/FROM team/.test(text) ? Promise.reject(new Error('gone')) : db.query(text, values)) };
    await assert.rejects(openData(half, 'olive@example.com', 'practice', { needed: [FIRST, '0002_next.sql'] }), { status: 503, message: /closed for now.*tell the owner/ });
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
    'ALTER TABLE leads ALTER value TYPE NUMERIC USING 0', 'ALTER TABLE leads DISABLE ROW LEVEL SECURITY', "UPDATE clients SET staff_notes = ''", 'DELETE\nFROM leads',
    'ALTER TABLE leads ADD COLUMN phone TEXT NOT NULL', 'ALTER TABLE leads ADD phone TEXT, ADD COLUMN size NUMERIC(10, 2) NOT NULL', 'ALTER TABLE leads ADD COLUMN phone TEXT, DROP COLUMN email',
    'ALTER TABLE leads ADD COLUMN phone TEXT DEFAULT wipe_leads()', 'ALTER TABLE leads ADD COLUMN phone TEXT UNIQUE', 'ALTER TABLE leads ADD COLUMN phone TEXT CHECK (wipe_leads())',
    'CREATE TABLE copy AS SELECT * FROM leads', 'CREATE TABLE a (b TEXT) INHERITS (leads)', 'CREATE TABLE a (b TEXT) AS (SELECT 1)', 'CREATE UNIQUE INDEX one ON leads (email)', 'CREATE INDEX one ON leads (wipe_leads(email))',
    'CREATE FUNCTION a() RETURNS TRIGGER LANGUAGE sql', 'GRANT ALL ON leads TO PUBLIC', 'SELECT wipe_leads()', 'COMMIT', "INSERT INTO team (id) VALUES ('x')",
    "DO $$ BEGIN EXECUTE 'DELETE FROM leads'; END $$", "DO 'BEGIN DELETE FROM leads; END'", 'DO $a$ BEGIN DROP TABLE leads; END $a$',
    '/* a /* b */ DELETE FROM leads; -- */', '/* a /* b */ */ DELETE FROM leads', "CREATE TABLE a (b TEXT DEFAULT 'x -- y'); DROP TABLE leads", "CREATE TABLE a (b TEXT DEFAULT '/*'); DROP TABLE leads; CREATE TABLE c (b TEXT DEFAULT '*/')",
    "CREATE TABLE a (b TEXT DEFAULT E'\\'); DROP TABLE leads; --')", "CREATE TABLE a (b TEXT DEFAULT '\\'); DROP TABLE leads; --')", 'CREATE TABLE "a -- b" (id TEXT); DROP TABLE leads', "/* it's */ DROP TABLE leads; -- it's", "CREATE TABLE a (b TEXT DEFAULT 'never closed)"]) for (const own of [true, false]) assert.ok(takesAway(sql, [], own), sql);
  for (const sql of ["ALTER TABLE leads ADD COLUMN phone TEXT NOT NULL DEFAULT ''", "alter table leads\n  add column phone text default 'DROP; it''s -- fine' not null;", 'ALTER TABLE leads ADD COLUMN phone TEXT; -- don\'t DROP email',
    'ALTER TABLE leads ADD COLUMN size NUMERIC(10, 2) NOT NULL DEFAULT 0, ADD COLUMN big BOOLEAN DEFAULT FALSE', 'CREATE INDEX leads_phone ON leads (phone, id DESC)', '/* DELETE */ ALTER TABLE tags ENABLE ROW LEVEL SECURITY',
    "CREATE TABLE tags (id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts (id), name TEXT NOT NULL CHECK (name <> ''), lead_id TEXT REFERENCES leads (id) ON DELETE CASCADE); ALTER TABLE tags ENABLE ROW LEVEL SECURITY", '-- nothing yet\n']) assert.equal(takesAway(sql, [], false), undefined, sql);
});

test('an exception is named word for word, with a reason, and can never delete, drop or overwrite', () => {
  const allowed = (statement, why = 'nobody loses anything', own = false) => takesAway(`${statement};`, [{ statement, why }], own) === undefined;
  for (const sql of ['CREATE UNIQUE INDEX one ON leads (email)', 'ALTER TABLE own_zz_visits ADD CONSTRAINT own_zz_one UNIQUE (day, client_id)']) {
    assert.ok(takesAway(sql, [], false), 'refused by itself');
    assert.ok(allowed(sql), sql);
    assert.equal(allowed(sql, 'x', true), sql.includes('own_zz_visits'), `an owner's own is only for their own table: ${sql}`);
    for (const why of ['', '  ', null]) assert.ok(!allowed(sql, why), `no reason: ${sql}`);
    assert.ok(takesAway(`${sql}; CREATE UNIQUE INDEX two ON leads (name)`, [{ statement: sql, why: 'x' }], false), 'nothing else comes along');
  }
  for (const sql of ["INSERT INTO own_zz_kinds (id, name) VALUES ('1', 'x')", 'CREATE UNIQUE INDEX one ON leads (lower(email))', "CREATE UNIQUE INDEX one ON leads (email) WHERE next_step_date > 'today'",
    'ALTER TABLE clients ADD CONSTRAINT own_zz_c CHECK (false) NOT VALID', "ALTER TABLE clients ADD CONSTRAINT own_zz_c CHECK (phone <> '')", 'ALTER TABLE clients ADD COLUMN own_zz_no BIGINT GENERATED ALWAYS AS IDENTITY',
    'ALTER TABLE clients ADD COLUMN own_zz_full TEXT GENERATED ALWAYS AS (name || business) STORED', 'ALTER TABLE clients ADD COLUMN own_zz_boss TEXT REFERENCES clients (id)', 'DELETE FROM clients', 'DROP TABLE activity CASCADE', 'TRUNCATE activity', "UPDATE leads SET source = 'Web' WHERE source = 'web'", 'ALTER TABLE leads DROP COLUMN email', 'ALTER TABLE leads ADD COLUMN own_zz_a TEXT, DROP COLUMN email',
    'ALTER TABLE leads ADD COLUMN own_zz_a TEXT, DISABLE ROW LEVEL SECURITY', 'ALTER TABLE leads RENAME TO old', 'ALTER TABLE leads ALTER COLUMN value TYPE INTEGER', 'WITH gone AS (DELETE FROM clients RETURNING *) SELECT 1 FROM gone',
    'INSERT INTO own_zz_a WITH gone AS (DELETE FROM clients RETURNING id) SELECT id FROM gone', "INSERT INTO team (id) VALUES ('x') ON CONFLICT (id) DO UPDATE SET role = 'owner'", 'ALTER TABLE leads ADD CONSTRAINT own_zz_a FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE CASCADE',
    "INSERT INTO own_zz_log SELECT setval('activity_id_seq', 1)", 'ALTER TABLE leads ADD own_zz_a TEXT', 'ALTER TABLE leads ADD COLUMN IF NOT EXISTS own_zz_a TEXT',
    'CREATE TRIGGER a AFTER INSERT ON leads EXECUTE FUNCTION wipe()', 'SELECT wipe_leads()', "DO 'BEGIN DELETE FROM leads; END'", '', 'CREATE UNIQUE INDEX one ON leads (email); DELETE FROM clients']) {
    if (sql) assert.ok(!allowed(sql), sql);
    assert.ok(takesAway('DELETE FROM clients', [{ statement: sql, why: 'x' }]), sql);
  }
  for (const odd of ['DELETE FROM clients', [null], [{ why: 'x' }], {}]) assert.ok(takesAway('DELETE FROM clients', odd), JSON.stringify(odd));
});

test('a change that is missing from the app\'s list, or only on the list, stops everything', () => {
  checkList();
  assert.throws(() => checkList([FIRST, '0002_new.sql'], [FIRST]), /0002_new\.sql is in migrations\/ but not in src\/changes\.js/);
  assert.throws(() => checkList([FIRST], [FIRST, '0002_gone.sql']), /0002_gone\.sql is in src\/changes\.js but not in migrations\//);
  assert.throws(() => checkList([FIRST, '9001_own_zz_a.sql'], [FIRST]), /9001_own_zz_a\.sql is in migrations\/ but not in src\/own-changes\.js/);
});

test('an owner\'s first update: our 0002 arrives after their own 9001, runs once, and loses nothing', async () => {
  const { db, close } = await filled();
  try {
    const own = "-- When we last called.\nALTER TABLE clients ADD COLUMN own_zz_last_call TEXT NOT NULL DEFAULT '', ADD COLUMN own_zz_calls INTEGER NOT NULL DEFAULT 0;";
    const theirs = only('theirs', { '9001_own_zz_last_call.sql': own });
    await migrate(db, 'practice', theirs);
    await db.query("UPDATE clients SET own_zz_last_call = '2026-12-20'");
    const was = await everything(db);
    const updated = only('updated', { '9001_own_zz_last_call.sql': own, '0002_ours.sql': "ALTER TABLE clients ADD COLUMN ours TEXT NOT NULL DEFAULT ''" });
    await assert.rejects(openData(db, 'olive@example.com', 'practice', { needed: migrationFiles(updated) }), /newer than its database/);
    for (let run = 0; run < 2; run++) await migrate(db, 'practice', updated);
    assert.deepEqual((await db.query('SELECT name FROM schema_changes ORDER BY applied_at, name')).rows.map((row) => row.name), [FIRST, '9001_own_zz_last_call.sql', '0002_ours.sql']);
    const now = await everything(db);
    assert.deepEqual(lost(was, now), []);
    assert.ok(now.clients.length && now.clients.every((client) => client.own_zz_last_call === '2026-12-20' && client.ours === ''));
    await openData(db, 'olive@example.com', 'practice', { needed: migrationFiles(updated) });
    assert.deepEqual(adds(['9001_own_zz_last_call.sql'], theirs), { tables: [], fields: ['clients.own_zz_last_call', 'clients.own_zz_calls'] });
    assert.ok(adds([FIRST], updated).tables.includes('activity'));
  } finally { await close(); }
});

test('a table is only still to come if no change before made it', () => {
  const folder = only('again', { '9001_own_zz_again.sql': 'CREATE TABLE activity (id TEXT PRIMARY KEY); CREATE TABLE own_zz_visits (id TEXT PRIMARY KEY)' });
  assert.deepEqual(tablesComing(['9001_own_zz_again.sql'], folder), ['own_zz_visits'], 'the history should be there already');
  assert.deepEqual(tablesComing([], folder), []);
  assert.ok(tablesComing([FIRST, '9001_own_zz_again.sql'], folder).includes('activity'), 'a new database');
});

test('renaming one stage and adding another moves nobody', async () => {
  const { db, close } = await filled();
  try {
    const was = await everything(db);
    await migrate(db, 'practice', only('stages', { '0002_stages.sql': "UPDATE stages SET name = 'Booked' WHERE name = 'Talking'; INSERT INTO stages (id, account_id, name, kind, color, position) SELECT gen_random_uuid(), id, 'No-show', 'open', 'pink', 3.5 FROM accounts" }));
    const now = await everything(db);
    assert.deepEqual(now.leads, was.leads);
    const { stages } = await (await openData(db, 'sam@example.com', 'practice', { needed: [FIRST] })).me();
    assert.deepEqual(stages.map((stage) => stage.name), ['New', 'Booked', 'Proposal', 'No-show', 'Won', 'Lost']);
  } finally { await close(); }
});
