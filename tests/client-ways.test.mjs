// One client's page on a phone, with only a keyboard, with Back, and when answers come late.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { PHONE, api, day, open, skip, startApp, stopApp } from './browser.mjs';
import { comeBack, edit, fits, go, patch, planned, title, won } from './client.mjs';

before(startApp);
after(stopApp);

test('the address and the tab never hold a name or an email', { skip }, async () => {
  const page = await open('owner', 'clients');
  await page.locator('.row', { hasText: 'Cleo Park' }).click();
  await title(page, 'Cleo Park');
  for (const text of [page.url(), await page.title()]) assert.doesNotMatch(text, /cleo|park|@|%40/i);
});

test('on a phone: a very long name, a client with nothing filled in, and the way back', { skip }, async () => {
  const page = await open('owner', 'clients', PHONE);
  const long = 'Bartholomew-Fitzgerald'.repeat(5);
  const { id } = await won(page, long, { next_step: 'x'.repeat(150), next_step_date: day(1), value: 1234567.5 });
  await patch(page, 'clients', id, { business: 'y'.repeat(100), email: `${'z'.repeat(50)}@example.com`, website: `https://${'w'.repeat(50)}.example/${'v'.repeat(80)}` });
  await go(page, `client/${id}`);
  await title(page, long);
  assert.ok(await fits(page), 'the long one is too wide');

  const { id: bare } = await api(page, 'POST', '/clients', { name: 'Bare' });
  await go(page, 'clients');
  await page.locator('.row', { hasText: 'Bare' }).tap();
  await title(page, 'Bare');
  assert.match(page.url(), new RegExp(bare));
  for (const text of ['Nothing planned.', 'A next step is planned on a lead, and this client has none open or won.', 'Nothing filled in yet. Choose Edit to add it.', 'No notes yet.', 'No leads yet. A lead shows here once it is won.']) await page.getByText(text).waitFor();
  assert.equal(await page.evaluate(() => scrollY), 0);
  assert.ok(await fits(page));
  await page.getByRole('link', { name: 'All clients' }).tap();
  await title(page, 'Clients');
  assert.deepEqual(page.errors, []);
});

test('with only a keyboard: open, edit, and come back to the same person', { skip }, async () => {
  const page = await open('owner', 'clients');
  for (let i = 0; i < 25; i++) await api(page, 'POST', '/clients', { name: `Kay ${String(i).padStart(2, '0')}` });
  await page.reload();
  await page.locator('.row', { hasText: 'Kay 20' }).focus();
  await page.keyboard.press('Enter');
  await title(page, 'Kay 20');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'main');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'All clients');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await page.getByLabel('Phone').fill('555-0177');
  await page.keyboard.press('Enter');
  await page.getByRole('link', { name: '555-0177' }).waitFor();
  await page.getByRole('region', { name: 'History' }).getByText('555-0177').waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Edit');
  await page.goBack();
  await title(page, 'Clients');
  const row = page.locator('.row', { hasText: 'Kay 20' });
  await page.waitForFunction(() => document.activeElement.textContent.startsWith('Kay 20'));
  const box = await row.boundingBox();
  assert.ok(box.y > 0 && box.y + box.height < 850, 'their row is on screen');
});

test('a slow answer for one client never lands on the next one', { skip }, async () => {
  const page = await open('owner', 'clients');
  await page.locator('.row').first().waitFor();
  let slow = true;
  await page.route('**/api/leads', async (route) => { if (slow) { slow = false; await new Promise((done) => setTimeout(done, 1200)); } await route.continue(); });
  await go(page, 'client/client-1');
  await page.waitForTimeout(100);
  await go(page, 'client/client-2');
  await title(page, 'Ben Moss');
  await page.waitForTimeout(1500);
  await title(page, 'Ben Moss');
  await page.unrouteAll({ behavior: 'wait' });
  assert.deepEqual(page.errors, []);
});

test('a form opens at its top, even after the last one was scrolled down', { skip }, async () => {
  const page = await open('owner', 'client/client-4', PHONE);
  await edit(page);
  await page.evaluate(() => { document.getElementById('dialog').scrollTop = 400; });
  await page.locator('dialog[open]').getByRole('button', { name: 'Close' }).click();
  await page.getByRole('region', { name: 'Leads' }).getByRole('button', { name: /Dev Hart/ }).click();
  assert.equal(await page.evaluate(() => document.getElementById('dialog').scrollTop), 0);
});

test('pressing Back with a form open, then saving, shows the change on the screen they landed on', { skip }, async () => {
  const page = await open('owner', 'clients/active');
  const { id } = await api(page, 'POST', '/clients', { name: 'Back Saver' });
  const save = () => page.getByRole('button', { name: 'Save', exact: true }).click();
  await comeBack(page);
  const row = page.locator('.row', { hasText: 'Back Saver' });
  await row.click();
  await page.getByRole('link', { name: 'Active clients' }).waitFor(); // back goes to the list they came from
  await edit(page);
  await page.getByLabel('Service').fill('Saved after Back');
  await page.goBack();
  await title(page, 'Active clients');
  await save();
  await row.getByText('Saved after Back').waitFor();

  await row.click();
  await edit(page);
  await page.goBack();
  await title(page, 'Active clients');
  await page.getByRole('button', { name: 'Move to Trash' }).click();
  await row.waitFor({ state: 'detached' });

  await go(page, 'leads');
  const card = page.locator('.card .open', { hasText: 'Dev Hart' });
  await card.click();
  await page.getByRole('link', { name: 'Open their page' }).click();
  await page.getByRole('region', { name: 'Leads' }).getByRole('button', { name: /Dev Hart/ }).click();
  await page.getByLabel('Next step', { exact: true }).fill('Step after Back');
  await page.goBack();
  await title(page, 'Leads');
  await save();
  await card.getByText('Step after Back').waitFor();
  await card.click();
  await page.getByLabel('Next step', { exact: true }).fill('And once more');
  await save();
  await card.getByText('And once more').waitFor(); // no warning about their own save

  // And the other way: a form opened on the board, saved on a client's page.
  await go(page, 'client/client-4');
  await title(page, 'Dev Hart');
  await go(page, 'leads');
  await card.click();
  await page.getByLabel('Next step', { exact: true }).fill('From the board');
  await page.goBack();
  await title(page, 'Dev Hart');
  await save();
  await page.locator('.next-up').getByText('From the board').waitFor();
  assert.ok(id);
  assert.deepEqual(page.errors, []);
});

test('a slow save never closes the next form, and an old answer never replaces a newer one', { skip }, async () => {
  const page = await open('owner', 'client/client-2');
  await title(page, 'Ben Moss');
  await edit(page);
  await page.getByLabel('Service').fill('Slow save');
  let letGo;
  const until = new Promise((done) => { letGo = done; });
  await page.route('**/api/clients/client-2', async (route) => { await until; await route.continue(); });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  page.once('dialog', (box) => box.accept());
  await page.locator('dialog[open]').getByRole('button', { name: 'Close' }).click();
  // Edit again waits for that save, so it never opens the old details. Any other form opens at once.
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.locator('dialog[open]').getByText('Opening Ben Moss...').waitFor();
  await page.locator('dialog[open]').getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Add someone' }).click();
  await page.getByRole('button', { name: 'New client' }).click();
  await page.getByLabel('Phone').fill('555-0142');
  letGo();
  await page.getByRole('region', { name: 'Details' }).getByText('Slow save').waitFor();
  assert.equal(await page.locator('dialog[open]').getByLabel('Phone').inputValue(), '555-0142');
  page.once('dialog', (box) => box.accept());
  await page.locator('dialog[open]').getByRole('button', { name: 'Close' }).click();
  await page.unrouteAll({ behavior: 'wait' });

  // Two refreshes: the first one's answer is older and lands last.
  let first = true, answer;
  const later = new Promise((done) => { answer = done; });
  let held;
  const taken = new Promise((done) => { held = done; });
  await page.route('**/api/leads', async (route) => { await route.continue(); });
  await page.route('**/api/clients', async (route) => {
    const response = await route.fetch();
    if (first) { first = false; held(); await later; }
    await route.fulfill({ response });
  });
  await page.evaluate(async () => { window.one = (await import('/client.js')).reload(); });
  await taken;
  const other = await open('staff');
  await patch(other, 'clients', 'client-2', { service: 'Newest' });
  await comeBack(page);
  await page.getByRole('region', { name: 'Details' }).getByText('Newest').waitFor();
  answer();
  await page.evaluate(() => window.one);
  await page.getByRole('region', { name: 'Details' }).getByText('Newest').waitFor({ timeout: 500 });
  await page.unrouteAll({ behavior: 'wait' });
});
