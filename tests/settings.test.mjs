// Settings: who can read the owner's part, that nothing secret is in it, and that your name opens it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { ROOT } from '../scripts/lib.mjs';
import { connections } from '../src/connections.js';
import { PHONE, open, skip, startApp, stopApp } from './browser.mjs';
import { AUD, OTHER_BUSINESS, openApp } from './helpers.mjs';

before(startApp);
after(stopApp);
const { version } = JSON.parse(readFileSync(`${ROOT}package.json`, 'utf8'));

test('only the owner reads the connections, and only about their own business', async () => {
  const app = await openApp();
  try {
    await app.db.query(OTHER_BUSINESS);
    const zed = await app.as('zed@example.com');
    const was = { copy: 'practice', database: 'This computer', login: 'Cloudflare Access', web_address: 'https://app.example', version, last_full_copy: null, teams: null };
    assert.deepEqual(await app.owner.get('/connections'), { status: 200, body: was });
    await app.owner.post('/export', {});
    const { body } = await app.owner.get('/connections');
    assert.equal(body.last_full_copy.by, 'Olive Owner');
    assert.ok(Date.now() - new Date(body.last_full_copy.at) < 60_000);
    assert.equal((await zed.get('/connections')).body.last_full_copy, null);
    assert.deepEqual(await app.staff.get('/connections'), { status: 403, body: { error: 'Only the owner can do that.' } });
    assert.doesNotMatch(JSON.stringify([body, (await app.staff.get('/me')).body]), new RegExp(`${AUD}|made-up-team|postgres|127\\.0\\.0\\.1`));
  } finally { await app.close(); }
});

test('it names the database company, and no part of the address or a setting is in the answer', async () => {
  const data = { lastFullCopy: async () => null, ownedBy: async (email) => email === 'olive@example.com' };
  const list = { departments: [{ teams: [{}, {}] }, { teams: [{}] }] };
  const ask = (address, status = 200) => connections({ data, address, request: new Request('https://app.example/api/connections'), login: {},
    env: { COPY: 'real', DATABASE_URL: address, TEAM_DOMAIN: 'zz-team', POLICY_AUD: 'zz-aud', TEAMS_FOR: 'olive@example.com', ASSETS: { fetch: async () => Response.json(list, { status }) } } });
  for (const [host, company] of [['zz-host.pooler.supabase.com:5432', 'Supabase'], ['zz-host.neon.tech', 'Neon'], ['zz-host.example.com', null], ['neon.tech.zz-host.com', null]]) {
    const found = await ask(`postgresql://zz-name:zz-word@${host}/zz-data`);
    assert.equal(found.database, company, host);
    assert.equal(found.teams, 3);
    assert.doesNotMatch(JSON.stringify(found), /zz-|olive/);
  }
  const door = await ask({ connectionString: 'postgresql://zz-name:zz-word@zz-host.hyperdrive.local/zz-data' }, 404);
  assert.deepEqual([door.database, door.teams, door.login], ['Supabase', null, null]);
  assert.doesNotMatch(JSON.stringify(door), /zz-|hyperdrive/);
  list.example = true;
  assert.equal((await ask('postgresql://localhost')).teams, null, 'example teams alongside CRM jobs do not mean a vault is connected');
});

test('every link into the guide lands on a real heading', () => {
  const links = [...readFileSync(`${ROOT}public/settings.js`, 'utf8').matchAll(/guide\('([^'#]+)(?:#([^']+))?'/g)];
  assert.ok(links.length >= 6);
  for (const [, page, place] of links) {
    const headings = readFileSync(`${ROOT}${page}`, 'utf8').match(/^#+ .+$/gm).map((line) => line.replace(/^#+ /, '').toLowerCase().replace(/[^\w\s-]/g, '').replaceAll(' ', '-'));
    if (place) assert.ok(headings.includes(place), `${page}#${place}`);
  }
});

test('your name opens Settings: the owner sees connections, staff on a phone see only themselves', { skip }, async () => {
  const page = await open('owner');
  await page.getByRole('link', { name: 'Olive Owner, Settings' }).click();
  await page.getByRole('heading', { name: 'Connections' }).waitFor();
  const login = page.locator('.row', { hasText: 'Login' });
  await login.getByText('Not connected').waitFor();
  assert.match(await login.getByRole('link').getAttribute('href'), /SETUP\.md#5-/);
  assert.match(await page.locator('.row', { hasText: 'Database' }).textContent(), /This computer.*Connected/);
  assert.equal(await page.locator('.person .out').getAttribute('href'), '/made-up-login');
  const phone = await open('staff', 'leads', PHONE);
  const asked = [];
  phone.on('request', (request) => asked.push(request.url()));
  await phone.getByRole('button', { name: 'Open the menu' }).click();
  await phone.getByRole('link', { name: 'Sam Staff, Settings' }).click();
  await phone.getByText('sam@example.com').waitFor();
  assert.equal(await phone.getByRole('heading', { name: 'Connections' }).count(), 0);
  await phone.evaluate(() => { location.hash = '#settings/developer'; });
  await phone.waitForFunction(() => location.hash === '#settings/developer' && document.querySelector('.settings-panel h2')?.textContent === 'You');
  assert.equal(await phone.locator('.settings-menu nav').count(), 0);
  assert.ok(!asked.some((address) => address.includes('/connections')));
  assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.deepEqual([...page.errors, ...phone.errors], []);
});

test('business settings belong to the signed-in owner and reject stale saves', async () => {
  const app = await openApp();
  try {
    await app.db.query(OTHER_BUSINESS);
    const other = await app.as('zed@example.com');
    const was = (await app.owner.get('/me')).body.account;
    const change = { name: 'New Studio', color: 'purple', was };
    assert.equal((await app.raw('/api/business', { method: 'PATCH' })).status, 401);
    assert.equal((await app.staff.patch('/business', change)).status, 403);
    for (const invalid of [{ account_id: 'acct-2' }, { name: ' ' }, { color: 'unknown' }]) {
      assert.equal((await app.owner.patch('/business', { ...change, ...invalid })).status, 400);
    }
    assert.equal((await app.owner.patch('/business', change)).status, 200);
    assert.equal((await app.owner.patch('/business', change)).status, 409);
    assert.deepEqual((await app.staff.get('/me')).body.account, { name: change.name, color: change.color });
    assert.equal((await other.get('/me')).body.account.name, 'Other Studio');
    assert.equal((await app.owner.get('/history')).body.items[0].after.color, 'purple');
    assert.equal((await app.owner.post('/export', {})).body.tables.accounts[0].color, 'purple');
  } finally { await app.close(); }
});

test('settings links work by keyboard, survive reload and stay on the phone screen', { skip }, async () => {
  const page = await open('owner', 'settings', PHONE);
  const nav = page.getByRole('navigation', { name: 'Settings sections' });
  for (const title of ['You', 'Backups', 'Developer', 'Agent teams', 'Lead stages', 'Connections', 'Business']) {
    await nav.getByRole('link', { name: title }).press('Enter');
    await page.getByRole('heading', { name: title, exact: true }).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  await page.getByLabel('Business name').fill('Maple Studio');
  const color = page.getByLabel('Business color');
  for (const value of await color.locator('option').evaluateAll((options) => options.map((option) => option.value))) {
    await color.selectOption(value);
    assert.equal(await page.locator('.preview-name .letter').evaluate((badge) => {
      const probe = document.body.appendChild(document.createElement('i'));
      probe.style.backgroundColor = `color-mix(in srgb, ${getComputedStyle(document.querySelector('.business-dot')).backgroundColor} 72%, black)`;
      const wanted = getComputedStyle(probe).backgroundColor, got = getComputedStyle(badge).backgroundColor;
      probe.remove();
      const [r, g, b] = got.match(/[\d.]+/g).map(Number).map((v) => (v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4));
      return wanted === got && 1.05 / (.2126 * r + .7152 * g + .0722 * b + .05) >= 4.5; // its own color, and a white letter reads on it
    }), true, value);
  }
  await color.selectOption('teal');
  assert.equal(await page.locator('.preview-name strong').innerText(), 'Maple Studio');
  assert.equal(await page.locator('.preview-name .letter').innerText(), 'M');
  assert.notEqual(await page.locator('.settings-name').innerText(), 'Maple Studio');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await page.getByText('Business saved.').waitFor();
  await page.reload();
  assert.equal(await page.getByLabel('Business name').inputValue(), 'Maple Studio');
  assert.equal(await page.getByLabel('Business color').inputValue(), 'teal');
  await page.getByRole('link', { name: 'Back to CRM' }).click();
  await page.locator('#top .names').getByText('Maple Studio').waitFor();
  assert.deepEqual(page.errors, []);
});

test('full copies stay owner-only on every page and filter of History', async () => {
  const app = await openApp();
  try {
    await app.db.query(OTHER_BUSINESS);
    const other = await app.as('zed@example.com');
    const was = (await app.owner.get('/me')).body.account;
    await app.owner.patch('/business', { was, ...was, name: 'Fern Studio' });
    await app.owner.post('/export', {});
    await other.post('/export', {});
    const account = '/history?type=account&id=acct-demo';
    const { items } = (await app.owner.get(account)).body;
    assert.equal(items[0].action, 'exported');
    assert.equal(items[0].actor_name, 'Olive Owner');
    assert.ok(items[0].created_at);
    assert.deepEqual((await app.staff.get(account)).body, { items: [], more: false });
    for (const path of ['/history', '/history?before=' + (Number(items[0].id) + 1)]) {
      const visible = (await app.staff.get(path)).body;
      assert.deepEqual(visible.items.map((row) => row.action), ['changed']);
      assert.equal(visible.more, false);
    }
    assert.deepEqual((await other.get(account)).body.items, []);
    assert.deepEqual((await app.owner.get('/history?type=account&id=acct-2')).body.items, []);
    assert.equal((await app.raw('/api/history')).status, 401);
  } finally { await app.close(); }
});

test('Back asks before discarding a Business draft and Cancel keeps both fields', { skip }, async () => {
  const page = await open('owner', 'settings', PHONE);
  await page.getByRole('link', { name: 'Business' }).press('Enter');
  const name = page.getByLabel('Business name');
  await name.fill('Unsaved Studio');
  const color = page.getByLabel('Business color');
  await color.selectOption('amber');
  const prompts = [];
  page.on('dialog', (box) => {
    prompts.push(box.message());
    return prompts.length === 1 ? box.dismiss() : box.accept();
  });
  await page.goBack();
  await page.waitForURL('**/#settings/business');
  assert.equal(await name.inputValue(), 'Unsaved Studio');
  assert.equal(await color.inputValue(), 'amber');
  await page.goBack();
  await page.getByRole('heading', { name: 'Connections' }).waitFor();
  assert.deepEqual(prompts, Array(2).fill('Close without saving what you typed?'));
  await page.getByRole('link', { name: 'Business' }).press('Enter');
  assert.notEqual(await name.inputValue(), 'Unsaved Studio');
  await color.selectOption('pink');
  await page.getByRole('link', { name: 'You', exact: true }).press('Enter');
  await page.getByRole('heading', { name: 'You' }).waitFor();
  assert.equal(prompts.length, 3);
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

test('Back to CRM remembers the shortcut through Settings links and a reload', { skip }, async () => {
  const page = await open('owner', 'clients/renewing', { viewport: { width: 1440, height: 900 } });
  await page.getByRole('link', { name: 'Olive Owner, Settings' }).press('Enter');
  await page.getByRole('link', { name: 'Business' }).press('Enter');
  await page.getByLabel('Business name').waitFor();
  await page.reload();
  await page.getByRole('link', { name: 'Back to CRM' }).press('Enter');
  await page.getByRole('heading', { name: 'Renewing soon' }).waitFor();
  assert.equal(new URL(page.url()).hash, '#clients/renewing');
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

test('a keyboard save keeps focus on Business and clears the draft warning', { skip }, async () => {
  const page = await open('owner', 'settings/business', { viewport: { width: 1440, height: 900 } });
  page.on('dialog', (box) => { page.errors.push(box.message()); return box.accept(); });
  await page.getByLabel('Business name').fill('  Pine Studio  ');
  const save = page.getByRole('button', { name: 'Save changes' });
  await save.press('Enter');
  await page.getByText('Business saved.').waitFor();
  assert.equal(await save.evaluate((node) => node === document.activeElement), true);
  await page.getByRole('link', { name: 'You', exact: true }).press('Enter');
  await page.getByRole('heading', { name: 'You' }).waitFor();
  assert.deepEqual(page.errors, []);
  await page.context().close();
});
