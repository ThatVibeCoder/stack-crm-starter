// The task list: who can see and change what, a full copy and back, the agent's commands, and the page.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { after, before, test } from 'node:test';
import { ROOT, cleanEnv } from '../scripts/lib.mjs';
import { restoreCheck } from './app-copy.mjs';
import { PHONE, api, base, folder, open, skip, startApp, stopApp } from './browser.mjs';
import { OTHER_BUSINESS, openApp } from './helpers.mjs';

let app;
before(async () => { app = await openApp(); await app.db.query(OTHER_BUSINESS); await startApp(); });
after(async () => { await app.close(); await stopApp(); });
const added = async (who, task) => { const { status, body } = await who.post('/to_dos', task); assert.equal(status, 200, JSON.stringify(body)); return body; };
const find = async (who, id) => (await who.get('/to_dos')).body.items.find((task) => task.id === id);

test('it starts empty, the team shares it, and another business can\'t see, change or point at it', async () => {
  assert.deepEqual((await app.owner.get('/to_dos')).body, { my_id: 'team-olive', items: [] });
  const zed = await app.as('zed@example.com');
  const task = await added(app.owner, { name: 'Call them', client_id: 'client-1', person_id: 'team-sam' });
  assert.deepEqual([(await find(app.staff, task.id)).is_mine, (await find(app.owner, task.id)).is_mine], [true, false]);
  assert.equal((await app.staff.patch(`/to_dos/${task.id}`, { version: 1, changes: { priority: 'High' } })).status, 200);
  assert.deepEqual((await zed.get('/to_dos')).body.items, []);
  for (const [path, body] of [['', { version: 2, changes: { name: 'X' } }]]) assert.equal((await zed.patch(`/to_dos/${task.id}${path}`, body)).status, 404);
  assert.equal((await zed.post(`/to_dos/${task.id}/agent`, { step: 'take', agent: 'Claude' })).status, 404);
  assert.equal((await zed.post(`/to_dos/${task.id}/trash`, { version: 2 })).status, 404);
  for (const [link, status] of [[{ client_id: 'other-client' }, 409], [{ lead_id: 'other-lead' }, 409], [{ person_id: 'team-zed' }, 400], [{ client_id: 'client-1', lead_id: 'lead-1' }, 400], [{ agent: 'Claude' }, 400], [{ status: 'Agent on it' }, 400], [{ account_id: 'acct-2' }, 400]]) {
    assert.equal((await app.owner.post('/to_dos', { name: 'Sneaky', ...link })).status, status, JSON.stringify(link));
  }
  await assert.rejects(app.db.query("UPDATE to_dos SET client_id = NULL, lead_id = 'other-lead'"), /foreign key/, 'the database refuses it too');
  await app.owner.post(`/to_dos/${task.id}/trash`, { version: 2 });
  assert.equal((await app.staff.post(`/to_dos/${task.id}/erase`, { version: 3 })).status, 403);
  assert.equal((await app.staff.post(`/to_dos/${task.id}/restore`, { version: 3 })).status, 200);
});

test('the status follows who has it, and a month\'s work never changes', async () => {
  const months = (await app.db.query('SELECT * FROM tasks')).rows;
  let task = await added(app.owner, { name: 'Order cards' });
  const save = async (changes) => { task = (await app.owner.patch(`/to_dos/${task.id}`, { version: task.version, changes })).body; return task.status; };
  assert.equal(task.status, 'New');
  assert.equal(await save({ person_id: 'team-sam' }), 'To do');
  assert.equal(await save({ status: 'On hold' }), 'On hold');
  assert.equal(await save({ status: 'Open' }), 'To do');
  assert.equal(await save({ status: 'Done' }), 'Done');
  assert.ok(task.done_on && task.done_by === 'Olive Owner');
  assert.equal(await save({ status: 'Open', person_id: '' }), 'New');
  assert.equal(task.done_on, '');
  assert.deepEqual((await app.db.query('SELECT * FROM tasks')).rows, months);
});

test('one agent takes it, only that one can go on, and a person can hand it back', async () => {
  const { id } = await added(app.owner, { name: 'Fix the form', staff_notes: 'It is blue' });
  const step = (body) => app.owner.post(`/to_dos/${id}/agent`, body);
  const both = await Promise.all(['Claude', 'Codex'].map((agent) => step({ step: 'take', agent })));
  assert.deepEqual(both.map(({ status }) => status).sort(), [200, 409]);
  const [has, not] = both[0].status === 200 ? ['Claude', 'Codex'] : ['Codex', 'Claude'];
  assert.equal((await step({ step: 'finish', agent: not, note: 'x' })).status, 409);
  assert.equal((await step({ step: 'hand over', agent: has, note: 'Which one?', person_id: 'team-zed' })).status, 400);
  const { body } = await step({ step: 'hand over', agent: has, note: 'Which one?', person_id: 'team-sam' });
  assert.deepEqual([body.status, body.agent, body.question, body.person_id], ['Needs a person', '', 'Which one?', 'team-sam']);
  assert.match(body.staff_notes, new RegExp(`^It is blue\\n[\\d-]+ ${has}: for Sam Staff: Which one\\?$`));
  const back = (await app.staff.patch(`/to_dos/${id}`, { version: body.version, changes: { person_id: '' } })).body;
  assert.deepEqual([back.status, back.question], ['New', '']);
  await step({ step: 'take', agent: has });
  const done = (await step({ step: 'finish', agent: has, note: 'Done' })).body;
  assert.deepEqual([done.status, done.done_by], ['Done', has]);
  assert.ok((await app.owner.get(`/history?type=to-do&id=${id}`)).body.items.some((line) => line.action === `had ${has} finish`));
});

test('a full copy brings every task back, and deleting someone forever takes theirs along, history too', async () => {
  const lead = (await app.owner.post('/leads', { name: 'Gone Lead' })).body;
  const theirs = await added(app.owner, { name: 'Gone Lead secret', lead_id: lead.id });
  const copy = (await app.owner.post('/export', {})).body;
  assert.ok(copy.counts.to_dos >= 4);
  const { status, output } = restoreCheck(ROOT, copy);
  assert.equal(status, 0, output);
  assert.match(output, new RegExp(`OK +to_dos: ${copy.counts.to_dos} in the file, ${copy.counts.to_dos} restored, every field the same`));
  const trashed = (await app.owner.post(`/leads/${lead.id}/trash`, { version: 1 })).body;
  assert.equal(await find(app.owner, theirs.id), undefined, 'it waits in Trash with them');
  assert.equal((await app.owner.post(`/leads/${lead.id}/erase`, { version: trashed.version })).status, 200);
  assert.deepEqual((await app.db.query('SELECT 1 FROM to_dos WHERE id = $1', [theirs.id])).rows, []);
  assert.doesNotMatch(JSON.stringify((await app.db.query('SELECT * FROM activity')).rows), /Gone Lead/);
});

function crm(...words) {
  const child = spawn(process.execPath, [`${ROOT}scripts/crm.mjs`, ...words], { env: cleanEnv({ CLIENT_BOARD_STATE: folder }) });
  let said = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => { said += data; });
  return new Promise((resolve) => child.once('close', (status) => resolve({ status, said })));
}

test('on the page and from the terminal: a person adds one, an agent works on it and hands it over', { skip }, async () => {
  assert.match((await crm('tasks')).said, /Nothing open/);
  const page = await open('owner', 'client/client-4');
  await page.getByRole('button', { name: 'Add a task' }).click();
  await page.getByLabel('What needs doing').fill('Send the photos');
  await page.getByRole('button', { name: 'Add task' }).click();
  await page.locator('.their-tasks .row', { hasText: 'Send the photos' }).getByText('New').waitFor();
  await api(page, 'POST', '/to_dos', { name: 'Another one' });

  assert.match((await crm('tasks')).said, /Send the photos \| NEW, an agent can take it \| client Dev Hart/);
  assert.equal((await crm('take', 'Send the photos')).status, 1, 'it has to say who it is');
  assert.match((await crm('take', 'send the photos', '--agent', 'Claude')).said, /^Claude has it now: /);
  assert.match((await crm('take', 'Send the photos', '--agent', 'Codex')).said, /Claude already has that task/);
  await page.goto(`${base}/#todo`);
  await page.getByText("Claude's on it").waitFor();
  assert.match((await crm('note', 'Send the photos', 'Found 12', '--agent', 'Claude')).said, /Note added/);
  assert.match((await crm('hand', 'Send the photos', 'Sam Staff', 'Which album?', '--agent', 'Claude')).said, /Sam Staff has it now/);
  await crm('take', 'Another one', '--agent', 'Claude');
  assert.match((await crm('finish', 'Another one', 'All good', '--agent', 'Claude')).said, /^Finished: Another one/);

  const phone = await open('staff', 'todo/mine', PHONE);
  const row = phone.locator('.row', { hasText: 'Send the photos' });
  await row.getByText('Needs Sam Staff').waitFor();
  assert.equal(await phone.locator('.row').count(), 1);
  assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await row.click();
  assert.match(await phone.getByLabel('Staff notes').inputValue(), /Claude: Found 12\n.*Which album\?$/);
  await phone.getByLabel('Status').selectOption('Done');
  await phone.getByRole('button', { name: 'Save' }).click();
  await phone.getByText('Nothing for you right now.').waitFor();
  assert.deepEqual([...page.errors, ...phone.errors], []);
});
