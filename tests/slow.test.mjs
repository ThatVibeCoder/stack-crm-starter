// A slow connection: nothing waits too long, shows old details, or covers what someone is doing.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { api, base, day, open, skip, startApp, stopApp } from './browser.mjs';

before(startApp);
after(stopApp);

const title = (page, name) => page.getByRole('heading', { name, level: 1, exact: true }).waitFor();
const go = (page, address) => page.evaluate((hash) => { location.hash = hash; }, address);
const comeBack = (page) => page.evaluate(() => dispatchEvent(new Event('focus')));
const focused = (page) => page.evaluate(() => document.activeElement.id);
const lead = async (page, id) => (await api(page, 'GET', '/leads')).find((one) => one.id === id);
const change = async (page, id, changes) => api(page, 'PATCH', `/leads/${id}`, { version: (await lead(page, id)).version, changes });
const save = (page) => page.getByRole('button', { name: 'Save', exact: true }).click();
// Holds one kind of request until told to let go.
async function hold(page, url, method) {
  let letGo, got;
  const until = new Promise((done) => { letGo = done; });
  const taken = new Promise((done) => { got = done; });
  await page.route(url, async (route) => {
    if (route.request().method() !== method) { await route.fallback(); return; }
    got();
    await until;
    await route.continue();
  });
  return { taken, letGo: async () => { letGo(); await page.unrouteAll({ behavior: 'wait' }); } };
}
async function drag(page, name, stage) {
  const card = page.locator('.card', { hasText: name });
  await card.scrollIntoViewIfNeeded();
  const from = await card.boundingBox();
  const to = await page.locator(`.column[aria-label="${stage}"]`).boundingBox();
  await page.mouse.move(from.x + 40, from.y + 20);
  await page.mouse.down();
  await page.mouse.move(to.x + 60, from.y + 20, { steps: 8 });
  await page.mouse.up();
}

test('a save that takes very long does not hold up Leads, and the card stays where it was put', { skip }, async () => {
  const page = await open('owner');
  const { id } = await api(page, 'POST', '/leads', { name: 'Slow Card', stage_id: 'stage-new', next_step_date: day(1) });
  await page.reload();
  await page.locator('.card', { hasText: 'Slow Card' }).waitFor();
  const slow = await hold(page, `**/api/leads/${id}`, 'PATCH');
  await drag(page, 'Slow Card', 'Proposal');
  await slow.taken;
  const start = Date.now();
  await go(page, 'leads/due');
  await title(page, 'Due soon');
  assert.ok(Date.now() - start < 4000, 'opened without waiting for the save');
  const there = page.locator('.column[aria-label="Proposal"] .card', { hasText: 'Slow Card' });
  assert.equal(await there.count(), 1, 'an old list must not put it back');
  await slow.letGo();
  await page.waitForFunction(() => !document.querySelector('.card[aria-busy=true]'));
  assert.equal(await there.count(), 1);
  assert.equal((await lead(page, id)).stage_id, 'stage-proposal');
  assert.deepEqual(page.errors, []);
});

test('Clients never opens with a list from before a save, however slow either one is', { skip }, async () => {
  const page = await open('owner');
  // The list was asked for first, and someone was added before it arrived.
  let first = true, letGo, got;
  const until = new Promise((done) => { letGo = done; });
  const taken = new Promise((done) => { got = done; });
  await page.route('**/api/clients', async (route) => {
    if (route.request().method() !== 'GET' || !first) { await route.fallback(); return; }
    first = false;
    const response = await route.fetch();
    got();
    await until;
    await route.fulfill({ response });
  });
  await go(page, 'clients');
  await taken;
  await page.getByRole('button', { name: 'Add someone' }).click();
  await page.getByRole('button', { name: 'New client' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Added Meanwhile');
  await page.locator('dialog button[type=submit]').click();
  await page.getByText('Saved.').waitFor();
  letGo();
  await page.locator('.row', { hasText: 'Added Meanwhile' }).waitFor();
  await page.unrouteAll({ behavior: 'wait' });

  // A lead is won with a very slow save. Clients opens anyway, and the new client appears when the save ends.
  await go(page, 'leads');
  const { id } = await api(page, 'POST', '/leads', { name: 'Won Slowly' });
  await page.reload();
  await page.locator('.card', { hasText: 'Won Slowly' }).waitFor();
  const slow = await hold(page, `**/api/leads/${id}`, 'PATCH');
  await drag(page, 'Won Slowly', 'Won');
  await slow.taken;
  await go(page, 'clients');
  await page.locator('.row', { hasText: 'Added Meanwhile' }).waitFor({ timeout: 4000 });
  assert.equal(await page.locator('.row', { hasText: 'Won Slowly' }).count(), 0);
  await slow.letGo();
  await page.locator('.row', { hasText: 'Won Slowly' }).waitFor();
  assert.deepEqual(page.errors, []);
});

test('a slow Won save never covers another form with its question', { skip }, async () => {
  const page = await open('owner');
  const { id } = await api(page, 'POST', '/leads', { name: 'Vic Trashed', email: 'vic@example.com' });
  await change(page, id, { stage_id: 'stage-won' });
  const client = (await api(page, 'GET', '/clients')).find((one) => one.name === 'Vic Trashed');
  await api(page, 'POST', `/clients/${client.id}/trash`, { version: client.version });
  await change(page, id, { stage_id: 'stage-talking' });
  await page.reload();
  await page.locator('.card .open', { hasText: 'Vic Trashed' }).click();
  await page.getByLabel('Stage').selectOption({ label: 'Won' });
  const slow = await hold(page, `**/api/leads/${id}`, 'PATCH');
  await save(page);
  await slow.taken;
  page.once('dialog', (box) => box.accept());
  await page.locator('dialog[open]').getByRole('button', { name: 'Close' }).click();
  await page.locator('.card .open', { hasText: 'Gia Romero' }).click();
  await page.getByLabel('Where they came from').fill('Typed meanwhile');
  await slow.letGo();
  await page.getByText('is in Trash. You can restore it there.').waitFor();
  assert.equal(await page.getByLabel('Where they came from').inputValue(), 'Typed meanwhile');
  assert.deepEqual(page.errors, []);
});

test('"Show older" pressed while the page refreshes is not undone', { skip }, async () => {
  const page = await open('owner');
  const { id } = await api(page, 'POST', '/clients', { name: 'Older Olga' });
  const edit = async (phone) => api(page, 'PATCH', `/clients/${id}`, { version: (await api(page, 'GET', '/clients')).find((one) => one.id === id).version, changes: { phone } });
  for (let i = 0; i < 60; i++) await edit(`555-${1000 + i}`);
  await go(page, `client/${id}`);
  const lines = page.locator('.panel .history li');
  await lines.nth(49).waitFor();
  await edit('555-9999');
  const slow = await hold(page, '**/api/history*', 'GET');
  await comeBack(page);
  await slow.taken;
  await page.getByRole('button', { name: 'Show older' }).click();
  await slow.letGo();
  await page.locator('.history ins', { hasText: '555-9999' }).waitFor();
  await page.waitForTimeout(500);
  assert.equal(await lines.count(), 62);
  assert.equal(await page.getByRole('button', { name: 'Show older' }).count(), 0);
});

test('a press the browser never ends does not stop the refreshing', { skip }, async () => {
  const page = await open('owner', 'clients');
  await page.locator('.row').first().waitFor();
  const press = () => page.evaluate(() => { document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse', buttons: 1 })); });
  await press();
  await api(page, 'POST', '/clients', { name: 'After Blur' });
  await page.evaluate(() => dispatchEvent(new Event('blur')));
  await comeBack(page);
  await page.locator('.row', { hasText: 'After Blur' }).waitFor({ timeout: 3000 });
  await press();
  await api(page, 'POST', '/clients', { name: 'After Waiting' });
  await comeBack(page);
  await page.locator('.row', { hasText: 'After Waiting' }).waitFor({ timeout: 13_000 });
  // Having waited once, the next refresh doesn't wait again.
  await api(page, 'POST', '/clients', { name: 'Not Again' });
  await comeBack(page);
  await page.locator('.row', { hasText: 'Not Again' }).waitFor({ timeout: 3000 });
});

test('the keyboard keeps its place after Trash, on the board and on the Trash screen', { skip }, async () => {
  const page = await open('owner');
  for (const name of ['Tess One', 'Tess Two']) {
    await api(page, 'POST', '/leads', { name });
    await comeBack(page);
    await page.locator('.card .open', { hasText: name }).click();
    await page.getByRole('button', { name: 'Move to Trash' }).click();
    await page.locator('.card', { hasText: name }).waitFor({ state: 'detached' });
    await page.waitForFunction(() => document.activeElement.id === 'main');
  }
  await page.goto(`${base}/#trash`);
  await page.locator('.row', { hasText: 'Tess One' }).getByRole('button', { name: 'Restore' }).click();
  await page.locator('.row', { hasText: 'Tess One' }).waitFor({ state: 'detached' });
  await page.waitForFunction(() => document.activeElement.id === 'main');
  assert.equal(await focused(page), 'main');
});

test('planning a step says what really happened: nothing typed, taken off, or the lead was lost meanwhile', { skip }, async () => {
  const page = await open('owner', 'client/client-4');
  await title(page, 'Dev Hart');
  const box = page.getByRole('region', { name: "What's next" });
  await box.getByRole('button', { name: 'Plan a next step' }).click();
  await save(page);
  await page.getByText('Nothing was planned, because both boxes were empty.').waitFor();
  await box.getByRole('button', { name: 'Plan a next step' }).click();
  await page.getByLabel('Next step', { exact: true }).fill('Short one');
  await save(page);
  await box.getByText('Short one').waitFor();
  await box.getByRole('button', { name: 'Change' }).click();
  await page.getByLabel('Next step', { exact: true }).fill('');
  await save(page);
  await page.getByText('The step was taken off.').waitFor();
  await box.getByRole('button', { name: 'Plan a next step' }).click();
  await change(page, 'lead-6', { stage_id: 'stage-lost' });
  await page.getByLabel('Next step', { exact: true }).fill('Too late');
  await save(page);
  await page.getByText("Saved, but Dev Hart is in Lost now, so the step doesn't show here.").waitFor();
  assert.deepEqual(page.errors, []);
});

test('Find opens a lead as it is after our own save, however slow, and never blames someone else', { skip }, async () => {
  const page = await open('owner');
  const { id } = await api(page, 'POST', '/leads', { name: 'Fay Found', stage_id: 'stage-new' });
  await page.reload();
  await page.locator('.card', { hasText: 'Fay Found' }).waitFor();
  const slow = await hold(page, `**/api/leads/${id}`, 'PATCH');
  await drag(page, 'Fay Found', 'Proposal');
  await slow.taken;
  await page.keyboard.press('/');
  await page.getByRole('combobox', { name: 'Find anyone' }).fill('fay found');
  await page.getByRole('option', { name: 'Fay Found' }).waitFor(); // the list itself doesn't wait for the save
  await page.keyboard.press('Enter');
  await page.getByText('Opening Fay Found...').waitFor();
  assert.equal(await page.getByLabel('Stage').count(), 0);
  await slow.letGo();
  assert.equal(await page.getByLabel('Stage').inputValue(), 'stage-proposal');
  await page.getByLabel('Where they came from').fill('Found again');
  await save(page);
  await page.getByText('Saved.').waitFor();
  assert.equal(await page.getByText('Someone else').count(), 0);
  const now = await lead(page, id);
  assert.deepEqual([now.stage_id, now.source], ['stage-proposal', 'Found again']);

  // Closing Find while it waits means no.
  await page.waitForLoadState('networkidle'); // the board is drawn again after the save
  const again = await hold(page, `**/api/leads/${id}`, 'PATCH');
  await drag(page, 'Fay Found', 'Talking');
  await again.taken;
  await page.keyboard.press('/');
  await page.getByRole('combobox', { name: 'Find anyone' }).fill('fay found');
  await page.getByRole('option', { name: 'Fay Found' }).waitFor();
  await page.keyboard.press('Enter');
  await page.getByText('Opening Fay Found...').waitFor();
  await page.keyboard.press('Escape');
  await again.letGo();
  await page.waitForTimeout(500);
  assert.equal(await page.locator('dialog[open]').count(), 0);
  assert.deepEqual(page.errors, []);
});

test('if the very first load fails, Try again opens the app', { skip }, async () => {
  const page = await open('owner');
  await page.route('**/api/me', (route) => route.abort());
  await page.reload();
  await page.getByRole('heading', { name: 'Not open' }).waitFor();
  await page.getByRole('button', { name: 'Try again' }).click();
  await page.getByRole('heading', { name: 'Not open' }).waitFor();
  await page.unrouteAll({ behavior: 'wait' });
  await page.getByRole('button', { name: 'Try again' }).click();
  await title(page, 'Leads');
  await page.locator('.card').first().waitFor();
  assert.equal(await page.locator('#side nav').count() > 0, true);
});

// A client with one lead still open, and the board showing it.
let made = 0;
async function clientWithLead(page, name, step = {}) {
  const email = `slow${++made}@example.com`;
  const { id } = await api(page, 'POST', '/leads', { name, email });
  await change(page, id, { stage_id: 'stage-won' });
  const { client_id: client } = await lead(page, id);
  await change(page, id, { stage_id: 'stage-new', ...step });
  await go(page, 'leads');
  await page.reload();
  await page.locator('.card', { hasText: name }).waitFor();
  return { id, client };
}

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
  const before = asked;
  letGo();
  await page.waitForTimeout(1200);
  assert.ok(asked - before <= 2, `${asked - before} requests after the saves ended`);
  await page.unrouteAll({ behavior: 'wait' });
});
