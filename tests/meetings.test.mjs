import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { ROOT } from '../scripts/lib.mjs';
import { CHANGES } from '../src/changes.js';
import { STAFF_ONLY, TABLES } from '../src/fields.js';
import { changed, restoreCheck } from './app-copy.mjs';
import { OTHER_BUSINESS, openApp } from './helpers.mjs';

let app, staff, owner, other;
before(async () => {
  app = await openApp();
  ({ staff, owner } = app);
  await app.db.query(OTHER_BUSINESS);
  other = await app.as('zed@example.com');
});
after(() => app.close());

const call = { title: 'First call', meeting_date: '2026-12-28', attendees: 'The design team', staff_notes: "Private details\nDon't print", promises: 'Send draft\nGet feedback' };
const add = async (record) => {
  const result = await staff.post('/meetings', { ...call, ...record });
  assert.equal(result.status, 200);
  return result.body;
};
const tasks = async () => (await staff.get('/to_dos')).body.items;
const meetings = async (query = '') => (await staff.get('/meetings' + query)).body;
const move = async (lead, stage_id) => {
  const result = await staff.patch('/leads/' + lead.id, { version: lead.version, changes: { stage_id } });
  assert.equal(result.status, 200);
  return result.body;
};

test('a fresh database gets template change 0005 with no sample meetings or tasks', async () => {
  const name = '0005_meetings_and_setup.sql';
  assert.ok(CHANGES.includes(name));
  assert.ok(TABLES.includes('meetings') && STAFF_ONLY.tables.includes('meetings'));
  assert.equal((await app.db.query('SELECT name FROM schema_changes WHERE name = $1', [name])).rows.length, 1);
  assert.deepEqual(await meetings(), []);
  assert.deepEqual(await tasks(), []);
  assert.equal((await owner.get('/setup')).body.version, 1);
});

test('only new clients from wins get setup, once, even after undo, a second win or a matching email', async () => {
  const setup = (await owner.get('/setup')).body;
  assert.ok(setup.steps);
  assert.equal((await staff.get('/setup')).status, 403);
  assert.equal((await staff.patch('/setup', setup)).status, 403);
  assert.equal((await owner.patch('/setup', { ...setup, steps: 'Call\ncall' })).status, 400);
  assert.equal((await owner.patch('/setup', { ...setup, steps: 'Get files\n\n  Book call ' })).status, 200);
  assert.equal((await owner.patch('/setup', setup)).status, 409);
  assert.deepEqual((await other.get('/setup')).body, setup);
  const setupHistory = async (who) => (await who.get('/history')).body.items.filter((item) => item.record_type === 'setup');
  assert.equal((await setupHistory(owner))[0].after.steps, 'Get files\nBook call');
  assert.deepEqual(await setupHistory(staff), []);
  assert.deepEqual(await setupHistory(other), []);
  const lead = (await staff.post('/leads', { name: 'New Studio', email: 'studio@example.com' })).body;
  const win = await move(lead, 'stage-won');
  const first = await tasks();
  assert.deepEqual(first.map((row) => row.name), ['Get files', 'Book call']);
  assert.ok(first.every((row) => row.status === 'New' && row.client_id === win.client_id));
  assert.equal((await staff.patch('/leads/' + lead.id, { version: 1, changes: { stage_id: 'stage-won' } })).status, 409);
  await move(await move(win, 'stage-new'), 'stage-won');
  const repeat = (await owner.post('/leads', { name: 'Another enquiry', email: lead.email })).body;
  assert.equal((await move(repeat, 'stage-won')).client_id, win.client_id);
  await owner.patch('/setup', { version: 2, steps: '' });
  await move({ id: 'lead-2', version: 1 }, 'stage-won');
  assert.deepEqual(await tasks(), first);
  assert.deepEqual((await app.db.query('SELECT * FROM tasks')).rows, []);
});

test('signed out, off-team, invalid links, foreign records and forged fields are refused', async () => {
  for (const [path, method] of [['/api/meetings', 'POST'], ['/api/setup', 'PATCH']]) {
    assert.equal((await app.raw(path)).status, 401);
    assert.equal((await app.raw(path, { method })).status, 401);
  }
  assert.equal((await (await app.as('unknown@example.com')).get('/meetings')).status, 403);
  for (const bad of [{ client_id: '' }, { lead_id: 'lead-1' }, { account_id: 'acct-2' }, { role: 'owner' }, { meeting_date: '2026-02-31' },
    { title: ' ' }, { promises: 'x'.repeat(201) }, { staff_notes: 25 }]) {
    assert.equal((await staff.post('/meetings', { ...call, client_id: 'client-1', ...bad })).status, 400);
  }
  for (const link of [{ client_id: 'other-client' }, { lead_id: 'other-lead' }]) assert.equal((await owner.post('/meetings', { ...call, ...link })).status, 409);
  const { id } = await add({ client_id: 'client-1' });
  assert.deepEqual((await other.get('/meetings')).body, []);
  assert.equal((await other.patch('/meetings/' + id, { version: 1, changes: { title: 'Other' } })).status, 404);
  for (const action of ['task', 'trash', 'restore', 'erase']) assert.equal((await other.post(`/meetings/${id}/${action}`, { version: 1, index: 0 })).status, 404);
  assert.equal((await app.db.query("SELECT relrowsecurity FROM pg_class WHERE relname = 'meetings'")).rows[0].relrowsecurity, true);
  await assert.rejects(app.db.query("UPDATE meetings SET client_id = 'other-client'"), /foreign key/);
});

test('staff edits, latest, newest first, lead calls on a won client, one task per promise and no notes in History', async () => {
  const mark = (await staff.get('/latest')).body.mark;
  const first = await add({ lead_id: 'lead-6', meeting_date: '2026-11-03' });
  const latest = await add({ client_id: 'client-4' });
  const path = '/meetings/' + latest.id;
  assert.notEqual((await staff.get('/latest')).body.mark, mark);
  assert.deepEqual((await meetings('?client_id=client-4')).map((row) => row.id), [latest.id, first.id]);
  assert.equal((await meetings('?lead_id=lead-6'))[0].staff_notes, call.staff_notes);
  assert.equal((await staff.patch(path, { version: 1, changes: { staff_notes: 'Private edit' } })).status, 200);
  assert.equal((await owner.patch(path, { version: 1, changes: { title: 'Stale' } })).status, 409);
  const make = (version, index) => staff.post(path + '/task', { version, index });
  assert.equal((await make(1, 0)).status, 409);
  assert.equal((await make(2, 9)).status, 400);
  const pair = await Promise.all([make(2, 1), make(2, 1)]);
  assert.equal(pair[0].status, 200);
  assert.equal(pair[0].body.id, pair[1].body.id);
  const task = pair[0].body;
  assert.deepEqual([task.name, task.meeting_id, task.client_id], ['Get feedback', latest.id, 'client-4']);
  assert.equal((await staff.patch('/to_dos/' + task.id, { version: 1, changes: { client_id: 'client-1' } })).status, 400);
  assert.equal((await make(2, 0)).body.name, 'Send draft');
  assert.equal((await staff.patch(path, { version: 2, changes: { promises: 'Get feedback again' } })).status, 409);
  await staff.post('/to_dos/' + task.id + '/trash', { version: 1 });
  assert.equal((await make(2, 1)).status, 409);
  assert.ok((await meetings()).find((row) => row.id === latest.id).tasked.some((item) => item.trashed));
  await staff.post('/to_dos/' + task.id + '/restore', { version: 2 });
  assert.equal((await tasks()).filter((row) => row.meeting_id === latest.id).length, 2);
  assert.equal((await staff.post(`/meetings/${first.id}/task`, { version: 1, index: 0 })).body.lead_id, first.lead_id);
  const history = (await owner.get('/history')).body.items;
  assert.ok(history.some((row) => row.record_type === 'meeting' && row.action === 'changed'));
  assert.doesNotMatch(JSON.stringify(history), /Private|design team/);
});

test('a full copy restores every field and a missing meetings table from a current copy is refused', async () => {
  const row = await add({ client_id: 'client-2' });
  await staff.post(`/meetings/${row.id}/task`, { version: 1, index: 0 });
  await staff.post(`/meetings/${row.id}/trash`, { version: 1 });
  const copy = (await owner.post('/export', {})).body;
  assert.ok(copy.tables.meetings.find((item) => item.id === row.id).deleted_at);
  assert.ok(copy.tables.to_dos.some((item) => item.meeting_id === row.id));
  await staff.post(`/meetings/${row.id}/restore`, { version: 2 });
  assert.ok(copy.tables.meetings.some((row) => row.staff_notes === call.staff_notes));
  const check = restoreCheck(ROOT, copy);
  assert.equal(check.status, 0, check.output);
  assert.match(check.output, /OK +meetings: .*every field the same/);
  assert.doesNotMatch(check.output, /Private/);
  const without = (one) => { delete one.tables.meetings; delete one.counts.meetings; };
  assert.equal(restoreCheck(ROOT, await changed(copy, without)).status, 1);
});

test('meeting Trash, restore, stale Empty Trash, owner erase and parent deletion protect the notes and history', async () => {
  const row = await add({ client_id: 'client-3' });
  const path = '/meetings/' + row.id;
  const task = (await staff.post(path + '/task', { version: 1, index: 0 })).body;
  assert.equal((await staff.post(path + '/trash', { version: 1 })).status, 200);
  assert.equal((await app.raw('/api/trash')).status, 401);
  assert.ok(!(await other.get('/trash')).body.items.some((item) => item.id === row.id));
  const items = (await staff.get('/trash')).body.items;
  assert.ok(items.some((item) => item.id === row.id && !item.staff_notes));
  assert.equal((await staff.post(path + '/erase', { version: 2 })).status, 403);
  assert.equal((await staff.post(path + '/restore', { version: 2 })).body.staff_notes, call.staff_notes);
  assert.equal((await owner.post('/trash/empty', { items })).body.left, 1);
  await staff.post(path + '/trash', { version: 3 });
  assert.equal((await owner.post(path + '/erase', { version: 4 })).status, 200);
  assert.equal((await tasks()).find((item) => item.id === task.id).meeting_id, null);
  const lead = await add({ lead_id: 'lead-7', title: 'Private title' });
  const link = '/meetings/' + lead.id;
  await staff.post('/leads/lead-7/trash', { version: 1 });
  assert.deepEqual(await meetings('?lead_id=lead-7'), []);
  assert.equal((await staff.post(link + '/task', { version: 1, index: 0 })).status, 409);
  await staff.post('/leads/lead-7/restore', { version: 2 });
  assert.equal((await meetings('?lead_id=lead-7')).length, 1);
  await staff.post(link + '/trash', { version: 1 });
  await staff.post('/leads/lead-7/trash', { version: 3 });
  assert.equal((await staff.post(link + '/restore', { version: 2 })).status, 409);
  const parent = { type: 'leads', id: 'lead-7', version: 4 };
  assert.equal((await owner.post('/trash/empty', { items: [parent] })).body.left, 1);
  assert.equal((await owner.post('/leads/lead-7/erase', { version: 4 })).status, 200);
  assert.doesNotMatch(JSON.stringify((await owner.post('/export', {})).body), /Private title/);
});

test('Trash warns before deleting a meeting takes records in a custom table with it', async (t) => {
  const { db, owner, staff, close } = await openApp();
  t.after(close);
  const { body: row } = await staff.post('/meetings', { ...call, client_id: 'client-1' });
  const path = '/meetings/' + row.id;
  await db.query(`CREATE TABLE own_zz_followups (
    id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts (id),
    meeting_id TEXT REFERENCES meetings (id) ON DELETE CASCADE
  ); ALTER TABLE own_zz_followups ENABLE ROW LEVEL SECURITY`);
  await db.query("INSERT INTO own_zz_followups VALUES ('1', 'acct-demo', $1)", [row.id]);
  assert.equal((await staff.post(path + '/trash', { version: row.version })).status, 200);
  const { items, takesAlong } = (await owner.get('/trash')).body;
  const item = items.find((item) => item.id === row.id);
  assert.ok(takesAlong.includes(item.type));
  assert.equal((await db.query('SELECT id FROM own_zz_followups')).rows.length, 1);
  assert.equal((await owner.post(path + '/erase', { version: item.version })).status, 200);
  assert.equal((await db.query('SELECT id FROM own_zz_followups')).rows.length, 0);
});

test('setup, teammate and full copy changes only move the owner mark and stay out of staff history', async (t) => {
  const { owner, staff, close } = await openApp();
  t.after(close);
  const mark = async (who) => (await who.get('/latest')).body.mark;
  const was = await mark(staff);
  let previous = await mark(owner);
  for (const change of [
    () => owner.patch('/setup', { version: 1, steps: 'Private step' }),
    () => owner.post('/team', { name: 'New member', email: 'test-member@example.com', role: 'member' }),
    () => owner.post('/export', {}),
  ]) {
    assert.equal((await change()).status, 200);
    const now = await mark(owner);
    assert.notEqual(now, previous);
    previous = now;
    assert.equal(await mark(staff), was);
  }
  for (const path of ['/history', '/history?type=setup&id=acct-demo', '/history?before=9999']) {
    assert.deepEqual((await staff.get(path)).body, { items: [], more: false });
  }
  const account = (await owner.get('/me')).body.account;
  await owner.patch('/business', { was: account, ...account, color: 'purple' });
  assert.notEqual(await mark(staff), was);
  assert.deepEqual((await staff.get('/history')).body.items.map((item) => item.record_type), ['business']);
  assert.deepEqual((await owner.get('/history')).body.items.map((item) => item.record_type), ['business', 'account', 'teammate', 'setup']);
});
