// What one person changes, everyone else sees without touching anything.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { PHONE, api, base, open, skip, startApp, stopApp } from './browser.mjs';
import { OTHER_BUSINESS, openApp } from './helpers.mjs';
import { comeBack, go } from './slow.mjs';

before(startApp);
after(stopApp);

test('the mark moves with every change to this business, even one made straight in the database, and with nothing else', async () => {
  const app = await openApp();
  try {
    const mark = async () => (await app.staff.get('/latest')).body.mark;
    let was = await mark();
    const same = async (why) => assert.equal(await mark(), was, why);
    const moved = async (why) => { const now = await mark(); assert.notEqual(now, was, why); was = now; };
    assert.match(was, /^[0-9a-f]{32}$/);
    await same('looking changes nothing');
    const lead = (await app.owner.post('/leads', { name: 'Brand New' })).body;
    await moved('a save in the app');
    await app.db.query("UPDATE leads SET next_step = 'Call' WHERE id = $1", [lead.id]);
    await moved('a change straight in the database');
    await app.db.query('DELETE FROM leads WHERE id = $1', [lead.id]);
    await moved('a row that is gone');
    const older = (await app.owner.post('/leads', { name: 'Written First' })).body;
    await app.owner.post('/leads', { name: 'Written Last' });
    was = await mark();
    await app.db.query('UPDATE leads SET name = name WHERE id = $1', [older.id]);
    await moved('a row that is not the newest');
    await app.db.query("UPDATE team SET name = name WHERE role = 'owner'");
    await same('the team list, which staff may not see');
    await app.db.query(OTHER_BUSINESS);
    await same('another business');
    assert.equal((await app.staff.patch('/clients/other-client', { version: 1, changes: { name: 'Changed' } })).status, 404);
    assert.equal((await app.raw('/api/latest')).status, 401, 'signed out');
    await app.db.query("UPDATE team SET role = 'owner' WHERE role = 'member'");
    assert.notEqual(await mark(), (await app.owner.get('/latest')).body.mark, 'two owners have different marks');
  } finally { await app.close(); }
});

test("a teammate's change shows up by itself, and never in the middle of typing", { skip }, async () => {
  const owner = await open('owner', 'leads', { live: true });
  const staff = await open('staff', 'leads', { live: true });
  await api(owner, 'POST', '/leads', { name: 'Seen By All' });
  await staff.locator('.card', { hasText: 'Seen By All' }).waitFor({ timeout: 9000 });

  await staff.locator('.card .open', { hasText: 'Seen By All' }).click();
  await staff.getByLabel('Where they came from').fill('Half typed');
  await api(owner, 'POST', '/leads', { name: 'Came Later' });
  await staff.waitForTimeout(6500);
  assert.equal(await staff.getByLabel('Where they came from').inputValue(), 'Half typed');
  assert.deepEqual([...owner.errors, ...staff.errors], []);
  await owner.close();
  await staff.close();
});

test('signing out or losing access in another tab clears the open screen', { skip }, async () => {
  for (const [who, heading] of [['out', 'Who are you today?'], ['stranger', 'Not open']]) {
    const page = await open('staff', 'clients', { live: true });
    await page.locator('.clients .row').first().waitFor();
    await page.context().request.get(base + '/made-up-login?as=' + who);
    await page.locator('body > h1, main > h1').filter({ hasText: heading }).waitFor();
    assert.equal(await page.locator('.clients').count(), 0);
    await page.close();
  }
});

test('sign-out hides both the client list and the draft until the same person returns', { skip }, async () => {
  const page = await open('staff', 'leads', { ...PHONE, live: true });
  await go(page, 'clients');
  await page.getByRole('button', { name: 'Add client' }).press('Enter');
  const name = page.locator('#field-name');
  await name.fill('Half typed');
  const login = (who) => page.context().request.get(base + '/made-up-login?as=' + who);
  await login('out');
  await page.getByText('Your sign-in ended', { exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await page.evaluate(() => new Promise((done) => {
    addEventListener('hashchange', () => done(), { once: true });
    history.back();
  }));
  assert.equal(await page.title(), 'Not open');
  await login('owner');
  const retry = page.getByRole('button', { name: 'Try again' });
  await retry.press('Enter');
  await page.getByText(/same person/).waitFor();
  assert.equal(await page.locator('#main, #side, #dialog').filter({ visible: true }).count(), 0);
  await login('staff');
  await retry.press('Enter');
  await name.waitFor();
  assert.match(await page.title(), /^Leads - /);
  assert.equal(await name.inputValue(), 'Half typed');
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('a different person or role covers an owner draft before any reload prompt', { skip }, async () => {
  for (const change of ['person', 'role']) {
    const page = await open('owner', 'clients');
    const prompts = [];
    page.on('dialog', (box) => { prompts.push(box.type()); box.dismiss(); });
    await page.getByRole('button', { name: 'Add client' }).press('Enter');
    await page.locator('#field-name').fill('Owner draft');
    if (change === 'person') {
      for (const who of ['out', 'staff']) await page.context().request.get(base + '/made-up-login?as=' + who);
    } else {
      const me = await api(page, 'GET', '/me');
      await page.route('**/api/me', (route) => route.fulfill({ json: { ...me, role: 'member' } }));
    }
    await comeBack(page);
    await page.locator('.signed-out').waitFor();
    await page.getByRole('button', { name: 'Try again' }).press('Enter');
    await page.getByText(/same person/).waitFor();
    assert.equal(await page.locator('#field-name').isVisible(), false);
    assert.deepEqual(prompts, []);
    await page.close();
  }
});

test('a lost connection or a server error keeps the page open, repeated refusals reload only once', { skip }, async () => {
  const page = await open('staff', 'clients');
  let loads = 0;
  page.on('load', () => loads++);
  for (const status of [0, 500, 403]) {
    await page.route('**/api/latest', (route) => status ? route.fulfill({ status }) : route.abort());
    await page.goto(base + '/?check=' + status + '#clients');
    if (status !== 403) await page.locator('.clients .row').first().waitFor();
  }
  await page.waitForFunction(() => performance.getEntriesByType('navigation')[0].type === 'reload');
  await page.getByRole('button', { name: 'Try again' }).waitFor();
  assert.equal(loads, 4);
  await page.close();
});

const guarded = (page) => page.evaluate(() => !dispatchEvent(new Event('beforeunload', { cancelable: true })));
test('removing the default stage does not count as typing in a blank lead', { skip }, async () => {
  const page = await open('staff', 'leads');
  await page.getByRole('button', { name: 'Add lead' }).press('Enter');
  const stage = page.locator('#field-stage_id');
  const picked = await stage.inputValue();
  const me = await api(page, 'GET', '/me');
  me.stages = me.stages.filter((one) => one.id !== picked);
  await page.route('**/api/me', (route) => route.fulfill({ json: me }));
  await comeBack(page);
  await stage.locator('option[value=""]').waitFor({ state: 'attached' });
  assert.equal(await guarded(page), false);
  await stage.selectOption({ index: 1 });
  assert.equal(await guarded(page), true);
  await page.close();
});

test('Back from a direct meeting link warns before leaving the app', { skip }, async () => {
  const page = await open('staff', 'meetings', PHONE);
  await page.goto(base + '/made-up-login');
  await page.goto(base + '/#meetings');
  await page.getByRole('button', { name: 'Add a meeting' }).press('Enter');
  const title = page.getByLabel('Title', { exact: true });
  await title.fill('Still typing');
  const warning = page.waitForEvent('dialog');
  await page.evaluate(() => history.back());
  const box = await warning;
  assert.equal(box.type(), 'beforeunload');
  await box.dismiss();
  assert.equal(await title.inputValue(), 'Still typing');
  await page.close();
});

test('only unsaved typing warns before leaving, including forms opened over Settings', { skip }, async () => {
  const page = await open('owner', 'clients');
  for (const [screen, add] of [['clients', 'Add client'], ['leads', 'Add lead'], ['todo', 'Add task'],
    ['meetings', 'Add a meeting'], ['month', 'Make a plan'], ['settings/stages', 'Add stage']]) {
    await page.goto(base + '/#' + screen);
    await page.getByRole('button', { name: add, exact: true }).press('Enter');
    const first = page.locator('dialog[open] input').first();
    await first.waitFor();
    assert.equal(await guarded(page), false, screen);
    await first.fill('Half typed');
    assert.equal(await guarded(page), true, screen);
    if (screen === 'todo') await page.locator('dialog button[type=submit]').press('Enter');
    else {
      page.once('dialog', (box) => box.accept());
      await page.keyboard.press('Escape');
    }
    await first.waitFor({ state: 'hidden' });
    assert.equal(await guarded(page), false, screen);
  }
  await page.goto(base + '/#settings/business');
  await page.getByLabel('Business name').fill('A new name');
  assert.equal(await guarded(page), true);
  assert.deepEqual(page.errors, []);
  await page.close();
});
