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
  assert.deepEqual(await page.locator('#side .group:not(.last) .place span').allTextContents(),
    ['Dashboard', 'Leads', 'Clients', 'This month', 'Task list', 'Meetings', 'Agent teams']);
  await press(page, 'New client setup');
  await page.waitForURL('**/#settings/setup');
  await page.locator('.settings-menu a[href="#settings/stages"] + a[aria-current="page"]').waitFor();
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
  await page.getByText('Revised call', { exact: true }).waitFor();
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
  await page.locator('dialog summary', { hasText: /^Tasks$/ }).press('Enter');
  const tasks = page.locator('dialog .their-tasks');
  await tasks.getByText('Nothing open.').waitFor();
  await page.getByLabel('Next step', { exact: true }).fill('Keep my draft');
  await press(page, 'Make task');
  await page.getByText('Task added', { exact: true }).waitFor();
  await tasks.getByText('Book a call', { exact: true }).waitFor();
  assert.equal(await tasks.getByText('Nothing open.').count(), 0);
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

test('meeting conflict: staff can keep a draft alongside the owner’s title or use the saved notes', { skip }, async () => {
  const owner = await open('owner', 'meetings', { viewport: { width: 1440, height: 900 } });
  const row = await api(owner, 'POST', '/meetings', { client_id: 'client-1', meeting_date: '2026-12-28', title: 'Planning' });
  const staff = await open('staff', 'meetings/' + row.id, PHONE);
  const path = '/meetings/' + row.id;
  const notes = staff.getByLabel('Notes', { exact: true });
  const warning = staff.locator('dialog .warning');
  await press(staff, 'Edit meeting');
  await notes.fill('Staff draft');
  await api(owner, 'PATCH', path, { version: 1, changes: { title: 'Spring planning' } });
  await press(staff, 'Save');
  await warning.getByText('Title: Spring planning').waitFor();
  assert.equal(await notes.inputValue(), 'Staff draft');
  await fits(staff);
  await press(staff, 'Keep mine and save');
  await staff.locator('dialog').waitFor({ state: 'hidden' });
  const saved = (await api(owner, 'GET', '/meetings')).find(({ id }) => id === row.id);
  assert.deepEqual([saved.title, saved.staff_notes], ['Spring planning', 'Staff draft']);
  await staff.locator('.meeting').getByText('Staff draft').waitFor();
  await press(staff, 'Edit meeting');
  await notes.fill('Unsaved draft');
  await api(owner, 'PATCH', path, { version: saved.version, changes: { staff_notes: 'Owner notes' } });
  await press(staff, 'Save');
  await warning.getByText('Notes: Owner notes').waitFor();
  await press(staff, 'Use the saved version');
  assert.equal(await notes.inputValue(), 'Owner notes');
  assert.deepEqual([...owner.errors, ...staff.errors], []);
  await staff.close();
  await owner.close();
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

test('meeting cards use the full row on wide screens and stack on phones', { skip }, async () => {
  const page = await open('owner', 'meetings');
  for (let i = 1; i <= 3; i++) {
    await api(page, 'POST', '/meetings', { client_id: 'client-1', meeting_date: '2026-12-28', title: 'Review ' + i });
  }
  await page.reload();
  const cards = page.locator('.meetings .meeting');
  await cards.nth(2).waitFor();
  for (const width of [390, 1440, 1900]) {
    await page.setViewportSize({ width, height: 900 });
    const [first, second, third] = await cards.evaluateAll((nodes) => nodes.slice(0, 3).map((node) => node.getBoundingClientRect().toJSON()));
    assert.ok(width === 390 ? second.top > first.bottom : first.top === third.top && third.left > second.left);
    assert.ok(width - third.right <= 32);
    await fits(page);
  }
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('setup protects a phone draft and never opens for staff', { skip }, async () => {
  const page = await open('owner', 'settings/setup', PHONE);
  const steps = page.getByLabel('Setup steps');
  await steps.fill('Draft');
  page.once('dialog', (box) => box.dismiss());
  await page.locator('a[href="#settings/stages"]').click();
  await page.waitForURL('**/#settings/setup');
  assert.equal(await steps.inputValue(), 'Draft');
  await fits(page);
  await press(page, 'Save');
  await page.getByText('Saved for new clients.').waitFor();
  await page.reload();
  assert.equal(await steps.inputValue(), 'Draft');
  const staff = await open('staff', 'settings/setup', PHONE);
  await staff.getByRole('heading', { name: 'You' }).waitFor();
  assert.equal(await staff.getByLabel('Setup steps').count(), 0);
  assert.equal(await staff.getByText('New client setup').count(), 0);
  assert.deepEqual([...page.errors, ...staff.errors], []);
  await page.close();
  await staff.close();
});

test('open History, Team and setup follow other saves while private rows stay off staff screens', { skip }, async () => {
  const [history, team, setup, staff] = await Promise.all([
    open('owner', 'history', { live: true }), open('owner', 'team', { live: true }),
    open('owner', 'settings/setup', { live: true }), open('staff', 'history', { live: true }),
  ]);
  const steps = setup.getByLabel('Setup steps');
  await steps.waitFor();
  const { version } = await api(team, 'GET', '/setup');
  await api(team, 'PATCH', '/setup', { version, steps: 'Confirm welcome date' });
  await api(history, 'POST', '/team', { name: 'New helper', email: 'helper@example.com', role: 'member' });
  await api(team, 'POST', '/export', {});
  await api(team, 'POST', '/meetings', { client_id: 'client-1', meeting_date: '2026-12-28', title: 'Live session' });
  await Promise.all([
    team.getByText('New helper', { exact: true }).waitFor({ timeout: 12000 }),
    setup.waitForFunction(() => document.querySelector('.setup-form textarea').value === 'Confirm welcome date', null, { timeout: 12000 }),
    ...[history, staff].map((page) => page.getByText('added meeting Live session').waitFor({ timeout: 12000 })),
  ]);
  for (const text of ['New helper', 'Confirm welcome date', 'exported everything']) {
    await history.locator('ol.history').getByText(text).first().waitFor();
    assert.equal(await staff.locator('ol.history').getByText(text).count(), 0);
  }
  for (const page of [history, team, setup, staff]) {
    assert.deepEqual(page.errors, []);
    await page.close();
  }
});

test('an open lead keeps its draft while History, Meetings and Tasks catch up together', { skip }, async () => {
  const page = await open('staff', 'leads', PHONE);
  const lead = await api(page, 'POST', '/leads', { name: 'Gallery inquiry' });
  await page.reload();
  await page.locator(`[data-id="${lead.id}"] .open`).click();
  const draft = page.getByLabel('Next step', { exact: true });
  await draft.fill('Draft reply');
  for (const label of ['Tasks', 'Meetings', 'History']) {
    await page.locator('dialog summary', { hasText: label }).press('Enter');
  }
  await page.locator('dialog .history li').first().waitFor();
  await api(page, 'PATCH', '/leads/' + lead.id, { version: lead.version, changes: { source: 'Referral' } });
  await api(page, 'POST', '/meetings', { lead_id: lead.id, meeting_date: '2026-12-29', title: 'Briefing' });
  await api(page, 'POST', '/to_dos', { lead_id: lead.id, name: 'Share photos' });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.locator('dialog .history ins', { hasText: 'Referral' }).waitFor();
  await page.locator('.lead-meetings').getByText('Briefing').waitFor();
  await page.locator('.lead-tasks').getByText('Share photos').waitFor();
  assert.equal(await draft.inputValue(), 'Draft reply');
  assert.deepEqual(page.errors, []);
  await page.close();
});
