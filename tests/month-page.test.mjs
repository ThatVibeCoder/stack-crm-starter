// The monthly page, used the way a person would.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { PHONE, api, day, open, skip, startApp, stopApp } from './browser.mjs';
import { listed } from './client.mjs';

// Months that began a while ago can only be made in the database. These are for people nobody else in this file uses.
const month = (client, id, from, to, tasks) => `INSERT INTO months (id, account_id, client_id, number, starts_on, ends_on, kind, plan_name, touched) VALUES ('${id}', 'acct-demo', '${client}', 1, '${day(from)}', '${day(to)}', 'full', 'Growth', 1);
  ${tasks.map((done, i) => `INSERT INTO tasks (id, account_id, client_id, month_id, item, name, position, done_on, done_by, created_at, updated_at) VALUES ('${id}-${i + 1}', 'acct-demo', '${client}', '${id}', 'Blog', 'Blog ${i + 1}', ${i + 1}, '${done ? day(from) : ''}', '${done ? 'Sam Staff' : ''}', 'x', 'x');`).join('\n')}`;
const person = (id, name, start, who = 'team-olive') => `INSERT INTO clients (id, account_id, name, start_date, plan_id, looked_after_by, created_at, updated_at) VALUES ('${id}', 'acct-demo', '${name}', '${day(start)}', 'plan-old', '${who}', 'x', 'x');`;
const sql = [`INSERT INTO plans (id, account_id, name, active, created_at, updated_at) VALUES ('plan-old', 'acct-demo', 'Old plan', 0, 'x', 'x');
  INSERT INTO plan_items (id, account_id, plan_id, name, monthly, position) VALUES ('item-old', 'acct-demo', 'plan-old', 'Blog', 3, 1);
  UPDATE clients SET status = 'Past' WHERE id <> 'client-2';`,
person('late', 'Late Larry', -27), month('late', 'm-late', -27, 3, [1, 0, 0, 0]),
person('owing', 'Owing Olga', -40, 'team-sam'), month('owing', 'm-old', -40, -10, [1, 1, 0]), month('owing', 'm-now', -9, 21, [1, 0, 0]),
person('calm', 'Calm Cara', -13), month('calm', 'm-calm', -13, 17, [0, 0, 0, 0, 0, 0, 0, 0]),
person('today', 'Tina Today', 0)];
before(() => startApp({ sql }));
after(stopApp);

const row = (page, name) => page.locator('.their-month', { hasText: name });
const state = (page, name) => row(page, name).locator('.state').textContent();
const openRow = (page, name) => page.getByRole('button', { name, exact: true }).click();
const names = (page) => page.locator('.their-month .name button').allTextContents();
const says = (page, text) => page.locator('#toast', { hasText: text }).waitFor();
const box = (page, name) => page.getByRole('checkbox', { name });

test('who is behind shows first, in red, and the rest say where they are', { skip }, async () => {
  const page = await open('owner', 'month');
  await row(page, 'Tina Today').waitFor();
  assert.deepEqual(await names(page), ['Late Larry', 'Owing Olga', 'Calm Cara', 'Tina Today', 'Ben Moss']);
  assert.deepEqual(await Promise.all((await names(page)).map((name) => state(page, name))), ['Behind', 'Behind', '3 under pace', 'On pace', 'No plan yet']);
  assert.match(await row(page, 'Late Larry').textContent(), /3 Blog.*1 of 4 done.*4 days left.*Month 1, ends/);
  assert.match(await row(page, 'Owing Olga').textContent(), /1 overdue.*2 Blog/);
  assert.match(await row(page, 'Tina Today').textContent(), /0 of 3 done.*days left.*Month 1/, 'her month was opened by looking');
  await page.getByText('2 clients are behind').waitFor();
  assert.deepEqual(page.errors, []);
});

test('ticking keeps your place and the row where it was, survives a refresh, and shows a teammate who did it', { skip }, async () => {
  const page = await open('staff', 'month');
  await openRow(page, 'Owing Olga');
  await page.getByRole('heading', { name: 'Your clients' }).waitFor();
  assert.equal((await names(page))[0], 'Owing Olga', 'their own clients come first');
  const old = page.getByRole('group', { name: "Owing Olga's tasks" }).locator('ul').last();
  await old.getByRole('checkbox', { name: /Blog 3/ }).click();
  await page.getByRole('heading', { name: 'From an earlier month' }).waitFor({ state: 'detached' });
  await page.getByText('1 client is behind').waitFor();
  assert.equal(await state(page, 'Owing Olga'), 'On pace');
  await box(page, 'Blog 2').focus();
  await page.keyboard.press('Space');
  await page.getByText(/Blog 2 · Sam Staff/).waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.id), 'task-m-now-2', 'the keyboard stays on the box');
  assert.match(await row(page, 'Owing Olga').textContent(), /2 of 3 done/);

  const owner = await open('owner', 'month');
  await openRow(owner, 'Owing Olga');
  assert.equal(await box(owner, /Blog 2/).isChecked(), true);
  await box(owner, /Blog 2/).uncheck();
  await owner.locator('.their-month', { hasText: '1 of 3 done' }).waitFor();
  // This teammate's screen is behind now. Unticking there is what is already saved, so they are told, and see it.
  await box(page, /Blog 2/).click();
  await says(page, /Blog 2 didn't save. Someone else changed this task/);
  await row(page, 'Owing Olga').getByText('1 of 3 done').waitFor();
  assert.equal(await box(page, /Blog 2/).isChecked(), false);
  assert.deepEqual([...page.errors, ...owner.errors], []);
});

test('if a tick can\'t be saved the box goes back and says so', { skip }, async () => {
  const page = await open('owner', 'month');
  await openRow(page, 'Calm Cara');
  await page.route('**/api/tasks/*', (route) => route.abort());
  await box(page, 'Blog 1').click();
  await says(page, /Blog 1 didn't save. Couldn't reach the app/);
  assert.equal(await box(page, 'Blog 1').isChecked(), false);
  await page.unroute('**/api/tasks/*');

  // Saved, but the list can't load: it has to say it is saved.
  await page.route('**/api/months', (route) => route.abort());
  await box(page, 'Blog 1').click();
  await says(page, /It is saved, but this screen couldn't update/);
  assert.equal(await box(page, 'Blog 1').isChecked(), true);
  await page.unroute('**/api/months');
  await box(page, 'Blog 1').click(); // the newest version is remembered, so nobody else gets the blame
  await row(page, 'Calm Cara').getByText('0 of 8 done').waitFor();
  assert.equal(await box(page, 'Blog 1').isChecked(), false);
});

test('a refresh from before a tick, still waiting for the plans, does not take the tick off again', { skip }, async () => {
  const page = await open('owner', 'month');
  await openRow(page, 'Calm Cara');
  let letGo;
  const held = new Promise((go) => { letGo = go; });
  const list = listed(page, '/api/months', 1);
  await page.route('**/api/plans', async (route) => { const response = await route.fetch(); await held; await route.fulfill({ response }); }, { times: 1 });
  await page.evaluate(() => { dispatchEvent(new Event('focus')); }); // coming back to the window refreshes the page
  await list;

  await page.route('**/api/months', (route) => route.abort()); // so no newer list can put it right
  await box(page, 'Blog 2').click();
  await says(page, /It is saved, but this screen couldn't update/);
  const plans = page.waitForResponse('**/api/plans');
  letGo();
  await (await plans).finished();
  await page.waitForTimeout(300); // time to draw the old list, if it is going to
  assert.equal(await box(page, 'Blog 2').isChecked(), true, 'it is saved, so it stays ticked');
  await page.unroute('**/api/months');
  await box(page, 'Blog 2').click();
  await row(page, 'Calm Cara').getByText('0 of 8 done').waitFor();
  assert.equal(await box(page, 'Blog 2').isChecked(), false, 'the next click takes it off');
  assert.deepEqual(page.errors, []);
});

test('two quick clicks on one box never disagree with what is saved', { skip }, async () => {
  const page = await open('owner', 'month');
  await openRow(page, 'Calm Cara');
  await page.route('**/api/tasks/*', async (route) => { await new Promise((go) => setTimeout(go, 400)); await route.continue(); });
  await box(page, 'Blog 5').dblclick();
  await row(page, 'Calm Cara').getByText('1 of 8 done').waitFor();
  assert.equal(await box(page, /Blog 5/).isChecked(), true);
  const task = (await api(page, 'GET', '/months')).clients.find((one) => one.id === 'calm').month.tasks[4];
  assert.ok(task.done_on);
  await api(page, 'PATCH', `/tasks/${task.id}`, { version: task.version, changes: { done: false } });
});

test('remove a task and put it back, and paste a list of new ones', { skip }, async () => {
  const page = await open('staff', 'month');
  await openRow(page, 'Calm Cara');
  await page.getByRole('button', { name: 'Remove Blog 8' }).click();
  await row(page, 'Calm Cara').getByText('0 of 7 done').waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Undo');
  await page.keyboard.press('Enter');
  await row(page, 'Calm Cara').getByText('0 of 8 done').waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.id), 'task-m-calm-8');

  await page.getByRole('button', { name: 'Add tasks' }).click();
  assert.equal(await page.locator('dialog').getByRole('button', { name: 'Add tasks' }).isDisabled(), true);
  await page.getByRole('textbox', { name: /One task on each line/ }).fill('1. Fix the form\n- New photos\n\n  \u2022 5 star review <b>page</b>\n3 more headlines');
  assert.deepEqual(await page.locator('.will-add li').allTextContents(), ['Fix the form', 'New photos', '5 star review <b>page</b>', '3 more headlines']);
  await page.getByRole('button', { name: 'Add 4 tasks' }).click();
  await says(page, 'Added 4 tasks for Calm Cara.');
  await box(page, '5 star review <b>page</b>').waitFor();
  assert.match(await row(page, 'Calm Cara').textContent(), /4 Added.*0 of 12 done/);
  assert.deepEqual(page.errors, []);
});

// The save arrives, but its answer never gets back.
const loseAnswer = async (route) => { await route.fetch(); await route.abort(); };

test('Undo still works when the answer is lost, or a teammate put the task back first', { skip }, async () => {
  const page = await open('owner', 'month');
  await openRow(page, 'Calm Cara');
  const undo = page.getByRole('button', { name: 'Put back Blog 7' });
  const remove = async () => { await page.getByRole('button', { name: 'Remove Blog 7' }).click(); await undo.waitFor(); };
  await remove();
  await page.route('**/api/tasks/*', loseAnswer);
  await undo.click();
  await says(page, /Couldn't reach the app/);
  await box(page, 'Blog 7').waitFor();
  assert.equal(await page.getByText('Blog 7 was removed').count(), 0, 'it was put back, so there is nothing to undo');
  await page.unroute('**/api/tasks/*');

  await remove();
  await page.route('**/api/months', (route) => route.abort()); // this screen hears nothing about the teammate's change
  const staff = await open('staff', 'leads');
  const task = { id: 'm-calm-7' };
  const { current } = await api(staff, 'PATCH', `/tasks/${task.id}`, { version: 1, changes: { removed: false } });
  await api(staff, 'PATCH', `/tasks/${task.id}`, { version: current.version, changes: { removed: false } });
  await page.unroute('**/api/months');
  await undo.click();
  await box(page, 'Blog 7').waitFor();
  assert.equal(await box(page, 'Blog 7').count(), 1);
  assert.equal(await page.locator('#toast', { hasText: 'Someone else' }).count(), 0, 'it is back, which is what they asked for');
  assert.deepEqual(page.errors, []);
});

test('a pasted list is never added twice, and only real lines count', { skip }, async () => {
  const page = await open('owner', 'month');
  await openRow(page, 'Late Larry');
  await page.getByRole('button', { name: 'Add tasks' }).click();
  const text = page.getByRole('textbox', { name: /One task on each line/ });
  const add = page.locator('dialog').getByRole('button', { name: /^Add/ });
  await text.fill(`ok\n${'x'.repeat(201)}`);
  await page.getByText(/Line 2 is too long: "x+\.\.\."/).waitFor();
  assert.equal(await add.isDisabled(), true);
  await text.fill(Array.from({ length: 497 }, (_, i) => `Task ${i}`).join('\n'));
  await page.getByText('That is 497 tasks, and there is room for 496.').waitFor();
  assert.equal(await add.isDisabled(), true);

  await text.fill('- [ ] One\n---\n-\n\u200b\n1.\n[x] Two\n2) Two\n\u200b* 3 more');
  assert.deepEqual(await page.locator('.will-add li').allTextContents(), ['One', 'Two', 'Two', '3 more']);
  await page.route('**/api/months/*/tasks', loseAnswer);
  await add.click();
  await says(page, /Couldn't reach the app/);
  await page.unroute('**/api/months/*/tasks');
  await text.fill('One\nTwo\nTwo\n3 more\nFour'); // and one more line, before trying again
  await add.click();
  await says(page, 'Added 5 tasks for Late Larry.');
  await box(page, 'Four').waitFor();
  const { month } = (await api(page, 'GET', '/months')).clients.find((one) => one.id === 'late');
  assert.deepEqual(month.tasks.slice(4).map((task) => task.name), ['One', 'Two', 'Two', '3 more', 'Four']);
  for (const task of month.tasks.slice(4)) await api(page, 'PATCH', `/tasks/${task.id}`, { version: 1, changes: { removed: true } });
  assert.deepEqual(page.errors, []);
});

test('after a lost answer the page shows what was added, and pasting it again in a new box adds nothing', { skip }, async () => {
  const page = await open('owner', 'month');
  await openRow(page, 'Late Larry');
  const paste = async (text) => {
    await page.getByRole('button', { name: 'Add tasks' }).first().click();
    await page.getByRole('textbox', { name: /One task on each line/ }).fill(text);
    await page.locator('dialog').getByRole('button', { name: /^Add/ }).click();
  };
  const added = async () => (await api(page, 'GET', '/months')).clients.find((one) => one.id === 'late').month.tasks.slice(4);
  await page.route('**/api/months/*/tasks', loseAnswer);
  await paste('Red\nBlue');
  await says(page, /Couldn't reach the app/);
  await page.unroute('**/api/months/*/tasks');
  await box(page, 'Blue').waitFor({ state: 'attached' }); // on the page behind the box
  page.once('dialog', (ask) => ask.accept());
  await page.locator('dialog').getByRole('button', { name: 'Close' }).click();
  await page.locator('dialog').waitFor({ state: 'hidden' });

  // Another screen in between, and one of them taken off: only that one is added again.
  await page.goto(`${page.url().split('#')[0]}#leads`);
  await page.getByRole('heading', { name: 'Leads', level: 1 }).waitFor();
  await page.goto(`${page.url().split('#')[0]}#month`);
  const [red] = await added();
  await api(page, 'PATCH', `/tasks/${red.id}`, { version: 1, changes: { removed: true } });
  await openRow(page, 'Late Larry');
  await paste('Red\nBlue');
  await says(page, 'Added 2 tasks for Late Larry.');
  assert.deepEqual((await added()).map((task) => task.name).sort(), ['Blue', 'Red']);

  await paste('Blue'); // that list is finished, so the same words again are a new task
  await says(page, 'Added 1 task for Late Larry.');
  const now = await added();
  assert.deepEqual(now.map((task) => task.name).sort(), ['Blue', 'Blue', 'Red']);
  for (const task of now) await api(page, 'PATCH', `/tasks/${task.id}`, { version: 1, changes: { removed: true } });
  assert.deepEqual(page.errors, []);
});

test('a refresh in the middle of a slow tick doesn\'t flip the box back', { skip }, async () => {
  const page = await open('owner', 'month');
  await openRow(page, 'Calm Cara');
  let letGo;
  const held = new Promise((resolve) => { letGo = resolve; });
  await page.route('**/api/tasks/*', async (route) => { await held; await route.continue(); });
  await box(page, 'Blog 6').click();
  await openRow(page, 'Late Larry'); // draws the page again, from the list that came before the tick
  await page.getByRole('group', { name: "Late Larry's tasks" }).waitFor();
  assert.equal(await box(page, 'Blog 6').isChecked(), true);
  letGo();
  await box(page, /Blog 6 · Olive Owner/).waitFor();
  await box(page, /Blog 6/).click();
  await page.getByText(/Blog 6 · Olive Owner/).waitFor({ state: 'detached' });
});

test('the owner makes a plan, puts a client on it, and changes it. A member can\'t make plans', { skip }, async () => {
  const page = await open('owner', 'month');
  await page.getByRole('button', { name: 'Plans', exact: true }).click();
  await page.locator('dialog', { hasText: 'Not offered any more' }).getByRole('button', { name: 'New plan' }).click();
  await page.getByRole('textbox', { name: 'Name' }).fill('Starter');
  await page.getByRole('textbox', { name: 'Kind of work' }).fill('Site check');
  await page.getByRole('button', { name: 'Add a kind of work' }).click();
  await page.getByRole('spinbutton', { name: 'How many a month' }).last().fill('2');
  await page.getByRole('button', { name: 'Add plan' }).click();
  const unnamed = page.getByRole('textbox', { name: 'Kind of work' }).last();
  assert.equal(await unnamed.evaluate((box) => box.validationMessage), 'Type the kind of work, like Blog, or press Remove.', 'a line with no name is never dropped quietly');
  await unnamed.fill('Blog');
  await page.getByRole('spinbutton', { name: 'How many a month' }).last().fill('2');
  await page.getByRole('button', { name: 'Add plan' }).click();
  await says(page, 'Starter is ready.');

  await openRow(page, 'Ben Moss');
  await page.getByText('Put them on a plan').waitFor();
  await page.getByRole('button', { name: 'Plan and dates' }).click();
  await page.locator('#field-plan_id option', { hasText: 'Starter' }).waitFor({ state: 'attached' });
  assert.deepEqual(await page.locator('#field-plan_id option').allTextContents(), ['No plan', 'Starter'], 'only plans on offer');
  await page.locator('#field-plan_id').selectOption('Starter');
  await page.locator('#field-looked_after_by').selectOption('Sam Staff');
  await page.getByRole('button', { name: 'Save' }).click();
  await box(page, 'Site check').waitFor();
  assert.deepEqual([await state(page, 'Ben Moss'), await row(page, 'Ben Moss').locator('.who-looks').innerText()], ['Part month', 'Sam Staff']);
  await box(page, 'Site check').check();
  await row(page, 'Ben Moss').getByText('1 of 3 done').waitFor();

  await page.getByRole('button', { name: 'Plans', exact: true }).click();
  await page.locator('dialog .row', { hasText: 'Starter' }).getByRole('button', { name: 'Change' }).click();
  await page.getByRole('textbox', { name: 'Name' }).fill('Starter Plus');
  await page.getByRole('button', { name: 'Save' }).click();
  await row(page, 'Ben Moss').getByText('Starter, then Starter Plus from next month').waitFor();

  const staff = await open('staff', 'month');
  await row(staff, 'Ben Moss').waitFor();
  assert.equal(await staff.getByRole('button', { name: 'Plans', exact: true }).count(), 0);
  assert.deepEqual([...page.errors, ...staff.errors], []);
});

test('editing a client never loses their plan, even when the list of plans can\'t load', { skip }, async () => {
  const page = await open('owner', 'client/late');
  await page.route('**/api/plans', (route) => route.abort());
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.locator('#field-plan_id option', { hasText: "Couldn't load the list" }).waitFor({ state: 'attached' });
  await page.getByLabel('Phone').fill('555-0199');
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByRole('link', { name: '555-0199' }).waitFor();
  const saved = (await api(page, 'GET', '/clients')).find((one) => one.id === 'late');
  assert.deepEqual([saved.plan_id, saved.looked_after_by], ['plan-old', 'team-olive']);
});

test('pausing someone on a plan asks first, and says the month stops counting', { skip }, async () => {
  const page = await open('owner', 'month');
  await openRow(page, 'Tina Today');
  await box(page, 'Blog 1').check();
  await row(page, 'Tina Today').getByText('1 of 3 done').waitFor();
  const pause = async () => { await page.getByRole('button', { name: 'Plan and dates' }).click(); await page.getByLabel('Status').selectOption('Paused'); await page.getByRole('button', { name: 'Save' }).click(); await page.getByText('This month will stop counting').waitFor(); };
  await pause();
  await page.getByRole('button', { name: 'Keep them active' }).click();
  await page.keyboard.press('Escape');
  await page.locator('dialog').waitFor({ state: 'hidden' });
  assert.equal(await state(page, 'Tina Today'), 'On pace', 'nothing was saved');
  await pause();
  await page.getByRole('button', { name: 'Pause them' }).click();
  await row(page, 'Tina Today').locator('.state', { hasText: 'Paused' }).waitFor();
  assert.deepEqual(page.errors, []);
});

test('an end date that has passed asks first, and so does Trash with work left this month', { skip }, async () => {
  const page = await open('owner', 'month');
  const kind = async () => (await api(page, 'GET', '/months')).clients.find((one) => one.id === 'calm')?.month.kind;
  await openRow(page, 'Calm Cara');
  await page.getByRole('button', { name: 'Plan and dates' }).click();
  await page.getByLabel('End date').fill(day(-3));
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByText('The month it falls in will stop counting').waitFor();
  await page.getByRole('button', { name: 'Change the date' }).click();
  assert.equal(await page.getByLabel('End date').inputValue(), '');
  await page.getByLabel('End date').fill(day(40));
  await page.getByRole('button', { name: 'Save' }).click(); // still to come, so there is nothing to ask
  await page.locator('dialog').waitFor({ state: 'hidden' });
  assert.equal(await kind(), 'full');

  await page.goto(`${page.url().split('#')[0]}#client/calm`);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const trash = page.getByRole('button', { name: 'Move to Trash', exact: true });
  await trash.click();
  await page.getByText(/tasks left this month\. This month will stop counting/).waitFor();
  await page.getByRole('button', { name: 'Keep them' }).click();
  assert.equal(await kind(), 'full', 'nothing happened yet');
  await trash.click();
  await page.getByRole('button', { name: 'Move them to Trash' }).click();
  await says(page, 'Calm Cara is in Trash.');
  assert.equal(await kind(), undefined);
  assert.deepEqual(page.errors, []);
});

test('on a phone everything fits, opens and ticks', { skip }, async () => {
  const page = await open('staff', 'leads', PHONE);
  await page.locator('#bar').getByRole('link', { name: 'This month' }).tap();
  await row(page, 'Late Larry').tap();
  await box(page, 'Blog 2').tap();
  await row(page, 'Late Larry').getByText('2 of 4 done').waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  const size = await page.getByRole('button', { name: 'Remove Blog 3' }).boundingBox();
  assert.ok(size.height >= 44, 'big enough for a thumb');
  const tall = async (button) => assert.ok((await button.boundingBox()).height >= 44, `${await button.textContent()} is big enough for a thumb`);
  await tall(page.getByRole('button', { name: 'Add tasks' }));
  await page.getByRole('button', { name: 'Plan and dates' }).tap();
  for (const name of ['Save', 'Close']) await tall(page.locator('dialog').getByRole('button', { name }));
  assert.equal(await row(page, 'Late Larry').getByText('Looked after by Olive Owner').isVisible(), true);
  const owner = await open('owner', 'month', PHONE);
  await tall(owner.getByRole('button', { name: 'Plans', exact: true }));
  assert.deepEqual(page.errors, []);
});

test('marking someone as past asks first, but only with work left this month', { skip }, async () => {
  const page = await open('owner', 'client/late');
  const past = async () => { await page.getByRole('button', { name: 'Edit', exact: true }).click(); await page.getByLabel('Status').selectOption('Past'); await page.getByRole('button', { name: 'Save' }).click(); };
  await past();
  await page.getByText(/They have \d of \d tasks left this month\. This month will stop counting/).waitFor();
  await page.getByRole('button', { name: 'Keep them active' }).click();
  assert.equal(await page.getByLabel('Status').inputValue(), 'Active');
  await page.keyboard.press('Escape');
  await page.locator('dialog').waitFor({ state: 'hidden' });
  const { month } = (await api(page, 'GET', '/months')).clients.find((one) => one.id === 'late');
  for (const task of month.tasks.filter((one) => !one.done_on)) await api(page, 'PATCH', `/tasks/${task.id}`, { version: task.version, changes: { done: true } });
  await past();
  await page.locator('dialog').waitFor({ state: 'hidden' }); // everything is done, so there is nothing to ask
  assert.equal((await api(page, 'GET', '/clients')).find((one) => one.id === 'late').status, 'Past');
  assert.deepEqual(page.errors, []);
});

test('someone turned off under Team no longer looks after anyone: the page says to pick someone new', { skip }, async () => {
  const owner = await open('owner', 'month');
  const turn = async (active) => api(owner, 'PATCH', '/team/team-sam', { version: (await api(owner, 'GET', '/team')).find((one) => one.id === 'team-sam').version, changes: { active } });
  await turn(false);
  try {
    for (const page of [await open('owner', 'month'), await open('owner', 'month', PHONE)]) {
      const line = row(page, 'Owing Olga').locator('.who-looks');
      await line.waitFor();
      assert.match((await line.innerText()).replace(/\s+/g, ' '), /^Pick someone new Sam Staff is off the team$/);
      const olives = await page.locator('.who-looks', { hasText: 'Olive Owner' }).allTextContents();
      assert.ok(olives.length > 0 && olives.every((words) => !words.includes('Pick someone')), 'still on the team');
    }
  } finally { await turn(true); }
});

test('with the menu open on a small computer, nothing in a row runs into anything else', { skip }, async () => {
  const page = await open('owner', 'month');
  await page.locator('.when-in .day').first().waitFor();
  for (const width of [761, 800, 900, 1024]) {
    await page.setViewportSize({ width, height: 800 });
    const over = await page.evaluate(() => [...document.querySelectorAll('.their-month')].flatMap((one) => {
      const words = (part) => { const range = document.createRange(); range.selectNodeContents(one.querySelector(part)); return range.getBoundingClientRect(); };
      const parts = ['.name', '.to-go', '.work', '.when-in', '.who-looks', '.state'].map(words).filter((box) => box.width);
      return parts.some((a, i) => parts.slice(i + 1).some((b) => a.right > b.left + 1 && b.right > a.left + 1 && a.bottom > b.top + 1 && b.bottom > a.top + 1)) ? [one.textContent] : [];
    }));
    assert.deepEqual(over, [], `${width} wide`);
  }
});
