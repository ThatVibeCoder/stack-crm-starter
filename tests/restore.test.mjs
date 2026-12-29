// Getting everything back from a full copy, and saying so plainly when a copy is no good.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { ROOT, differences } from '../scripts/lib.mjs';
import { checkTables, everyRow } from '../src/data.js';
import { TABLES } from '../src/fields.js';
import { openApp } from './helpers.mjs';

let app, owner, staff;
beforeEach(async () => { app = await openApp(); ({ owner, staff } = app); });
afterEach(() => app.close());

test('a full copy loads into an empty database and every row matches', async () => {
  await owner.post('/clients', { name: "O'Brien; -- \"quotes\"", staff_notes: 'line one\nline two; DROP TABLE clients; \u{1F4F7}' });
  await owner.post('/clients/client-1/trash', { version: 1 });
  const copy = (await owner.post('/export', {})).body;
  assert.deepEqual([copy.counts.clients, copy.counts.leads, copy.counts.team], [6, 7, 2]);
  assert.ok(copy.tables.activity.length >= 2 && copy.tables.leads.some((l) => l.client_id), 'the copy has history and a client link to check');
  const folder = mkdtempSync(join(tmpdir(), 'client-board-'));
  try {
    writeFileSync(join(folder, 'copy.json'), JSON.stringify(copy));
    const run = () => spawnSync(process.execPath, ['scripts/restore-check.mjs', join(folder, 'copy.json')], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, CLIENT_BOARD_BACKUPS: folder } });
    const good = run();
    assert.equal(good.status, 0, good.stderr);
    assert.match(good.stdout, /clients: 6 in the file, 6 restored/);
    assert.match(good.stdout, /Clients: 5, plus 1 in Trash\n\s+Leads:   7, plus 0 in Trash/);
    assert.match(good.stdout, new RegExp(`Made: .*${new Date(copy.exported_at).getFullYear()}`));
    assert.match(good.stdout, /doesn't prove the file has everyone/);

    // Don't take the script's word for it: load the file it wrote and compare with the app's own database.
    const empty = await openApp({ madeUpData: false });
    try {
      await empty.db.query(readFileSync(join(folder, readdirSync(folder).find((name) => name.endsWith('.sql'))), 'utf8'));
      const read = async (db, query) => (await db.query(query)).rows;
      for (const query of ['SELECT id, staff_notes FROM clients ORDER BY id', 'SELECT id, client_id, stage_id, staff_notes FROM leads ORDER BY id',
        "SELECT * FROM activity WHERE action <> 'exported' ORDER BY id", 'SELECT * FROM clients ORDER BY id', 'SELECT * FROM team ORDER BY id', 'SELECT * FROM stages ORDER BY id', 'SELECT * FROM accounts ORDER BY id']) {
        assert.deepEqual(await read(empty.db, query), await read(app.db, query), query);
      }
      // The app has to be able to carry on from there: the next history number must be a new one.
      const added = await (await empty.as('sam@example.com')).post('/clients', { name: 'After the restore' });
      assert.equal(added.status, 200);
    } finally { await empty.close(); }
    copy.tables.clients.pop();
    writeFileSync(join(folder, 'copy.json'), JSON.stringify(copy));
    assert.equal(run().status, 1, 'a missing row is noticed');
  } finally { rmSync(folder, { recursive: true }); }
});

test('the restore check notices one changed note, client link or line of history', async () => {
  await owner.patch('/clients/client-1', { version: 1, changes: { status: 'Paused' } });
  const { tables } = (await owner.post('/export', {})).body;
  const changes = [
    ['clients', 'staff_notes', (rows) => { rows[0].staff_notes += ' '; }],
    ['leads', 'client_id', (rows) => { rows.find((l) => l.client_id).client_id = null; }],
    ['activity', 'after', (rows) => { rows[0].after = '{"status":"Past"}'; }],
    ['activity', 'missing', (rows) => { rows.pop(); }],
    ['clients', 'extra', (rows) => { rows.push({ ...rows[0], id: 'one-too-many' }); }],
  ];
  for (const [table, word, spoil] of changes) {
    const rows = structuredClone(tables[table]);
    assert.deepEqual(differences(tables[table], rows), []);
    spoil(rows);
    const found = differences(tables[table], rows);
    assert.equal(found.length, 1, word);
    assert.match(found[0], new RegExp(word));
  }
});

test('the restore check says plainly when a file is incomplete, and fails', async () => {
  const copy = (await owner.post('/export', {})).body;
  const folder = mkdtempSync(join(tmpdir(), 'client-board-'));
  const file = join(folder, 'copy.json');
  const spoil = (change) => { const bad = structuredClone(copy); change(bad); return JSON.stringify(bad); };
  const cases = [
    ...Object.keys(copy.tables).map((table) => [spoil((c) => { delete c.tables[table]; }), new RegExp(`incomplete.*${table}`)]),
    [spoil((c) => { delete c.tables.leads; delete c.counts.leads; }), /incomplete.*leads/],
    [spoil((c) => { c.tables.tags = []; c.counts.tags = 0; }), /doesn't know: tags/],
    [spoil((c) => { delete c.tables; }), /incomplete/],
    [spoil((c) => { delete c.counts; }), /incomplete/],
    [spoil((c) => { delete c.exported_at; }), /incomplete/],
    [spoil((c) => { c.tables.clients[0] = null; }), /incomplete.*clients/],
    [JSON.stringify(copy).slice(0, 900), /cut short or damaged/],
    ['null', /not a full copy/],
    [null, /Can't open/],
  ];
  try {
    for (const [content, expected] of cases) {
      if (content === null) rmSync(file); else writeFileSync(file, content);
      const run = spawnSync(process.execPath, ['scripts/restore-check.mjs', file], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, CLIENT_BOARD_BACKUPS: folder } });
      assert.equal(run.status, 1, String(expected));
      assert.match(run.stderr, expected);
      assert.doesNotMatch(run.stderr, /\n\s+at |TypeError/, 'no code errors');
      assert.doesNotMatch(run.stdout, /can be restored/);
    }
  } finally { rmSync(folder, { recursive: true }); }
});

test('a full copy keeps the new fields, and one from before they existed still loads', async () => {
  await staff.patch('/clients/client-1', { version: 1, changes: { next_step: 'Call', next_step_date: '2027-03-01' } });
  await staff.patch('/leads/lead-1', { version: 1, changes: { phone: '555-0309' } });
  const copy = (await owner.post('/export', {})).body;
  const folder = mkdtempSync(join(tmpdir(), 'client-board-'));
  const check = () => {
    for (const name of readdirSync(folder)) rmSync(join(folder, name));
    writeFileSync(join(folder, 'copy.json'), JSON.stringify(copy));
    const run = spawnSync(process.execPath, ['scripts/restore-check.mjs', join(folder, 'copy.json')], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, CLIENT_BOARD_BACKUPS: folder } });
    const file = readdirSync(folder).find((name) => name.endsWith('.sql'));
    return { ...run, sql: file && readFileSync(join(folder, file), 'utf8') };
  };
  try {
    const now = check();
    assert.equal(now.status, 0, now.stderr + now.stdout);
    assert.match(now.sql, /INSERT INTO clients .*'Call', '2027-03-01'/);
    assert.match(now.sql, /INSERT INTO leads .*'555-0309'/);
    const strip = (rows) => rows.map(({ next_step: _, next_step_date: _b, ...row }) => row);
    const [first, ...rest] = copy.tables.clients;
    copy.tables.clients = [first, ...strip(rest)];
    assert.equal(check().status, 1, 'missing from only some of them is damage, not age');
    copy.tables.clients = strip([first, ...rest]);
    assert.equal(check().status, 1, 'this copy says it had that change, so missing from all of them is damage too');
    delete copy.changes; // a copy from before
    const [lead1, ...leads] = copy.tables.leads.map(({ phone: _, ...row }) => row);
    copy.tables.leads = [{ ...lead1, phone: '555-0301' }, ...leads];
    assert.equal(check().status, 1, 'the same for a lead\'s phone');
    copy.tables.leads = [lead1, ...leads];
    const old = check();
    assert.equal(old.status, 0, old.stderr + old.stdout);
  } finally { rmSync(folder, { recursive: true }); }
});

test('a table the full copy doesn\'t know stops the export and the backup, and is named', async () => {
  const sql = async (text) => (await app.db.query(text)).rows;
  // This is the one that fails if someone adds a table and forgets the full copy.
  await checkTables(sql);
  const backup = await everyRow((text) => app.db.transaction(async (tx) => (await tx.query(text)).rows));
  assert.deepEqual([Object.keys(backup), backup.clients.length], [TABLES, 5]);

  await app.db.query('CREATE TABLE own_visits (id TEXT PRIMARY KEY)');
  const lines = async () => (await sql('SELECT count(*) AS n FROM activity'))[0].n;
  const was = await lines();
  const { status, body } = await owner.post('/export', {});
  assert.equal(status, 500);
  assert.match(body.error, /would leave out "own_visits".*Nothing was saved.*TABLES in src\/fields\.js/);
  assert.equal(body.tables, undefined);
  assert.equal(await lines(), was, 'the history doesn\'t say it was exported');
  await assert.rejects(everyRow(sql), /own_visits/);
  await app.db.query('DROP TABLE own_visits');
  assert.equal((await owner.post('/export', {})).status, 200);
});

test('the backup before a change that makes a new table: that table isn\'t there yet, and has no rows', async () => {
  await app.db.query('DROP TABLE activity');
  const backup = await everyRow((text) => app.db.transaction(async (tx) => (await tx.query(text)).rows));
  assert.deepEqual([Object.keys(backup), backup.activity, backup.clients.length], [TABLES, [], 5]);
});

test('the restore check stops when this app has a table that a full copy leaves out', async () => {
  // A copy of the app where someone added a table, and forgot the full copy.
  const folder = mkdtempSync(join(tmpdir(), 'client-board-table-'));
  try {
    for (const name of ['scripts', 'src', 'migrations', 'package.json']) cpSync(`${ROOT}${name}`, join(folder, name), { recursive: true });
    mkdirSync(join(folder, 'node_modules'));
    for (const name of readdirSync(`${ROOT}node_modules`).filter((one) => !one.startsWith('.'))) symlinkSync(`${ROOT}node_modules/${name}`, join(folder, 'node_modules', name), 'junction');
    writeFileSync(join(folder, 'migrations', '9999_own_visits.sql'), 'CREATE TABLE own_visits (id TEXT PRIMARY KEY); ALTER TABLE own_visits ENABLE ROW LEVEL SECURITY;');
    const list = join(folder, 'src', 'own-changes.js');
    writeFileSync(list, readFileSync(list, 'utf8').replace('];', "  '9999_own_visits.sql',\n];"));
    writeFileSync(join(folder, 'copy.json'), JSON.stringify((await owner.post('/export', {})).body));
    const run = spawnSync(process.execPath, ['scripts/restore-check.mjs', 'copy.json'], { cwd: folder, encoding: 'utf8', env: { ...process.env, CLIENT_BOARD_BACKUPS: mkdtempSync(join(tmpdir(), 'client-board-kept-')) } });
    assert.equal(run.status, 1, run.stdout);
    assert.match(run.stderr, /would leave out "own_visits"/);
    assert.doesNotMatch(run.stdout, /can be restored/);
  } finally { rmSync(folder, { recursive: true, force: true }); }
});
