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
    assert.equal(await page.locator('.preview-name .letter').evaluate((badge) =>
      getComputedStyle(badge).borderBottomColor === getComputedStyle(document.querySelector('.business-dot')).backgroundColor), true, value);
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
  await page.locator('#top').getByText('Maple Studio').waitFor();
  assert.deepEqual(page.errors, []);
});
