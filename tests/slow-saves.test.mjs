// Our own slow saves: the app waits for them, never blames someone else, and says how they went.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { api, count, open, skip, startApp, stopApp } from './browser.mjs';
import { change, clientWithLead, drag, go, hold, lead, save, title } from './slow.mjs';

before(() => startApp());
after(stopApp);

test('on a client page, our own slow save is waited for: opening a lead, Change and Done', { skip }, async () => {
  const page = await open('owner', 'leads', { viewport: { width: 1500, height: 900 } });
  const { id, client } = await clientWithLead(page, 'Ola Own', { next_step: 'Call them' });
  const next = page.getByRole('region', { name: "What's next" });
  const form = page.locator('dialog form');
  const slowly = async (stage) => {
    await go(page, 'leads');
    await page.locator('.card', { hasText: 'Ola Own' }).waitFor();
    const slow = await hold(page, `**/api/leads/${id}`, 'PATCH');
    await drag(page, 'Ola Own', stage);
    await slow.taken;
    await go(page, `client/${client}`);
    await title(page, 'Ola Own');
    return slow;
  };

  let slow = await slowly('Talking');
  await page.locator('.their-leads button').click();
  await page.locator('dialog').getByText('Opening Ola Own...').waitFor();
  assert.equal(await form.count(), 0);
  await slow.letGo();
  await form.waitFor();
  assert.equal(await page.getByLabel('Stage').inputValue(), 'stage-talking');
  await page.getByLabel('Where they came from').fill('Typed');
  await save(page);
  await page.getByText('Saved.').waitFor();

  slow = await slowly('Proposal');
  await next.getByRole('button', { name: 'Change' }).click();
  await page.locator('dialog').getByText('Opening Ola Own...').waitFor();
  await slow.letGo();
  await page.getByLabel('Next step', { exact: true }).fill('Send the plan');
  await save(page);
  await next.getByText('Send the plan').waitFor();

  slow = await slowly('Talking');
  await next.getByRole('button', { name: 'Done' }).click();
  await page.locator('dialog').getByText('Opening Ola Own...').waitFor();
  await slow.letGo();
  await page.getByRole('button', { name: 'Mark as done' }).click();
  await next.getByText('Send the plan').waitFor({ state: 'detached' });
  const now = await lead(page, id);
  assert.deepEqual([now.stage_id, now.source, now.next_step], ['stage-talking', 'Typed', ''], 'nothing was undone');
  assert.equal(await page.getByText('Someone else').count(), 0);
  assert.deepEqual(page.errors, []);
});

test('someone who stops waiting for one lead and picks another gets the other one, and keeps it', { skip }, async () => {
  const page = await open('owner', 'leads', { viewport: { width: 1500, height: 900 } });
  await api(page, 'POST', '/leads', { name: 'Bob Second' });
  const { id } = await clientWithLead(page, 'Ann First');
  const pick = async (name) => {
    await page.keyboard.press('/');
    await page.getByRole('combobox', { name: 'Find anyone' }).fill(name);
    await page.getByRole('option', { name }).first().waitFor();
    await page.getByRole('option', { name }).last().click();
  };
  const slow = await hold(page, `**/api/leads/${id}`, 'PATCH');
  await drag(page, 'Ann First', 'Talking');
  await slow.taken;
  await page.keyboard.press('/');
  await page.getByRole('combobox', { name: 'Find anyone' }).fill('ann first');
  await page.getByRole('option', { name: /Lead/ }).click();
  await page.locator('#dialog').getByText('Opening Ann First...').waitFor();
  await page.locator('.find-box').waitFor({ state: 'detached' }); // so there is no search box left to type in
  await page.keyboard.press('Escape');
  await pick('Bob Second');
  await page.locator('dialog form').waitFor();
  await page.getByLabel('Where they came from').fill('Typing');
  await slow.letGo();
  await page.waitForTimeout(600);
  assert.equal(await page.locator('#dialog-title').textContent(), 'Bob Second');
  assert.equal(await page.getByLabel('Where they came from').inputValue(), 'Typing');
  assert.deepEqual(page.errors, []);
});

test('a slow save that ends elsewhere never redraws Trash under a press', { skip }, async () => {
  const page = await open('owner', 'leads', { viewport: { width: 1500, height: 900 } });
  const gone = await api(page, 'POST', '/leads', { name: 'Tia Trashed' });
  await api(page, 'POST', `/leads/${gone.id}/trash`, { version: gone.version });
  const { id } = await clientWithLead(page, 'Sam Slow');
  const slow = await hold(page, `**/api/leads/${id}`, 'PATCH');
  await drag(page, 'Sam Slow', 'Talking');
  await slow.taken;
  await go(page, 'leads/due');
  await title(page, 'Due soon'); // it stopped waiting, so it will refresh when the save ends
  await go(page, 'trash');
  const restore = page.locator('.row', { hasText: 'Tia Trashed' }).getByRole('button', { name: 'Restore' });
  const box = await restore.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await slow.letGo();
  await page.waitForTimeout(600);
  await page.mouse.up();
  await page.getByText('Tia Trashed is back.').waitFor();
});

test('a client brought back from Trash is on the list at once', { skip }, async () => {
  const page = await open('owner', 'leads', { viewport: { width: 1500, height: 900 } });
  const { id, client } = await clientWithLead(page, 'Wyn Back');
  const { version } = (await api(page, 'GET', '/clients')).find((one) => one.id === client);
  await api(page, 'POST', `/clients/${client}/trash`, { version });
  const slow = await hold(page, `**/api/leads/${id}`, 'PATCH');
  await drag(page, 'Wyn Back', 'Won');
  await slow.taken;
  await go(page, 'clients');
  await title(page, 'Clients');
  await slow.letGo();
  await page.getByRole('button', { name: 'Restore client' }).click();
  await page.locator('.row', { hasText: 'Wyn Back' }).waitFor({ timeout: 3000 });
});

test('the keyboard keeps its place after Delete forever, Empty Trash and Try again', { skip }, async () => {
  const page = await open('owner');
  const onMain = () => page.waitForFunction(() => document.activeElement.id === 'main', null, { timeout: 3000 });
  for (const name of ['Del One', 'Del Two', 'Del Three']) {
    const { id, version } = await api(page, 'POST', '/leads', { name });
    await api(page, 'POST', `/leads/${id}/trash`, { version });
  }
  await go(page, 'trash');
  const yes = page.locator('dialog').getByRole('button', { name: 'Delete forever' });
  await page.locator('.row', { hasText: 'Del One' }).getByRole('button', { name: 'Delete forever' }).click();
  await yes.click();
  await page.locator('.row', { hasText: 'Del One' }).waitFor({ state: 'detached' });
  await onMain();
  await page.getByRole('button', { name: 'Empty Trash' }).click();
  await yes.click();
  await page.getByText('Trash is empty.').waitFor();
  await onMain();
  await page.route('**/api/team', (route) => route.abort());
  await go(page, 'team');
  await page.getByRole('button', { name: 'Try again' }).waitFor();
  await page.unrouteAll({ behavior: 'wait' });
  await page.getByRole('button', { name: 'Try again' }).click();
  await title(page, 'Team');
  await onMain();
});

test('how a slow save went is still in view when the form that waited for it opens', { skip }, async () => {
  const page = await open('owner', 'leads', { viewport: { width: 1500, height: 900 } });
  const { id } = await clientWithLead(page, 'Mia Message');
  let letGo;
  const until = new Promise((done) => { letGo = done; });
  await page.route(`**/api/leads/${id}`, async (route) => { await until; await route.abort(); });
  await drag(page, 'Mia Message', 'Talking');
  await page.keyboard.press('/');
  await page.getByRole('combobox', { name: 'Find anyone' }).fill('mia message');
  await page.getByRole('option', { name: /Lead/ }).click();
  letGo();
  await page.locator('dialog form').waitFor();
  assert.match(await page.locator('#dialog #toast').textContent({ timeout: 3000 }), /went back to New/);
  assert.equal(await page.getByLabel('Stage').inputValue(), 'stage-new');
  await page.unrouteAll({ behavior: 'wait' });
});

test("taking off a step someone else just added says so, not that nothing was planned", { skip }, async () => {
  const page = await open('owner', 'leads', { viewport: { width: 1500, height: 900 } });
  const { id, client } = await clientWithLead(page, 'Eve Else');
  await go(page, `client/${client}`);
  await page.getByRole('button', { name: 'Plan a next step' }).click();
  await change(page, id, { next_step: 'Theirs' });
  await page.getByLabel('Next step', { exact: true }).fill('Mine');
  await save(page);
  await page.getByRole('button', { name: 'Use the saved version' }).click();
  await page.getByLabel('Next step', { exact: true }).fill('');
  await save(page);
  await page.getByText('The step was taken off.').waitFor();
});

test('several slow saves at once end in one refresh, not a pile of them', { skip }, async () => {
  const page = await open('owner', 'clients');
  await page.locator('.row').first().waitFor();
  let asked = 0;
  page.on('request', (request) => { if (request.method() === 'GET' && request.url().endsWith('/api/clients')) asked++; });
  let letGo;
  const until = new Promise((done) => { letGo = done; });
  await page.route('**/api/clients/client-1', async (route) => { await until; await route.fulfill({ status: 409, json: { error: 'No' } }); });
  await page.evaluate(async () => {
    const { patch } = await import('/server.js');
    for (let i = 0; i < 6; i++) { patch('/clients/client-1', { version: -1, changes: {} }).catch(() => {}); dispatchEvent(new Event('focus')); }
  });
  await page.waitForTimeout(2600);
  // On a slow computer the refreshes from coming back to the window can still be on their way. Count only after they stop.
  let before;
  do { before = asked; await page.waitForTimeout(700); } while (asked !== before);
  letGo();
  await page.waitForTimeout(1200);
  assert.ok(asked - before <= 2, `${asked - before} requests after the saves ended`);
  await page.unrouteAll({ behavior: 'wait' });
});
