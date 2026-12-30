// What Postgres does differently from the first version's database, and what happens when it can't be reached.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { ROOT, cleanEnv } from '../scripts/lib.mjs';
import { startDatabase } from '../scripts/local-database.mjs';
import { openData } from '../src/data.js';
import { connectionSettings, openDatabase } from '../src/db.js';
import { TABLES } from '../src/fields.js';
import { OWN_TABLES } from '../src/own-changes.js';
import firstVersionCopy from './first-version-copy.mjs';
import { newDatabase, openApp } from './helpers.mjs';

let app;
before(async () => { app = await openApp(); });
after(() => app.close());
// That old, it can't say that an owner's own table is newer. So if this app has any, it gets them, with nobody in them.
const old = structuredClone(firstVersionCopy);
for (const table of OWN_TABLES) { old.tables[table] = []; old.counts[table] = 0; }
const run = (args, env = {}) => new Promise((resolve) => {
  const child = spawn(process.execPath, args, { cwd: ROOT, env: cleanEnv(env), stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => { output += data; });
  child.on('close', (status) => resolve({ status, output }));
});

test('money is exact to the cent, and comes back as a number', async () => {
  for (const value of [0, 0.01, 0.29, 1234567.89, 99999999.99, 999999999.99, 1e9]) {
    const { body } = await app.owner.post('/leads', { name: 'Money', value });
    assert.strictEqual(body.value, value);
    assert.strictEqual((await app.owner.get('/leads')).body.find((l) => l.id === body.id).value, value);
  }
  const { rows: [{ type }] } = await app.db.query("SELECT data_type AS type FROM information_schema.columns WHERE table_name = 'leads' AND column_name = 'value'");
  assert.equal(type, 'numeric');
});

test('card places keep every digit', async () => {
  for (const position of [1024 / 3, 1536.0009765625, 16777217, -0.1]) {
    await app.db.query("UPDATE leads SET position = $1 WHERE id = 'lead-7'", [position]);
    assert.strictEqual((await app.owner.get('/leads')).body.find((l) => l.id === 'lead-7').position, position);
  }
});

test('history numbers and counts are numbers, not text', async () => {
  await app.owner.post('/leads', { name: 'Line' });
  assert.equal(typeof (await app.owner.get('/history')).body.items[0].id, 'number');
  const copy = (await app.owner.post('/export', {})).body;
  assert.equal(typeof copy.tables.activity[0].id, 'number');
});

test('names sort without caring about capitals, the same on every server', async () => {
  for (const name of ['zed', 'Zoe', 'adam', 'Bea']) await app.owner.post('/clients', { name });
  const names = (await app.owner.get('/clients')).body.map((c) => c.name);
  assert.deepEqual(names, [...names].sort((a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : 1)));
});

test('odd text is stored safely or cleaned, and never breaks a save', async () => {
  const notes = `quote ' double " slash \\ dollar $1 $$ json {"a":1} \u{1F4F7} caf\u00e9`;
  const { body } = await app.owner.post('/clients', { name: 'Odd', staff_notes: notes });
  assert.equal(body.staff_notes, notes);
  const broken = await app.owner.post('/clients', { name: 'Half\ud83d emoji', staff_notes: 'zero\u0000byte' });
  assert.deepEqual([broken.status, broken.body.name, broken.body.staff_notes], [200, 'Half\ufffd emoji', 'zerobyte']);
  assert.deepEqual([(await app.owner.get('/history?type=%00&id=%00')).status, (await app.owner.get('/history?before=99999999999999999999')).status], [200, 200]);
});

test('every save takes the lock before anything else', async () => {
  const local = await newDatabase('practice', true);
  try {
    let asked = [];
    const watched = { query: local.db.query, transaction: (work) => local.db.transaction((tx) => work({ query: (text, values) => { asked.push(text); return tx.query(text, values); } })) };
    const data = await openData(watched, 'olive@example.com', 'practice');
    const { id: brand } = await data.saveBrand(null, { name: 'Circles', zone: 'UTC' });
    const { id: profile } = await data.saveProfile(null, { brand_id: brand, platform: 'x', handle: 'circles' });
    const review = () => ({ brand, platform: 'x', batch: crypto.randomUUID(), choices: [{ profile }], caption: 'Test', intent: 'review' });
    const [post] = await data.createPosts(review());
    const [automatic] = await data.createPosts(review());
    const demo = await data.configurePosting('', 'connect');
    const linked = await data.configurePosting(demo.revision, 'link', {
      profile, version:1, platform:'x', handle:'circles', destination:'example',
    });
    const {revision} = await data.configurePosting(linked.revision, 'on');
    const when = { day:'2090-01-05', time:'13:00', utc:'2090-01-05T13:00:00.000Z', offset:'UTC+00:00', source:'custom' };
    const saves = {
      startExecution: [{ run_id: 'release-1', name: 'Check release', team: 'Build' }],
      finishExecution: [{ run_id: 'release-1', result: 'Done' }],
      posting: [],
      claimDelivery: [automatic.id, {version:1,brandVersion:1,profileVersion:1,revision,when,confirmed:true}, 'example'],
      finishDelivery: [automatic.id, 2, {submissionId:'example',state:'queued'}],
      checkReceipt: [automatic.id, revision],
      configurePosting: [revision,'off'],
      beginPostingKey: ['', 'example', 'board'],
      finishPostingKey: [{generation:'',revision}, false],
      saveBrand: [brand, { version: 1, name: 'Squares' }],
      saveProfile: [profile, { version: 1, display_name: 'Squares' }],
      saveTimes: [profile, { version: 2, weekly: [] }],
      prepareFile: [brand, 20],
      registerFile: [{ id: crypto.randomUUID(), brand_id: brand, mime: 'image/png', bytes: 20, checksum: '0'.repeat(32) }],
      createPosts: [review()], postAction: [post.id, 'reject', { version: 1, reason: 'Change the shape' }],
      addClient: [{ name: 'A' }], saveClient: ['client-1', { version: 1, changes: { name: 'B' } }],
      addLead: [{ name: 'A' }], saveLead: ['lead-1', { version: 1, changes: { stage_id: 'stage-won' } }],
      finishStep: ['clients', 'client-4', { version: 2 }],
      moveToTrash: ['clients', 'client-2', { version: 1 }], restore: ['clients', 'client-2', { version: 2 }],
      erase: ['clients', 'client-3', { version: 2 }], emptyTrash: [{ items: [] }],
      runImport: [{ csv: 'Name\nX', expected: 1 }], exportAll: [],
      addPlan: [{ name: 'Care', items: [{ name: 'Check', monthly: 1 }] }], savePlan: ['plan-1', { version: 1, changes: { name: 'P' } }],
      openMonths: [], addTasks: ['month-1', { names: ['A'] }], saveTask: ['task-1', { version: 1, changes: { done: true } }],
      saveBusiness: [{ was: (await data.me()).account, name: 'Another Studio', color: 'teal' }],
      saveSetup: [{ version: 1, steps: 'Get access' }],
      addMeeting: [{ client_id: 'client-1', title: 'First call', meeting_date: '2026-12-29' }],
      saveMeeting: ['meeting-1', { version: 1, changes: { title: 'Review' } }],
      promiseTask: ['meeting-1', { version: 2, index: 0 }],
      addToDo: [{ name: 'A' }], saveToDo: ['to-do-1', { version: 1, changes: { name: 'B' } }], agentStep: ['to-do-1', { step: 'take', agent: 'Claude' }],
      addTeammate: [{ name: 'T', email: 't@example.com', role: 'member' }], saveTeammate: ['team-sam', { version: 1, changes: { name: 'S' } }],
      renameStage: ['stage-new', { was: 'New', name: 'First' }], moveStage: ['stage-talking', { up: true, order: ['stage-new', 'stage-talking', 'stage-proposal', 'stage-spare'] }],
      removeStage: ['stage-spare', { was: 'Spare' }], addStage: [{ name: 'Demo' }],
    };
    const readers = ['me', 'listClients', 'listLeads', 'listHistory', 'listTrash', 'previewImport', 'listTeam', 'listMonths', 'listPlans', 'listPeople', 'ownedBy', 'lastFullCopy', 'latest', 'listToDos', 'listStages', 'listMeetings', 'getSetup', 'listExecutions'];
    readers.push('busyTimes', 'contentSetup', 'findBatch', 'getContent', 'getFile', 'listContent');
    assert.deepEqual(Object.keys(data).filter((name) => !readers.includes(name)).sort(), Object.keys(saves).sort(), 'a new function belongs in one of these two lists');
    await data.moveToTrash('clients', 'client-3', { version: 1 });
    await local.db.query(`INSERT INTO plans (id, account_id, name, created_at, updated_at) VALUES ('plan-1', 'acct-demo', 'Plan', 'x', 'x');
      INSERT INTO months (id, account_id, client_id, number, starts_on, ends_on, kind, plan_name) VALUES ('month-1', 'acct-demo', 'client-4', 1, '2026-08-01', '2999-08-31', 'full', 'Plan');
      INSERT INTO stages VALUES ('stage-spare', 'acct-demo', 'Spare', 'open', 'blue', 3.5);
      INSERT INTO meetings (id, account_id, client_id, title, meeting_date, promises, created_at, updated_at) VALUES ('meeting-1', 'acct-demo', 'client-1', 'Call', '2026-12-29', 'Follow up', 'x', 'x');
      INSERT INTO to_dos (id, account_id, name, created_at, updated_at) VALUES ('to-do-1', 'acct-demo', 'T', 'x', 'x');
      INSERT INTO tasks (id, account_id, client_id, month_id, name, position, created_at, updated_at) VALUES ('task-1', 'acct-demo', 'client-4', 'month-1', 'T', 1, 'x', 'x')`);
    await data.saveClient('client-4', { version: 1, changes: { next_step: 'Call' } });
    for (const [name, args] of Object.entries(saves)) {
      if (name === 'openMonths') await local.db.query("UPDATE clients SET plan_id = 'plan-1' WHERE id = 'client-1'"); // so there is one to open
      asked = [];
      // Terminal setup is real-only. Even its refusal must follow the lock.
      if (['beginPostingKey','finishPostingKey'].includes(name)) await assert.rejects(data[name](...args), {status:409});
      else await data[name](...args);
      assert.match(asked[0] ?? '', /FROM accounts WHERE id = \$1 FOR UPDATE/, name);
    }
  } finally { await local.close(); }
});

test('someone turned off or demoted while their save was on its way is refused', async () => {
  const local = await newDatabase('practice', true);
  try {
    await local.db.query("INSERT INTO team (id, account_id, email, name, role, created_at, updated_at) VALUES ('team-uma', 'acct-demo', 'uma@example.com', 'Uma Two', 'owner', 'x', 'x')");
    const signIn = (who) => openData(local.db, `${who}@example.com`, 'practice');
    const olive = await signIn('olive');
    const uma = await signIn('uma');
    const sam = await signIn('sam');
    await olive.saveTeammate('team-sam', { version: 1, changes: { active: false } });
    await olive.saveTeammate('team-uma', { version: 1, changes: { role: 'member' } });
    await assert.rejects(sam.addClient({ name: 'Late' }), { status: 403 });
    await assert.rejects(uma.saveTeammate('team-olive', { version: 1, changes: { role: 'member' } }), { status: 403 });
    assert.equal((await local.db.query("SELECT 1 FROM clients WHERE name = 'Late'")).count, 0);
  } finally { await local.close(); }
});

test('emptying Trash takes exactly what was on the list, whatever the times say', async () => {
  const local = await newDatabase('practice', true);
  try {
    const data = await openData(local.db, 'olive@example.com', 'practice');
    for (const id of ['lead-1', 'lead-2', 'lead-3', 'lead-4']) await data.moveToTrash('leads', id, { version: 1 });
    const seen = await data.listTrash();
    const late = await data.addLead({ name: 'Never shown' });
    await data.moveToTrash('leads', late.id, { version: 1 });
    // Its save finished last but started first, so its time is the oldest.
    await local.db.query("UPDATE leads SET deleted_at = '2001-01-01T00:00:00.000Z' WHERE id = $1", [late.id]);
    await data.restore('leads', 'lead-2', { version: 2 }); // brought back
    await data.restore('leads', 'lead-3', { version: 2 }); // brought back, and thrown out again by someone who saw that
    await data.moveToTrash('leads', 'lead-3', { version: 3 });
    assert.deepEqual(await data.emptyTrash(seen), { erased: seen.items.length - 2, left: 2 });
    const left = (await local.db.query("SELECT id FROM leads WHERE id = ANY ($1) ORDER BY id", [['lead-1', 'lead-2', 'lead-3', 'lead-4', late.id]])).rows.map((row) => row.id);
    assert.deepEqual(left, ['lead-2', 'lead-3', late.id].sort());
    for (const items of [undefined, 'all', [null], [{ type: 'team', id: 'team-sam', version: 1 }], [{ type: 'leads', id: 'lead-3' }]]) await assert.rejects(data.emptyTrash({ items }), { status: 400 });
  } finally { await local.close(); }
});

test('a database that refuses never shows its name, user or password', async () => {
  const { createServer } = await import('node:net');
  const said = [];
  const log = console.error;
  console.error = (...words) => said.push(words.join(' '));
  try {
    for (const [code, words] of [['28P01', /name or password/], ['3D000', /no database with the name/], ['XX000', /couldn't be reached/]]) {
      const text = `SFATAL\0C${code}\0Msecret-user or secret-name at secret-host is wrong\0\0`;
      const server = createServer((socket) => socket.on('error', () => {}).once('data', () => {
        const size = Buffer.alloc(4);
        size.writeInt32BE(text.length + 4);
        socket.end(Buffer.concat([Buffer.from('E'), size, Buffer.from(text)]));
      }));
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      const db = openDatabase(`postgresql://secret-user:secret-pass@127.0.0.1:${server.address().port}/secret-name`);
      await assert.rejects(db.query('SELECT 1'), (error) => { said.push(error.stack); return error.status === 503 && words.test(error.message); });
      await db.close();
      await new Promise((resolve) => server.close(resolve));
    }
    const nowhere = openDatabase('postgresql://secret-user:secret-pass@secret-host.invalid/secret-name');
    await assert.rejects(nowhere.query('SELECT 1'), (error) => { said.push(error.stack); return error.status === 503; });
    await nowhere.close();
  } finally { console.error = log; }
  assert.ok(said.length >= 8);
  assert.doesNotMatch(said.join('\n'), /secret-/);
});

test('if a save fails halfway, nothing of it is kept', async () => {
  const count = async () => (await app.db.query('SELECT (SELECT count(*) FROM activity) AS lines, (SELECT count(*) FROM clients) AS clients, (SELECT count(*) FROM to_dos) AS setup')).rows[0];
  const lead = (await app.owner.post('/leads', { name: 'Halfway' })).body;
  const was = await count();
  await app.db.query("ALTER TABLE leads ADD CONSTRAINT trip CHECK (name <> 'Halfway' OR stage_id <> 'stage-won')"); // the last step will fail
  try { assert.equal((await app.owner.patch(`/leads/${lead.id}`, { version: 1, changes: { stage_id: 'stage-won' } })).status, 500); } finally { await app.db.query('ALTER TABLE leads DROP CONSTRAINT trip'); }
  assert.deepEqual(await count(), was);
  assert.equal((await app.owner.patch(`/leads/${lead.id}`, { version: 1, changes: { stage_id: 'stage-won' } })).status, 200);
});

test('no database, a wrong address, or the wrong copy: closed, in plain words', async () => {
  for (const [vars, expected] of [[{ DATABASE_URL: '' }, /not set up yet/], [{ DATABASE_URL: 'postgresql://u:secret-word@127.0.0.1:1/x' }, /couldn't be reached/]]) {
    const cut = await openApp({ vars });
    try {
      const { status, body } = await cut.owner.get('/clients');
      assert.equal(status, 503);
      assert.match(body.error, expected);
      assert.doesNotMatch(JSON.stringify(body), /secret-word|127\.0/);
    } finally { await cut.close(); }
  }
  const mixed = await openApp({ vars: { DATABASE_URL: app.url, COPY: 'real' } }); // the real app, on the practice database
  try { assert.match((await mixed.owner.get('/clients')).body.error, /different copy/); } finally { await mixed.close(); }
});

test('if the line drops while saving, it says it cannot tell', async () => {
  const { port } = new URL(app.url);
  const dropper = createServer((from) => {
    const to = connect(port, '127.0.0.1');
    to.pipe(from);
    from.on('data', (data) => { if (data.includes('COMMIT\0')) { from.destroy(); to.destroy(); } else to.write(data); });
    for (const socket of [from, to]) socket.on('error', () => {});
  });
  await new Promise((resolve) => dropper.listen(0, '127.0.0.1', resolve));
  const db = openDatabase(`postgresql://postgres@127.0.0.1:${dropper.address().port}/postgres`);
  try { await assert.rejects(db.transaction((tx) => tx.query('SELECT 1')), /can't tell if it saved/); } finally { await db.close(); dropper.close(); }
});

test('one connection setting: across the internet it is always locked and checked', () => {
  const online = connectionSettings('postgresql://me:p%40ss@db.example.com:6543/board?sslmode=disable');
  assert.deepEqual([online.host, online.port, online.user, online.password, online.database, online.ssl], ['db.example.com', 6543, 'me', 'p@ss', 'board', { rejectUnauthorized: true }]);
  assert.equal(connectionSettings('postgres://postgres@127.0.0.1:5432/postgres').ssl, false);
  for (const bad of [undefined, '', 'db.example.com', 'https://db.example.com', 'mysql://a@b/c']) assert.throws(() => connectionSettings(bad), /not set up/);
});

test("this computer's database keeps callers apart, even when one hangs up in the middle", async () => {
  const local = await startDatabase();
  const wrong = [];
  try {
    await local.db.query('CREATE TABLE tally (n INTEGER); INSERT INTO tally VALUES (0)');
    await Promise.all(Array.from({ length: 24 }, async (_, i) => {
      for (let k = 0; k < 8; k++) {
        const db = openDatabase(local.url); // a new caller every time, as the app does
        const answer = i % 2 ? await db.query('SELECT $1::text AS v', [`${i}-${k}`]) : await db.query('SELECT $1::text AS v, 1 AS w', [`${i}-${k}`]);
        if (answer.rows[0].v !== `${i}-${k}`) wrong.push(answer.rows[0]);
        await assert.rejects(db.query('SELECT $1::int', ['not a number']));
        await db.transaction(async (tx) => { const { rows: [{ n }] } = await tx.query('SELECT n FROM tally'); await tx.query('UPDATE tally SET n = $1', [n + 1]); });
        await db.close();
      }
    }));
    assert.deepEqual(wrong, []);
    const left = openDatabase(local.url);
    left.transaction(async (tx) => { await tx.query('UPDATE tally SET n = -1'); await left.close(); }).catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.equal((await local.db.query('SELECT n FROM tally')).rows[0].n, 24 * 8, 'an unfinished save is undone');
  } finally { await local.close(); }
});

test('a full copy from the first version of the app still loads', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'client-board-'));
  try {
    writeFileSync(join(folder, 'old.json'), JSON.stringify(old));
    const check = await run(['scripts/restore-check.mjs', join(folder, 'old.json')], { CLIENT_BOARD_BACKUPS: folder });
    assert.equal(check.status, 0, check.output);
    assert.equal(check.output.match(/every field the same/g).length, TABLES.length);
  } finally { rmSync(folder, { recursive: true }); }
});

test('the practice commands: set up, name the owner, refuse a second one, load a copy, refuse the wrong database', async () => {
  const practice = await startDatabase();
  const online = (address, ...args) => run(['scripts/online.mjs', 'practice', ...args], { PRACTICE_DATABASE_URL: address });
  const folder = mkdtempSync(join(tmpdir(), 'client-board-'));
  try {
    assert.match((await online(practice.url, 'owner', 'a@example.com', 'A', 'B')).output, /First run: npm run practice:db/);
    const set = await online(practice.url, 'db');
    assert.equal(set.status, 0, set.output);
    assert.match((await online(practice.url, 'db')).output, /already up to date/);
    const owner = await online(practice.url, 'owner', 'New@example.com', "O'Neil", 'My Studio');
    assert.equal(owner.status, 0, owner.output);
    assert.match((await online(practice.url, 'owner', 'b@example.com', 'B', 'B')).output, /already has an owner/);
    assert.deepEqual((await (await openData(practice.db, 'new@example.com', 'practice')).me()).name, "O'Neil");

    const real = await newDatabase('real', false);
    try { assert.match((await online(real.url, 'db')).output, /That is the real database/); } finally { await real.close(); }
    const other = await startDatabase();
    try {
      await other.db.query('CREATE TABLE somebody_elses (id INTEGER)');
      assert.match((await online(other.url, 'db')).output, /something else in it/);
    } finally { await other.close(); }

    writeFileSync(join(folder, 'old.json'), JSON.stringify(old));
    await run(['scripts/restore-check.mjs', join(folder, 'old.json')], { CLIENT_BOARD_BACKUPS: folder });
    const file = join(folder, readdirSync(folder).find((name) => name.endsWith('.sql')));
    assert.match((await online(practice.url, 'load', file)).output, /already has a business/);
    const empty = await newDatabase('practice', false);
    try {
      const loaded = await online(empty.url, 'load', file);
      assert.match(loaded.output, /Done\. 7 clients and 7 leads/);
      assert.ok(await openData(empty.db, 'olive@example.com', 'practice'));
    } finally { await empty.close(); }
  } finally { await practice.close(); rmSync(folder, { recursive: true }); }
});
