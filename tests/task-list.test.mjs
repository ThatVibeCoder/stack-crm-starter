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

test('turning a teammate off frees their open tasks, and says so in the history', async () => {
  const uma = (await app.owner.post('/team', { name: 'Uma Two', email: 'uma@example.com', role: 'member' })).body;
  const open = await added(app.owner, { name: 'Still open', person_id: uma.id, status: 'On hold' });
  const done = await added(app.owner, { name: 'Long done', person_id: uma.id, status: 'Done' });
  assert.equal((await app.owner.patch(`/team/${uma.id}`, { version: 1, changes: { active: false } })).status, 200);
  const now = await find(app.owner, open.id);
  assert.deepEqual([now.status, now.person_id], ['New', '']);
  assert.equal((await find(app.owner, done.id)).person_id, uma.id);
  const [line] = (await app.owner.get(`/history?type=to-do&id=${open.id}`)).body.items;
  assert.deepEqual([line.before, line.after], [{ status: 'On hold', person: 'Uma Two' }, { status: 'New', person: '' }]);
});

test('emptying Trash keeps the person a changed task is about, so the task stays too', async () => {
  const uma = (await app.owner.post('/team', { name: 'Uma Three', email: 'uma3@example.com', role: 'member' })).body;
  for (const [type, link] of [['leads', 'lead_id'], ['clients', 'client_id']]) {
    const who = (await app.owner.post(`/${type}`, { name: 'Kept Along' })).body;
    const task = await added(app.owner, { name: 'Changed since', [link]: who.id, person_id: uma.id });
    await app.owner.post(`/to_dos/${task.id}/trash`, { version: 1 });
    await app.owner.post(`/${type}/${who.id}/trash`, { version: who.version });
  }
  const shown = async () => (await app.owner.get('/trash')).body.items.filter((item) => ['Kept Along', 'Changed since'].includes(item.name)).map(({ type, id, version }) => ({ type, id, version }));
  const items = await shown();
  await app.owner.patch(`/team/${uma.id}`, { version: 1, changes: { active: false } });
  assert.deepEqual((await app.owner.post('/trash/empty', { items })).body, { erased: 0, left: 4 });
  assert.equal((await shown()).length, 4);
  assert.deepEqual((await app.owner.post('/trash/empty', { items: await shown() })).body, { erased: 4, left: 0 });
});

test('full notes never stop an agent', async () => {
  const full = 'x'.repeat(10_000);
  for (const last of [{ step: 'finish' }, { step: 'hand over', person_id: 'team-sam' }]) {
    const { id } = await added(app.owner, { name: 'Full', staff_notes: full });
    for (const step of [{ step: 'take' }, { step: 'note', note: 'One more' }, { ...last, note: 'The end' }]) assert.equal((await app.owner.post(`/to_dos/${id}/agent`, { agent: 'Claude', ...step })).status, 200, step.step);
    const { staff_notes: notes } = await find(app.owner, id);
    assert.ok(notes.startsWith(full) && /One more\n.*The end$/.test(notes));
  }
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
  await phone.getByText('No extra tasks.', { exact: false }).waitFor();
  await phone.getByRole('link', { name: 'Check your clients’ monthly work.' }).click();
  await phone.getByRole('heading', { name: 'This month', exact: true }).waitFor();
  assert.deepEqual([...page.errors, ...phone.errors], []);
});

test('a title that looks like another task\'s code is never guessed at', { skip }, async () => {
  const page = await open('owner');
  const { id } = await api(page, 'POST', '/to_dos', { name: 'The real one' });
  await api(page, 'POST', '/to_dos', { name: id.slice(0, 8) });
  const { status, said } = await crm('take', id.slice(0, 8), '--agent', 'Claude');
  assert.equal(status, 1);
  assert.match(said, /fits 2 open tasks[^]*The real one/);
  assert.ok((await api(page, 'GET', '/to_dos')).items.every((task) => task.status !== 'Agent on it'));
});

test('a note an agent adds while someone types is shown before it can be replaced, and deleting forever counts the open tasks', { skip }, async () => {
  const page = await open('owner');
  const lead = await api(page, 'POST', '/leads', { name: 'Leaving Lead' });
  const { id } = await api(page, 'POST', '/to_dos', { name: 'Shared notes', lead_id: lead.id });
  const step = (body) => api(page, 'POST', `/to_dos/${id}/agent`, { agent: 'Claude', ...body });
  await step({ step: 'take' });
  await page.goto(`${base}/#todo`);
  await page.locator('.row', { hasText: 'Shared notes' }).click();
  await page.getByLabel('Staff notes').fill('Typed by hand');
  await step({ step: 'note', note: 'Found the cause' });
  const save = page.getByRole('button', { name: 'Save', exact: true });
  await save.click();
  const box = page.getByRole('alert');
  await box.getByText('Found the cause').waitFor();
  await box.getByText('Typed by hand').waitFor();
  await step({ step: 'note', note: 'And a second' });
  await page.getByRole('button', { name: 'Keep mine and save' }).click();
  await box.getByText('And a second').waitFor(); // a newer one is shown too, before anything is replaced
  assert.match((await api(page, 'GET', '/to_dos')).items.find((task) => task.id === id).staff_notes, /Found the cause\n.*And a second$/);
  await page.getByRole('button', { name: 'Keep mine and save' }).click();
  await page.getByText('Saved.').waitFor();

  await api(page, 'POST', `/leads/${lead.id}/trash`, { version: 1 });
  await page.goto(`${base}/#trash`);
  await page.locator('.row', { hasText: 'Leaving Lead' }).getByRole('button', { name: 'Delete forever' }).click();
  await page.getByText('1 open task on the task list goes too.').waitFor();
  assert.deepEqual(page.errors, []);
});

test('notes typed after the first message still can\'t replace saved ones nobody was shown', { skip }, async () => {
  const page = await open('owner', 'todo');
  const { id } = await api(page, 'POST', '/to_dos', { name: 'Late notes', staff_notes: 'Old' });
  await page.reload();
  await page.locator('.row', { hasText: 'Late notes' }).click();
  await page.getByLabel('What needs doing').fill('Later notes');
  await api(page, 'PATCH', `/to_dos/${id}`, { version: 1, changes: { staff_notes: 'Saved by someone else' } });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const keep = page.getByRole('button', { name: 'Keep mine and save' });
  await keep.waitFor();
  await page.getByLabel('Staff notes').fill('Old, and mine');
  await keep.click();
  await page.getByRole('alert').getByText('Saved by someone else').waitFor();
  const notes = async () => (await api(page, 'GET', '/to_dos')).items.find((task) => task.id === id).staff_notes;
  assert.equal(await notes(), 'Saved by someone else');
  await keep.click();
  await page.getByText('Saved.', { exact: true }).waitFor();
  assert.equal(await notes(), 'Old, and mine');
});
