// Screens refresh while people use them. Nothing they are doing may be lost.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { api, base, open, skip, startApp, stopApp } from './browser.mjs';

before(startApp);
after(stopApp);
const comeBack = (page) => page.evaluate(() => dispatchEvent(new Event('focus')));

test('coming back to the window: the client list is current, and the search stays', { skip }, async () => {
  const page = await open('owner', 'clients/paused');
  await page.getByLabel('Search clients').fill('window');
  await api(page, 'POST', '/clients', { name: 'Other Window', status: 'Paused' });
  await comeBack(page);
  await page.locator('.row', { hasText: 'Other Window' }).waitFor();
  assert.equal(await page.getByLabel('Search clients').inputValue(), 'window');
  const shown = (await page.locator('.heading p').textContent()).match(/\d+/)[0];
  assert.equal(Number(shown), (await api(page, 'GET', '/clients')).filter((client) => client.status === 'Paused').length);
});

test('saving from the menu keeps your place, and says when someone does not fit the shortcut', { skip }, async () => {
  const page = await open('owner', 'clients');
  for (let i = 0; i < 25; i++) await api(page, 'POST', '/clients', { name: `Long List ${i}` });
  await page.reload();
  await page.locator('.row', { hasText: 'Long List 24' }).waitFor();
  await page.evaluate(() => scrollTo(0, 600));
  const add = async (name) => {
    await page.getByRole('button', { name: 'Add someone' }).click();
    await page.getByRole('button', { name: 'New client' }).click();
    await page.getByLabel('Name', { exact: true }).fill(name);
    await page.locator('dialog button[type=submit]').click();
  };
  await add('Zed Placeholder');
  await page.locator('.row', { hasText: 'Zed Placeholder' }).waitFor();
  assert.equal(await page.evaluate(() => scrollY), 600);
  await page.goto(`${base}/#clients/paused`);
  await page.getByRole('heading', { name: 'Paused clients' }).waitFor();
  await add('Not Paused');
  await page.getByText("Saved. Not Paused doesn't fit Paused, so look in all clients.").waitFor();
});

test('when a save works but the screen cannot update, it says the save worked', { skip }, async () => {
  const page = await open('owner', 'clients');
  await page.getByRole('button', { name: 'Add client' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Saved Once');
  await page.route('**/api/clients', (route) => (route.request().method() === 'GET' ? route.abort() : route.continue()));
  await page.locator('dialog button[type=submit]').click();
  await page.getByText('It is saved, but').waitFor();
  await page.unroute('**/api/clients');
  assert.equal((await api(page, 'GET', '/clients')).filter((c) => c.name === 'Saved Once').length, 1);
});

test('a click that lands while the screen refreshes still counts', { skip }, async () => {
  const page = await open('owner', 'clients');
  for (const [screen, table, target] of [['clients', 'clients', '.row'], ['clients', 'clients', '.heading button.main'], ['leads', 'leads', '.card .open'], ['leads', 'leads', '.heading button.main']]) {
    await page.goto(`${base}/#${screen}`);
    await page.locator(`.screen.${screen} ${target}`).first().waitFor();
    const name = `Mid Click ${screen} ${target.length}`;
    await api(page, 'POST', `/${table}`, { name });
    const box = await page.locator(target).first().boundingBox();
    await page.mouse.move(box.x + 20, box.y + 15);
    await page.mouse.down();
    await Promise.all([page.waitForResponse(`**/api/${table}`), comeBack(page)]);
    await page.waitForTimeout(200);
    await page.mouse.up();
    const row = target === '.row'; // a client opens on their own page, everything else in a dialog
    await page.locator(row ? '.screen.client h1' : 'dialog[open]').waitFor();
    if (row) await page.goBack();
    await page.locator(`.screen.${screen}`).getByText(name, { exact: true }).waitFor(); // and the refresh still arrives
    if (!row) await page.locator('dialog[open]').getByRole('button', { name: 'Close' }).click();
  }
  assert.deepEqual(page.errors, []);
});

test('the keyboard stays on the same button or person when the screen refreshes', { skip }, async () => {
  const page = await open('owner', 'clients');
  const words = () => page.evaluate(() => document.activeElement.textContent);
  await page.getByRole('button', { name: 'Add client' }).focus();
  await api(page, 'POST', '/clients', { name: 'Focus One' });
  await comeBack(page);
  await page.locator('.row', { hasText: 'Focus One' }).waitFor();
  assert.equal(await words(), 'Add client');
  await page.keyboard.press('Enter');
  await page.getByLabel('Name', { exact: true }).fill('Focus Two');
  await page.keyboard.press('Enter');
  await page.locator('.row', { hasText: 'Focus Two' }).waitFor();
  assert.equal(await words(), 'Add client');
  await page.locator('.row', { hasText: 'Focus Two' }).focus();
  await api(page, 'POST', '/clients', { name: 'Focus Three' });
  await comeBack(page);
  await page.locator('.row', { hasText: 'Focus Three' }).waitFor();
  assert.match(await words(), /^Focus Two/);
});

test('two quick presses: the first one ending does not lose the second', { skip }, async () => {
  const page = await open('owner', 'clients');
  await page.locator('.row').first().waitFor();
  await api(page, 'POST', '/clients', { name: 'Quick Press' });
  // Press, let go, press again within a few hundredths of a second, with the refresh arriving during the second press.
  const same = await page.evaluate(async () => {
    const button = document.querySelector('.heading button.main');
    const send = (type) => button.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: 'mouse', buttons: type === 'pointerdown' ? 1 : 0 }));
    const wait = (ms) => new Promise((go) => setTimeout(go, ms));
    send('pointerdown'); send('pointerup');
    await wait(10);
    send('pointerdown');
    dispatchEvent(new Event('focus'));
    await wait(500);
    const still = button.isConnected;
    send('pointerup');
    return still;
  });
  assert.equal(same, true, 'the button was swapped while it was held down');
  await page.locator('.row', { hasText: 'Quick Press' }).waitFor();
});

test('save someone and open them again at once: the new details show, even if the refresh is slow', { skip }, async () => {
  const page = await open('owner', 'clients');
  for (const [screen, table, label, target] of [['clients', 'clients', 'Phone', '.row'], ['leads', 'leads', 'Next step', '.card .open']]) {
    const name = `Again ${screen}`;
    await api(page, 'POST', `/${table}`, { name });
    await page.goto(`${base}/#history`);
    await page.goto(`${base}/#${screen}`);
    const reopen = async () => { // a client's form is on their own page, a lead's is on the board
      if (table === 'clients') await page.getByRole('button', { name: 'Edit', exact: true }).click(); else await page.locator(target, { hasText: name }).click();
    };
    if (table === 'clients') await page.locator(target, { hasText: name }).click();
    await reopen();
    await page.getByLabel(label, { exact: true }).fill('555-0199');
    await page.route(`**/api/${table}`, async (route) => { await new Promise((go) => setTimeout(go, 1500)); await route.continue(); });
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.locator('dialog[open]').waitFor({ state: 'detached' });
    await reopen();
    assert.equal(await page.getByLabel(label, { exact: true }).inputValue(), '555-0199');
    await page.locator('dialog[open]').getByRole('button', { name: 'Close' }).click();
    await page.unrouteAll({ behavior: 'wait' });
  }
  assert.deepEqual(page.errors, []);
});

// Asks for the list now, but hands over those answers only when told to. Later ones come straight through.
// Coming back to the window asks for the screen's list again.
async function holdNextList(page, table) {
  let letGo, got, asked = 0;
  const until = new Promise((go) => { letGo = go; });
  const ready = new Promise((go) => { got = go; });
  await page.route(`**/api/${table}`, async (route) => {
    if (route.request().method() !== 'GET' || ++asked > 1) { await route.fallback(); return; }
    const response = await route.fetch();
    got();
    await until;
    await route.fulfill({ response });
  });
  await comeBack(page);
  await ready;
  return { letGo: async () => { letGo(); await page.unrouteAll({ behavior: 'wait' }); await page.waitForTimeout(400); } };
}

test('a list asked for before a drag cannot put the card back when it arrives late', { skip }, async () => {
  const page = await open('owner');
  const lead = await api(page, 'POST', '/leads', { name: 'Late Answer', stage_id: 'stage-lost' });
  await page.reload();
  const card = page.locator('.card', { hasText: 'Late Answer' });
  const inProposal = page.locator('.column[aria-label="Proposal"] .card', { hasText: 'Late Answer' });
  await card.scrollIntoViewIfNeeded();
  const from = await card.boundingBox();
  const to = await page.locator('.column[aria-label="Proposal"]').boundingBox();
  const held = await holdNextList(page, 'leads');
  await page.mouse.move(from.x + 40, from.y + 20);
  await page.mouse.down();
  await page.mouse.move(to.x + 60, from.y + 20, { steps: 8 });
  const saved = page.waitForResponse((r) => r.request().method() === 'PATCH');
  await page.mouse.up();
  await saved;
  await inProposal.waitFor();
  await held.letGo();
  assert.equal(await inProposal.count(), 1, 'the card jumped back');
  assert.equal((await api(page, 'GET', '/leads')).find((l) => l.id === lead.id).stage_id, 'stage-proposal');
});

test('a list asked for before a save cannot bring the old details back', { skip }, async () => {
  const page = await open('owner', 'clients');
  for (const [screen, table, target] of [['leads', 'leads', '.card .open'], ['client', 'clients', 'h1']]) {
    const { id } = await api(page, 'POST', `/${table}`, { name: `Before ${screen}` });
    await page.goto(`${base}/#history`);
    await page.goto(`${base}/#${table === 'clients' ? `client/${id}` : screen}`);
    await page.locator(target, { hasText: `Before ${screen}` }).waitFor();
    const held = await holdNextList(page, table);
    if (table === 'clients') await page.getByRole('button', { name: 'Edit', exact: true }).click(); else await page.locator(target, { hasText: `Before ${screen}` }).click();
    await page.getByLabel('Name', { exact: true }).fill(`After ${screen}`);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.locator(target, { hasText: `After ${screen}` }).waitFor();
    await held.letGo();
    assert.equal(await page.locator(target, { hasText: `After ${screen}` }).count(), 1);
    assert.equal(await page.locator(target, { hasText: `Before ${screen}` }).count(), 0);
  }
  assert.deepEqual(page.errors, []);
});

test('going to Clients with the question open, then restoring the client: they are on the list, and the question is gone', { skip }, async () => {
  const page = await open('owner', 'leads');
  let lead = await api(page, 'POST', '/leads', { name: 'Wyn Back', email: 'wyn@example.com' });
  lead = await api(page, 'PATCH', `/leads/${lead.id}`, { version: lead.version, changes: { stage_id: 'stage-won' } });
  const client = (await api(page, 'GET', '/clients')).find((one) => one.name === 'Wyn Back');
  await api(page, 'POST', `/clients/${client.id}/trash`, { version: client.version });
  await api(page, 'PATCH', `/leads/${lead.id}`, { version: lead.version, changes: { stage_id: 'stage-talking' } });
  await page.reload();
  await page.locator('.card .open', { hasText: 'Wyn Back' }).click();
  await page.getByLabel('Stage').selectOption('Won');
  // They go to Clients while the question is still open.
  await page.locator('dialog button[type=submit]').click();
  await page.getByText('Bring this client back?').waitFor();
  await page.evaluate(() => { location.hash = 'clients'; });
  await page.locator('.row').first().waitFor();
  await page.getByRole('button', { name: 'Restore client' }).click();
  await page.locator('.row', { hasText: 'Wyn Back' }).waitFor({ timeout: 3000 });
  assert.equal(await page.locator('dialog[open]').count(), 0);
});
