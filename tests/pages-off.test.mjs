import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { PHONE, api, base, open, skip, startApp, stopApp } from './browser.mjs';

before(startApp);
after(stopApp);

// Give just this window a different copy of the owner's file.
async function hide(page, ...pages) {
  await page.route('**/pages-off.js', route => route.fulfill({
    contentType: 'text/javascript', body: 'export default ' + JSON.stringify(pages),
  }));
  await page.reload();
  await page.locator('h1').waitFor();
}
const links = (page, selector) => page.locator(selector).evaluateAll(nodes => nodes.map(node => node.hash));
const visit = async (page, path, screen) => {
  await page.goto(base + '/#' + path);
  await page.locator('.screen.' + screen + ' h1').waitFor();
};

test('the strip, open menu, shortcuts and Dashboard leave out hidden pages, including their own addresses', { skip }, async () => {
  const page = await open('owner', 'agents');
  await hide(page, 'agents', 'content', 'clients', 'history', 'todo');
  await page.waitForURL('**/#dashboard');
  const missing = 'a:is([href^="#agents"], [href^="#content"], [href^="#client"], [href^="#todo"], [href^="#history"]), .cc-disclosure';
  assert.equal(await page.locator(missing).count(), 0);
  await page.keyboard.press('[');
  await page.locator('body.no-menu').waitFor();
  assert.equal(await page.locator(missing).count(), 0);
  assert.deepEqual(await page.locator('#add-menu button').allTextContents(), ['New lead']);
  assert.deepEqual(await page.locator('.heading button').allTextContents(), ['Add lead']);
  for (const path of ['agents/_automations', 'content/instagram/new?brand=x', 'client/client-1', 'clients/active', 'todo/mine', 'history']) {
    await page.goto(base + '/#' + path);
    await page.waitForURL('**/#dashboard');
  }
  await visit(page, 'settings/automations', 'settings');
  assert.equal(await page.locator('a[href="#settings/agents"], a[href^="#agents"]').count(), 0);
  await visit(page, 'settings/backups', 'settings');
  await page.getByRole('button', { name: 'Export' }).click();
  await page.getByRole('button', { name: 'Full copy' }).waitFor();
  assert.deepEqual(page.errors, []);
});

test('phone search and add follow the visible lists, staff access and records stay the same', { skip }, async () => {
  const page = await open('staff', 'leads/due', PHONE);
  const leads = await api(page, 'GET', '/leads');
  await hide(page, 'leads', 'month', 'agents');
  assert.deepEqual(await links(page, '#bar a'), ['#clients']);
  assert.equal(await page.locator('a[href^="#leads"], a[href="#month"], a[href="#agents"], a[href="#team"]').count(), 0);
  await page.locator('#open-menu').tap();
  assert.deepEqual(await page.locator('#add-menu button').allTextContents(), ['New client']);
  await page.locator('#side .find').tap();
  const search = page.getByRole('combobox');
  await search.fill(leads[0].name);
  await page.getByText('Nobody matches that.').waitFor();
  await search.fill((await api(page, 'GET', '/clients'))[0].name);
  await page.getByRole('option').first().click();
  await page.locator('.client h1').waitFor();
  assert.deepEqual(await api(page, 'GET', '/leads'), leads);
  assert.equal((await page.request.get(base + '/api/team')).status(), 403);
  await hide(page);
  await page.locator('#bar a[href="#leads"]').tap();
  await page.locator('.card').first().waitFor();
  assert.deepEqual(await api(page, 'GET', '/leads'), leads);
  assert.deepEqual(page.errors, []);
});

test('Dashboard and Settings always work, even with no search or other pages', { skip }, async () => {
  const page = await open('owner', 'dashboard', PHONE);
  await hide(page, 'dashboard', 'settings', 'leads', 'clients', 'month', 'todo', 'meetings', 'content', 'agents', 'history', 'team', 'trash');
  assert.deepEqual(await links(page, '#side nav a'), ['#dashboard', '#settings']);
  assert.equal(await page.locator('.quick, #bar button, main a, main button').count(), 0);
  await page.keyboard.press('/');
  assert.equal(await page.locator('.find-box').count(), 0);
  await page.locator('#open-menu').tap();
  await page.locator('nav a[href="#settings"]').tap();
  await page.locator('.settings-menu').waitFor();
  assert.equal(await page.evaluate(async () => (await import('/views.js')).pageOn('future-page')), true);
  await page.locator('.back-link').tap();
  await page.locator('.dashboard h1').waitFor();
  assert.deepEqual(page.errors, []);
});

test('a saved return address, monthly work and tasks skip links to pages now off', { skip }, async () => {
  const page = await open('owner', 'clients/active');
  await page.locator('.you').click();
  await page.locator('.settings-menu').waitFor();
  await hide(page, 'clients', 'todo');
  assert.deepEqual(await links(page, '.back-link'), ['#dashboard']);
  await visit(page, 'month', 'month');
  assert.equal(await page.locator('main a[href="#todo"]').count(), 0);
  await hide(page, 'month');
  await visit(page, 'todo/mine', 'todo');
  assert.equal(await page.locator('a[href="#month"]').count(), 0);
  assert.deepEqual(page.errors, []);
});

test('one Dashboard list works alone, and a meeting keeps its client and promise without dead links', { skip }, async () => {
  const page = await open('owner', 'dashboard');
  const client = (await api(page, 'GET', '/clients'))[0];
  await api(page, 'POST', '/meetings', { client_id: client.id, meeting_date: '2026-12-01', title: 'Check-in', promises: 'Send draft' });
  await hide(page, 'clients', 'leads', 'month', 'history');
  assert.deepEqual(await page.locator('main button').allTextContents(), ['Add task']);
  await visit(page, 'meetings', 'meetings');
  await page.locator('.meeting').getByText(client.name, { exact: false }).waitFor();
  assert.equal(await page.locator('.meeting a').count(), 0);
  await page.getByRole('button', { name: 'Make task' }).click();
  await page.getByText('Task added', { exact: true }).waitFor();
  await visit(page, 'dashboard', 'dashboard');
  assert.deepEqual(await links(page, 'main a'), ['#todo']);
  await hide(page, 'meetings');
  await visit(page, 'todo', 'todo');
  await page.locator('.todo-list .row', { hasText: 'Send draft' }).click();
  await page.getByLabel('What needs doing').waitFor();
  assert.equal(await page.locator('dialog a[href^="#meetings"]').count(), 0);
  assert.deepEqual(page.errors, []);
});
