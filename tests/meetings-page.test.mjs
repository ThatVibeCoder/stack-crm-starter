import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { PHONE, api, base, open, skip, startApp, stopApp } from './browser.mjs';

before(startApp);
after(stopApp);
const press = (page, name) => page.getByRole('button', { name, exact: true }).press('Enter');
const fits = async (page) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth
  && [...document.querySelectorAll('dialog[open], .meeting, .list')].every((node) => node.scrollWidth <= node.clientWidth + 1)));

test('the empty page explains how to save the first meeting', { skip }, async () => {
  const page = await open('staff', 'meetings', PHONE);
  const hint = page.getByText('Choose “Add a meeting” to save call notes.');
  await hint.waitFor();
  assert.ok(await hint.evaluate((node) => {
    const line = document.createRange();
    line.selectNodeContents(node);
    return line.getClientRects().length === 1;
  }));
  await fits(page);
  await press(page, 'Add a meeting');
  await page.getByLabel('Client or lead').waitFor();
  await fits(page);
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('desktop keyboard: setup, win, client meeting, task, backlink, edit, Trash and restore', { skip }, async () => {
  const page = await open('owner', 'todo', { viewport: { width: 1440, height: 900 } });
  await press(page, 'New client setup');
  await page.getByLabel('Setup steps').fill('Collect files\nSend welcome');
  await press(page, 'Save');
  await page.getByText('Saved for new clients.').waitFor();
  await page.goto(base + '/#leads');
  await page.locator('[data-id="lead-5"] .open').press('Enter');
  await page.getByLabel('Stage').selectOption('stage-won');
  await press(page, 'Save');
  await page.locator('dialog').waitFor({ state: 'hidden' });
  const lead = (await api(page, 'GET', '/leads')).find(({ id }) => id === 'lead-5');
  await page.goto(base + '/#client/' + lead.client_id);
  await page.getByText('Collect files').waitFor();
  await page.getByText('Send welcome').waitFor();
  await press(page, 'Add a meeting');
  await page.getByLabel('Title', { exact: true }).fill('Design call');
  await page.getByLabel('Who was there').fill('Studio team');
  await page.getByLabel('Notes', { exact: true }).fill('First line\nSecond line');
  await page.getByLabel('What was promised').fill('Send copy');
  await press(page, 'Add meeting');
  await press(page, 'Make task');
  await page.getByText('Task added', { exact: true }).waitFor();
  await fits(page);
  await page.locator('.todo-list .row', { hasText: 'Send copy' }).press('Enter');
  await page.getByRole('link', { name: 'Open the meeting' }).press('Enter');
  await page.locator('.meetings .meeting').getByText('Design call').waitFor();
  await press(page, 'Edit meeting');
  await page.getByLabel('Title').fill('Revised call');
  await press(page, 'Save');
  await page.getByText('Revised call').waitFor();
  await press(page, 'Edit meeting');
  await press(page, 'Move to Trash');
  await page.getByText(/no longer here/).waitFor();
  await page.goto(base + '/#trash');
  await press(page, 'Restore');
  await page.getByText('Trash is empty.').waitFor();
  await page.locator('nav a[href="#meetings"]').click();
  await page.getByText('Revised call').waitFor();
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('phone: a lead call appears on the live list and a promise makes a lead task', { skip }, async () => {
  const page = await open('staff', 'leads', PHONE);
  const list = await open('staff', 'meetings', { ...PHONE, live: true });
  await list.getByRole('heading', { name: 'Meetings' }).waitFor();
  const openLead = async () => {
    await page.locator('[data-id="lead-1"] .open').click();
    await page.locator('.lead-meetings summary').click();
  };
  await openLead();
  await press(page, 'Add a meeting');
  await page.getByLabel('Title').fill('Phone call');
  await page.getByLabel('Notes', { exact: true }).fill('x'.repeat(300));
  await page.getByLabel('What was promised').fill('Book a call');
  await fits(page);
  await press(page, 'Add meeting');
  await page.locator('dialog').waitFor({ state: 'hidden' });
  await list.locator('.meeting').getByText('Phone call').waitFor({ timeout: 12000 });
  await fits(list);
  await openLead();
  await page.getByLabel('Next step', { exact: true }).fill('Keep my draft');
  await press(page, 'Make task');
  await page.getByText('Task added', { exact: true }).waitFor();
  assert.equal(await page.getByLabel('Next step', { exact: true }).inputValue(), 'Keep my draft');
  await fits(page);
  const task = (await api(page, 'GET', '/to_dos')).items.find(({ name }) => name === 'Book a call');
  assert.equal(task.lead_id, 'lead-1');
  await list.goto(base + '/#todo');
  await list.getByRole('heading', { name: 'Task list' }).waitFor();
  assert.equal(await list.getByText('New client setup').count(), 0);
  assert.deepEqual([...page.errors, ...list.errors], []);
  await page.close();
  await list.close();
});

test('the sidebar list can add a meeting for a chosen client on a phone', { skip }, async () => {
  const page = await open('staff', 'meetings', PHONE);
  await press(page, 'Add a meeting');
  await page.getByLabel('Client or lead').selectOption('client_id:client-1');
  await page.getByLabel('Title').fill('List call');
  await page.getByLabel('What was promised').fill('Follow up');
  await fits(page);
  await press(page, 'Add meeting');
  const card = page.locator('.meeting', { hasText: 'List call' });
  await card.getByRole('button', { name: 'Make task' }).click();
  await card.getByText('Task added').waitFor();
  const task = (await api(page, 'GET', '/to_dos')).items.find(({ name }) => name === 'Follow up');
  await api(page, 'POST', '/to_dos/' + task.id + '/trash', { version: task.version });
  await page.reload();
  await card.getByText('Task in Trash').waitFor();
  await card.getByRole('link').click();
  await page.locator('[aria-label="Meetings"] .meeting').getByText('List call').waitFor();
  await fits(page);
  assert.deepEqual(page.errors, []);
  await page.close();
});
