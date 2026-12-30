import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { ROOT } from '../scripts/lib.mjs';
import { STAFF_ONLY } from '../src/fields.js';
import { restoreCheck } from './app-copy.mjs';
import { OTHER_BUSINESS, openApp, token } from './helpers.mjs';

let app, other;
before(async () => {
  app = await openApp();
  await app.db.query(OTHER_BUSINESS);
  other = await app.as('zed@example.com');
});
after(() => app.close());

const report = { run_id: 'report.1', automation: 'monday', team: 'Sales', name: 'Weekly report' };
const finish = { run_id: report.run_id, result: 'Done', note: '<b>Three</b>\nReady to read', url: 'https://example.org/report' };
const list = async who => (await who.get('/executions')).body;

test('reports need an active login and the app header, and accept only the fields for this step', async () => {
  assert.ok(STAFF_ONLY.tables.includes('executions'));
  assert.equal((await app.raw('/api/executions')).status, 401);
  assert.equal((await app.raw('/api/executions/start', { method: 'POST', headers: { 'x-client-board': '1' }, body: '{}' })).status, 401);
  assert.equal((await app.raw('/api/executions/start', { method: 'POST', headers: { 'cf-access-jwt-assertion': await token('sam@example.com') }, body: '{}' })).status, 403);
  const outsider = await app.as('outside@example.com');
  assert.equal((await outsider.get('/executions')).status, 403);
  assert.equal((await outsider.post('/executions/start', report)).status, 403);
  for (const patch of [{ run_id: '' }, { team: null }, { name: ' ' }, { account_id: 'acct-2' }, { automation: '/bad' }, { role: 'owner' }, { created_at: 'x' }]) {
    assert.equal((await app.staff.post('/executions/start', { ...report, ...patch })).status, 400);
  }
  for (const patch of [{ result: 'Running' }, { url: 'javascript:alert(1)' }, { url: '//example.org' }, { url: 'https://user@example.org' },
    { note: 'n'.repeat(2001) }, { note: {} }, { finished_at: 'x' }, { account_id: 'acct-2' }]) {
    assert.equal((await app.owner.post('/executions/finish', { ...finish, ...patch })).status, 400);
  }
  assert.deepEqual(await list(app.owner), []);
});

test('one run per business, late starts stay finished and corrections preserve both times and private History', async () => {
  const { staff, owner } = app;
  const mark = (await staff.get('/latest')).body.mark;
  const first = await staff.post('/executions/start', report);
  assert.equal(first.status, 200);
  assert.notEqual((await staff.get('/latest')).body.mark, mark);
  assert.deepEqual(await owner.post('/executions/start', report), first);
  assert.equal((await owner.post('/executions/start', { ...report, team: 'Different' })).status, 409);
  assert.equal((await list(owner))[0].result, 'Running');
  assert.deepEqual(await list(other), []);
  assert.equal((await other.post('/executions/finish', finish)).status, 404);
  assert.equal((await other.post('/executions/start', { ...report, name: 'Other job' })).status, 200);
  assert.deepEqual(await staff.post('/executions/finish', finish), first);
  const [done] = await list(staff);
  assert.equal(done.result, 'Done');
  assert.equal(done.note, finish.note);
  assert.ok(done.finished_at >= done.started_at && !('account_id' in done));
  assert.deepEqual(await owner.post('/executions/finish', finish), first);
  assert.deepEqual(await owner.post('/executions/start', report), first);
  assert.deepEqual(await list(owner), [done]);
  assert.deepEqual(await owner.post('/executions/finish', { run_id: report.run_id, result: 'Needs a person' }), first);
  assert.deepEqual(await list(staff), [{ ...done, result: 'Needs a person' }]);
  assert.equal((await list(other))[0].result, 'Running');
  const history = (await staff.get('/history?type=execution&id=' + done.id)).body.items;
  assert.deepEqual(history.map(line => line.action), ['updated', 'finished', 'started']);
  assert.doesNotMatch(JSON.stringify(history), /Three|example.org/);
  assert.equal((await staff.post('/export', {})).status, 403);
  const copy = (await owner.post('/export', {})).body;
  assert.equal(copy.counts.executions, 1);
  assert.equal(copy.tables.executions[0].staff_notes, finish.note);
  const restored = restoreCheck(ROOT, copy);
  assert.equal(restored.status, 0, restored.output);
  assert.match(restored.sql, /INSERT INTO executions .*report\.1/);
});

test('a team can report alone and a missing finish can arrive after 24 hours', async () => {
  const { staff, db } = app;
  const body = { run_id: 'review.1', team: 'Review', name: 'Read the draft' };
  assert.equal((await staff.post('/executions/start', body)).status, 200);
  assert.equal((await list(staff))[0].name, body.name);
  await db.query("UPDATE executions SET created_at = '2020-01-01T10:00:00.000Z' WHERE run_id = 'review.1'");
  assert.equal((await list(staff)).at(-1).result, 'No finish reported');
  assert.equal((await staff.post('/executions/finish', { run_id: body.run_id, result: 'Failed', url: 'http://example.org' })).status, 200);
  assert.equal((await list(staff)).at(-1).result, 'Failed');
});
