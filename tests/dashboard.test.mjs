import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { PHONE, api, base, day, newWindow, open, skip, startApp, stopApp } from './browser.mjs';
import { OTHER_BUSINESS } from './helpers.mjs';

const sql = [OTHER_BUSINESS, `
  UPDATE leads SET next_step_date = '';
  UPDATE leads SET next_step_date = '${day(-1)}' WHERE id IN ('lead-1', 'lead-6', 'lead-7');
  UPDATE leads SET next_step_date = '${day(1)}' WHERE id = 'lead-3';
  UPDATE leads SET next_step_date = '${day(0)}' WHERE id = 'lead-2';
  UPDATE leads SET next_step_date = '${day(7)}' WHERE id = 'lead-4';
  UPDATE leads SET next_step_date = '${day(8)}' WHERE id = 'lead-5';
  UPDATE clients SET looked_after_by = 'team-sam' WHERE id = 'client-2';
  INSERT INTO plans (id, account_id, name, created_at, updated_at) VALUES ('care', 'acct-demo', 'Care', 'x', 'x');
  INSERT INTO plan_items (id, account_id, plan_id, name, monthly, position) VALUES ('blogs', 'acct-demo', 'care', 'Blog', 3, 1);
  UPDATE clients SET plan_id = 'care', start_date = '${day(-25)}' WHERE id = 'client-1';
  INSERT INTO months (id, account_id, client_id, number, starts_on, ends_on, kind, plan_name, touched)
    SELECT id, account_id, id, 1, '${day(-40)}', '${day(-10)}', 'full', 'Care', 1 FROM clients WHERE id = 'client-2';
  INSERT INTO tasks (id, account_id, client_id, month_id, item, name, position, created_at, updated_at)
    SELECT id, account_id, client_id, id, 'Blog', 'Blog', 1, 'x', 'x' FROM months;
  INSERT INTO to_dos (id, account_id, name, due_date, status, person_id, created_at, updated_at) VALUES
    ('one', 'acct-demo', 'Check the draft', '${day(0)}', 'To do', 'team-sam', 'x', 'x'),
    ('two', 'acct-demo', 'Return the call', '${day(-5)}', 'New', '', 'x', 'x'),
    ('three', 'acct-demo', 'Send the brief', '${day(-2)}', 'New', '', 'x', 'x'),
    ('four', 'acct-demo', 'Write the outline', '${day(-1)}', 'New', '', 'x', 'x'),
    ('later', 'acct-demo', 'Book a call', '${day(1)}', 'New', '', 'x', 'x'),
    ('done', 'acct-demo', 'Done already', '${day(-4)}', 'Done', '', 'x', 'x'),
    ('other', 'acct-2', 'Other task', '${day(-7)}', 'New', '', 'x', 'x');
`];
before(() => startApp({ sql }));
after(stopApp);

const tomorrow = () => new Date(day(1) + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const totals = (page) => page.locator('.dashboard .totals b').allTextContents();
const list = (page, name) => page.getByRole('region', { name });
const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const dashboard = (page) => page.locator('nav a[href="#dashboard"]').click();

test('signed out, the screen and each source of its data are closed', { skip }, async () => {
  for (const path of ['/', '/dashboard.js', '/api/leads', '/api/clients', '/api/to_dos', '/api/months', '/api/history']) {
    assert.equal((await fetch(base + path)).status, 401, path);
  }
});

test('sign-in opens Dashboard first, sharing one set of lists with the menu', { skip }, async () => {
  const page = await newWindow({ viewport: { width: 1440, height: 900 } });
  const asks = [];
  page.on('request', (request) => asks.push(new URL(request.url()).pathname));
  await page.goto(base + '/made-up-login?as=owner');
  await page.getByRole('heading', { name: 'Dashboard' }).waitFor();
  assert.equal(new URL(page.url()).hash, '#dashboard');
  assert.equal(await page.locator('nav a').first().getAttribute('aria-current'), 'page');
  for (const path of ['leads', 'clients', 'to_dos', 'months', 'history']) assert.equal(asks.filter((one) => one === '/api/' + path).length, 1, path);
  assert.deepEqual(await totals(page), ['3', '1', '2', '4']);
  assert.equal(await fits(page), true);
  assert.equal(await list(page, 'Tasks to check').locator('.row').count(), 3);
  assert.match(await list(page, 'Tasks to check').locator('.row').first().textContent(), /Return the call/);
  assert.match(await list(page, 'Recent changes').textContent(), /No recent changes/);
  assert.doesNotMatch(await page.locator('main').textContent(), /\$|Other task/);
  const steps = list(page, 'Lead steps due soon');
  assert.equal(await page.locator('nav a[href="#leads/due"] b').textContent(), '4');
  assert.equal(await page.locator('.dashboard .totals span').last().textContent(), 'Lead steps due soon');
  assert.deepEqual(await steps.locator('.row').evaluateAll((rows) => rows.map((row) => row.dataset.id)), ['lead-1', 'lead-2', 'lead-3']);
  assert.equal(await steps.locator('.state.late').count(), 1);
  assert.match(await steps.locator('.state').first().textContent(), /Late/);
  assert.equal(await steps.locator('.state').nth(1).textContent(), 'Due today');
  assert.equal(await steps.locator('.state').last().textContent(), tomorrow());
  const step = steps.getByRole('button').first();
  await step.focus();
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('#field-name').inputValue(), 'Finn Abbott');
  await page.keyboard.press('Escape');
  assert.equal(await step.evaluate((node) => node === document.activeElement), true, 'Escape returns to the lead');
  await steps.getByRole('link').click();
  await page.locator('.board').waitFor();
  assert.equal(new URL(page.url()).hash, '#leads/due');
  await page.goBack();
  await page.locator('.dashboard .totals').waitFor();
  await page.context().close();
});

test('staff see their tasks and clients first on a phone, and cannot reach other accounts or owner data', { skip }, async () => {
  const page = await open('staff', '', PHONE);
  assert.deepEqual(await totals(page), ['3', '1', '2', '4']);
  assert.equal(await fits(page), true);
  assert.equal(await page.locator('nav a[href="#team"]').count(), 0);
  for (const path of ['leads', 'clients', 'months', 'to_dos', 'history']) {
    assert.doesNotMatch(JSON.stringify(await api(page, 'GET', '/' + path)), /Other task|other-client|other-lead/);
  }
  assert.equal((await page.request.get(base + '/api/team')).status(), 403);
  for (const path of ['clients/other-client', 'leads/other-lead', 'to_dos/other']) {
    assert.equal((await page.request.patch(base + '/api/' + path, { headers: { 'x-client-board': '1' }, data: { version: 1, changes: { name: 'Changed' } } })).status(), 404);
  }
  await list(page, 'Tasks to check').locator('.row').first().tap();
  assert.equal(await page.getByLabel('What needs doing').inputValue(), 'Check the draft');
  await page.keyboard.press('Escape');
  const client = list(page, 'Clients behind').locator('.row').first();
  assert.equal(await client.getAttribute('href'), '#client/client-2');
  await client.tap();
  await page.locator('.client h1').waitFor();
  await page.getByRole('button', { name: 'Open the menu' }).tap();
  await dashboard(page);
  await page.locator('.dashboard .totals').waitFor();
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

test('changes arrive on their own, keep keyboard focus and open the same task for editing', { skip }, async () => {
  const page = await open('owner', 'dashboard', { live: true });
  const first = list(page, 'Tasks to check').locator('.row').first();
  await first.focus();
  const task = await api(page, 'POST', '/to_dos', { name: 'Check the photos', due_date: day(0) });
  const change = list(page, 'Recent changes').getByRole('button', { name: /Check the photos/ });
  await change.waitFor({ timeout: 12000 });
  assert.equal(await first.evaluate((node) => node === document.activeElement), true);
  assert.deepEqual(await totals(page), ['3', '2', '2', '4']);
  await change.click();
  await page.getByLabel('Status').selectOption('Done');
  await page.locator('dialog button[type=submit]').click();
  await page.locator('.dashboard .totals div').nth(1).getByText('1', { exact: true }).waitFor();
  assert.equal((await api(page, 'GET', '/to_dos')).items.find((item) => item.id === task.id).status, 'Done');
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

test('a new day changes what is due even when the server mark stays the same', { skip }, async () => {
  const page = await open('staff', 'dashboard'); // the test browser holds /latest steady
  assert.deepEqual(await totals(page), ['3', '1', '2', '4']);
  await page.clock.setFixedTime(new Date(day(1) + 'T12:00:00'));
  await page.locator('.dashboard .totals div').first().getByText('4', { exact: true }).waitFor({ timeout: 12000 });
  assert.deepEqual(await totals(page), ['4', '1', '2', '5']);
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

test('an empty copy offers first actions, and a quiet day still links to each full screen', { skip }, async () => {
  const page = await open('owner', 'leads', PHONE);
  for (const [path, json] of Object.entries({ leads: [], clients: [], months: { clients: [] }, to_dos: { items: [] }, history: { items: [] } })) {
    await page.route('**/api/' + path, (route) => route.fulfill({ json }));
  }
  await page.goto(base + '/#dashboard');
  await page.getByRole('button', { name: 'Add lead' }).tap();
  await page.locator('#field-name').waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await fits(page), true);
  await page.route('**/api/clients', (route) => route.fulfill({ json: [{ id: 'quiet', name: 'Quiet', status: 'Active', renewal_date: '' }] }));
  await page.reload();
  await page.locator('.dashboard .totals').waitFor();
  assert.deepEqual(await totals(page), ['0', '0', '0', '0']);
  assert.equal(await page.locator('.dashboard .empty').count(), 5);
  assert.deepEqual(await page.locator('.dashboard header a').evaluateAll((links) => links.map((link) => link.hash)), ['#todo', '#month', '#leads/due', '#leads', '#clients/renewing', '#history']);
  assert.deepEqual(page.errors, []);
});

test('a quiet day shows the next three dated tasks and one line for clients', { skip }, async () => {
  const page = await open('owner', 'leads', PHONE);
  const items = [20, 3, 1, 9, null, 2].map((days) => ({
    id: String(days), name: 'Task ' + days, status: days === 2 ? 'Done' : 'New', due_date: days ? day(days) : '',
  }));
  await page.route('**/api/to_dos', (route) => route.fulfill({ json: { items } }));
  await page.route('**/api/months', (route) => route.fulfill({ json: { clients: [], to_open: 1 } }));
  await page.goto(base + '/#dashboard');
  const tasks = list(page, 'Tasks to check');
  await tasks.waitFor();
  assert.deepEqual(await totals(page), ['0', '0', '0', '4']);
  assert.deepEqual(await tasks.locator('strong').allTextContents(), ['Task 1', 'Task 3', 'Task 9']);
  assert.equal(await tasks.locator('.state').first().textContent(), tomorrow());
  assert.equal(await tasks.locator('.late').count(), 0);
  assert.deepEqual(await list(page, 'Clients behind').locator('p').allTextContents(), ['No clients behind.']);
  assert.equal(await fits(page), true);
  await page.context().close();
});

test('an undated handoff gets attention without changing due counts, and Trash drops out of recent changes', { skip }, async () => {
  const page = await open('staff', 'todo');
  const { id } = await api(page, 'POST', '/to_dos', { name: 'Pick a draft' });
  const step = (body) => api(page, 'POST', `/to_dos/${id}/agent`, { agent: 'Helper', ...body });
  await step({ step: 'take' });
  await step({ step: 'hand over', note: 'Which one?', person_id: 'team-sam' });
  const lead = await api(page, 'POST', '/leads', { name: 'Discarded lead', next_step_date: day(-1) });
  await api(page, 'POST', `/leads/${lead.id}/trash`, { version: lead.version });
  await dashboard(page);
  await page.locator('.dashboard .totals').waitFor();
  assert.deepEqual(await totals(page), ['3', '1', '2', '4']);
  assert.match(await list(page, 'Tasks to check').locator('.row').first().textContent(), /Pick a draft.*Which one/);
  const changes = list(page, 'Recent changes');
  assert.equal(await changes.locator('.row').count(), 3);
  assert.doesNotMatch(await changes.textContent(), /Discarded lead/);
  assert.deepEqual(page.errors, []);
});

test('Dashboard uses open stage kinds, the renewal shortcut and work from current months only', { skip }, async () => {
  const page = await open('staff', 'history');
  const clients = [['Soon', 60, 'Paused'], ['Late', -1, 'Active'], ['Later', 61, 'Active'], ['Past', 0, 'Past']]
    .map(([name, days, status]) => ({ id: name, name, status, renewal_date: day(days) }));
  await page.route('**/api/clients', (route) => route.fulfill({ json: clients }));
  await page.route('**/api/months', (route) => route.fulfill({ json: { clients: [
    { month: { kind: 'full', done: 2, owed: 5 } }, { month: { kind: 'part', done: 1, owed: 1 } },
    { month: null }, { month: { kind: 'paused', done: 0, owed: 5 } },
  ] } }));
  await dashboard(page);
  await page.locator('.dashboard .totals').waitFor();
  const renewals = list(page, 'Renewing soon');
  assert.deepEqual(await renewals.locator('.row').evaluateAll((rows) => rows.map((row) => row.hash)), ['#client/Late', '#client/Soon']);
  assert.equal(await page.locator('nav a[href="#clients/renewing"] b').innerText(), '2');
  const other = await open('owner', 'history');
  await other.route('**/api/clients', (route) => route.fulfill({ json: [...clients, { ...clients[1], name: 'Able', id: 'Able' }] }));
  await other.goto(base + '/#clients/renewing');
  await other.locator('.list .row').first().waitFor();
  assert.deepEqual(await other.locator('.list .who strong').allTextContents(), ['Able', 'Late', 'Soon']);
  assert.equal(await page.locator('.plan-progress strong').innerText(), '3 of 6');
  assert.deepEqual(await page.locator('.stage-count b').allTextContents(), ['2', '2', '1']);
  const me = await api(page, 'GET', '/me');
  me.account.name = 'Orchid Studio';
  me.stages[0].name = 'Call back';
  await page.route('**/api/me', (route) => route.fulfill({ json: me }));
  await page.evaluate(() => dispatchEvent(new Event('focus')));
  await page.locator('#account').getByText('Orchid Studio').waitFor();
  await page.locator('.stage-count').getByText('Call back').waitFor();
  assert.equal(await page.title(), 'Dashboard - Orchid Studio');
  await page.getByRole('button', { name: 'Add task' }).press('Enter');
  await page.getByLabel('What needs doing').waitFor();
  await page.keyboard.press('Escape');
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

test('Dashboard counts an unopened month like This month without starting it for staff', { skip }, async () => {
  const page = await open('staff', 'dashboard', PHONE);
  const months = () => api(page, 'GET', '/months');
  const before = await months();
  assert.equal(before.to_open, 1);
  assert.equal(before.clients.find((client) => client.id === 'client-1').month, null);
  await page.reload();
  const behind = list(page, 'Clients behind');
  await behind.locator('[href="#client/client-1"]').waitFor();
  assert.match(await behind.textContent(), /0 of 3 done/);
  assert.match(await behind.textContent(), /1 left · 0 this month · 1 overdue/);
  assert.equal(await page.locator('.plan-progress strong').innerText(), '0 of 3');
  assert.equal((await totals(page))[2], '2');
  assert.equal(await page.locator('nav a[href="#month"] b').textContent(), '2');
  assert.deepEqual(await months(), before);
  await behind.locator('header a').tap();
  await page.getByText('2 clients are behind').waitFor();
  assert.equal((await months()).to_open, 0);
  assert.equal(await page.locator('.their-month', { hasText: 'Ada Lark' }).locator('.state').innerText(), 'Behind');
  assert.deepEqual(page.errors, []);
});
