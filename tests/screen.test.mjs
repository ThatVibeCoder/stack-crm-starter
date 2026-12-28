// Uses the app the way a person does: `npm start` with a fresh database, in the real Chrome or Edge on this computer.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { ROOT, cleanEnv } from '../scripts/lib.mjs';

// Its own port each run, so two copies of this project can be tested at the same time.
const PORT = 20_000 + (process.pid % 20_000);
const folder = mkdtempSync(join(tmpdir(), 'client-board-'));
let browser, server, base, squatter;
for (const channel of ['chrome', 'msedge']) browser ??= await chromium.launch({ channel }).catch(() => undefined);
const skip = browser ? false : 'NOT CHECKED: these need Google Chrome or Microsoft Edge on this computer';

before(async () => {
  if (skip) return;
  // Another app is already on the port, listening on every address. Ours must move over and open itself.
  squatter = createServer((_, response) => response.end('another app'));
  await new Promise((resolve) => squatter.once('error', resolve).listen(PORT, '::', resolve));
  server = spawn(process.execPath, ['scripts/start.mjs'], { cwd: ROOT, env: cleanEnv({ NO_OPEN: '1', PORT: String(PORT), CLIENT_BOARD_STATE: folder }) });
  let output = '';
  base = await new Promise((resolve, reject) => {
    const read = (data) => { output += data; const m = /Ready: (\S+)/.exec(output); if (m) resolve(m[1]); };
    server.stdout.on('data', read);
    server.stderr.on('data', read);
    server.on('exit', () => reject(new Error(`npm start stopped:\n${output}`)));
  });
});
after(async () => {
  await browser?.close();
  squatter?.close();
  if (server) { const gone = new Promise((resolve) => server.once('close', resolve)); server.kill('SIGTERM'); await gone; }
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
});

async function open(who, screen = 'leads', options = {}) {
  const context = await browser.newContext({ viewport: { width: 1360, height: 850 }, ...options });
  context.setDefaultTimeout(8000);
  const page = await context.newPage();
  page.errors = [];
  page.on('pageerror', (error) => page.errors.push(error.message));
  await page.goto(`${base}/made-up-login?as=${who}`);
  await page.goto(`${base}/#${screen}`);
  await page.locator('h1').waitFor();
  return page;
}
const cardIn = (page, stage, name) => page.locator(`.column[data-stage="${stage}"] .card`, { hasText: name });
const settled = (page) => page.waitForFunction(() => !document.querySelector('.card[aria-busy=true]'));
async function drag(page, name, stage) {
  const from = await page.locator('.card', { hasText: name }).boundingBox();
  const to = await page.locator(`.column[data-stage="${stage}"]`).boundingBox();
  await page.mouse.move(from.x + 40, from.y + 20);
  await page.mouse.down();
  await page.mouse.move(from.x + 60, from.y + 30, { steps: 3 });
  await page.mouse.move(to.x + to.width / 2, to.y + 400, { steps: 8 });
  await page.mouse.up();
}

test('nobody gets in without signing in', { skip }, async () => {
  for (const path of ['/', '/app.js', '/index.html', '/example-clients.csv', '/api/clients']) assert.equal((await fetch(base + path)).status, 401, path);
  const page = await (await browser.newContext()).newPage();
  await page.goto(base);
  await page.getByText('Nico Not-On-The-Team').click();
  await page.getByText('is not on this team').waitFor();
});

test('npm start moves over when another app has the port', { skip }, async () => {
  assert.notEqual(new URL(base).port, String(PORT));
  assert.equal(new URL(base).hostname, '127.0.0.1');
  assert.match(await (await fetch(`${base}/made-up-login`)).text(), /Who are you today/);
});

test('drag a card, refresh, and it stays', { skip }, async () => {
  const page = await open('staff');
  await drag(page, 'Gia Romero', 'Proposal');
  await cardIn(page, 'Proposal', 'Gia Romero').waitFor();
  await settled(page);
  assert.equal(await page.locator('dialog[open]').count(), 0, 'dragging must not open the card');
  await page.reload();
  await cardIn(page, 'Proposal', 'Gia Romero').waitFor();
  assert.deepEqual(page.errors, []);
});

test('drag with no internet: it says so and the card goes back', { skip }, async () => {
  const page = await open('staff');
  await page.context().setOffline(true);
  await drag(page, 'Hugo Dale', 'Lost');
  await page.getByText('Hugo Dale went back to Talking').waitFor();
  await cardIn(page, 'Talking', 'Hugo Dale').waitFor();
  await page.context().setOffline(false);
  await page.reload();
  await cardIn(page, 'Talking', 'Hugo Dale').waitFor();
});

test('drag from an old screen: it says so and shows the newer place', { skip }, async () => {
  const [one, two] = [await open('owner'), await open('staff')];
  await cardIn(two, 'Talking', 'Ines Fall').waitFor();
  await drag(one, 'Ines Fall', 'Proposal');
  await cardIn(one, 'Proposal', 'Ines Fall').waitFor();
  await settled(one);
  // Drag at once in the second window, before it has any reason to look for changes.
  await drag(two, 'Ines Fall', 'Lost');
  await two.getByText('Someone else changed this lead').waitFor();
  await cardIn(two, 'Proposal', 'Ines Fall').waitFor();
});

test('edit one client in two windows: the second save warns and keeps what was typed', { skip }, async () => {
  const [one, two] = [await open('owner', 'clients'), await open('staff', 'clients')];
  for (const page of [one, two]) await page.locator('.row', { hasText: 'Ada Lark' }).click();
  await one.getByLabel('Service').fill('From window one');
  await one.getByRole('button', { name: 'Save' }).click();
  await one.getByText('Saved.').waitFor();
  await two.getByLabel('Service').fill('From window two');
  await two.getByRole('button', { name: 'Save' }).click();
  await two.getByText('Service: From window one').waitFor();
  assert.equal(await two.getByLabel('Service').inputValue(), 'From window two');
  await two.getByRole('button', { name: 'Use the saved version' }).click();
  assert.equal(await two.getByLabel('Service').inputValue(), 'From window one');

  // Or keep yours on purpose. The other person's change to a different box stays.
  await one.locator('.row', { hasText: 'Ada Lark' }).click();
  await one.getByLabel('Phone').fill('555-7777');
  await one.getByRole('button', { name: 'Save' }).click();
  await one.locator('dialog[open]').waitFor({ state: 'detached' });
  await two.getByLabel('Service').fill('Kept on purpose');
  await two.getByRole('button', { name: 'Save', exact: true }).click();
  await two.getByRole('button', { name: 'Keep mine and save' }).click();
  await two.getByText('Saved.').waitFor();
  await two.locator('.row', { hasText: 'Ada Lark' }).click();
  assert.deepEqual([await two.getByLabel('Service').inputValue(), await two.getByLabel('Phone').inputValue()], ['Kept on purpose', '555-7777']);
});

test('add, trash and restore a client, and code typed into a name stays text', { skip }, async () => {
  const page = await open('owner', 'clients');
  const name = '<img src=x onerror=alert(1)>';
  page.on('dialog', () => page.errors.push('an alert opened'));
  await page.getByRole('button', { name: 'Add client' }).click();
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByLabel('Staff notes').fill('Keep this note');
  await page.locator('dialog button[type=submit]').click();
  await page.locator('.row', { hasText: name }).click();
  await page.getByRole('button', { name: 'Move to Trash' }).click();
  await page.getByText('is in Trash').waitFor();
  await page.goto(`${base}/#trash`);
  const row = page.locator('.row', { hasText: name });
  await row.getByText('Moved here by Olive Owner').waitFor();
  await row.getByRole('button', { name: 'Restore' }).click();
  await page.getByText('Trash is empty').waitFor();
  await page.goto(`${base}/#clients`);
  await page.locator('.row', { hasText: name }).click();
  assert.equal(await page.getByLabel('Staff notes').inputValue(), 'Keep this note');
  assert.deepEqual(page.errors, []);
});

test('import shows a preview, then adds, and the full copy downloads', { skip }, async () => {
  const page = await open('owner', 'clients');
  const csv = readFileSync(`${ROOT}public/example-clients.csv`);
  for (const expected of ['2 to add', '0 to add']) {
    await page.getByRole('button', { name: 'Import' }).click();
    await page.getByLabel('CSV file').setInputFiles({ name: 'people.csv', mimeType: 'text/csv', buffer: csv });
    await page.getByText(expected).waitFor();
    if (expected === '2 to add') { await page.getByRole('button', { name: 'Add 2 clients' }).click(); await page.getByText('Added 2 clients.').waitFor(); } else await page.getByRole('button', { name: 'Close' }).click();
  }
  await page.getByRole('button', { name: 'Export' }).click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Full copy' }).click()]);
  const copy = JSON.parse(readFileSync(await download.path(), 'utf8'));
  assert.ok(copy.tables.clients.some((c) => c.name === 'Wren Adler'));
});

test('import reads accents from an older Windows file, and refuses a damaged one', { skip }, async () => {
  const page = await open('owner', 'clients');
  await page.getByRole('button', { name: 'Import' }).click();
  const choose = (buffer) => page.getByLabel('CSV file').setInputFiles({ name: 'people.csv', mimeType: 'text/csv', buffer });
  await choose(Buffer.from('Name,Email\r\nRen\u00e9e No\u00ebl,renee@example.com\r\n', 'latin1'));
  await page.getByRole('cell', { name: 'Ren\u00e9e No\u00ebl' }).waitFor();
  await page.getByText('older way of saving accents').waitFor();
  await choose(Buffer.from('Name,Email\r\nRen\u00e9e,renee@example.com\r\n', 'utf8'));
  await page.getByRole('cell', { name: 'Ren\u00e9e', exact: true }).waitFor();
  await choose(Buffer.from('Name,Email\r\nRen\ufffde,renee@example.com\r\n', 'utf8'));
  await page.getByText("can't be read safely").waitFor();
  assert.equal(await page.getByRole('button', { name: /^Add \d/ }).count(), 0);
});

test('back to Won with the client in Trash: it offers to restore them', { skip }, async () => {
  const page = await open('owner');
  const api = (method, path, body) => page.evaluate(async ([m, p, b]) => (await fetch(`/api${p}`, { method: m, headers: { 'x-client-board': '1' }, body: b && JSON.stringify(b) })).json(), [method, path, body]);
  const lead = await api('POST', '/leads', { name: 'Pia Trashed', email: 'pia@example.com', stage: 'Lost' });
  const won = await api('PATCH', `/leads/${lead.id}`, { version: 1, changes: { stage: 'Won' } });
  await api('POST', `/clients/${won.client_id}/trash`, { version: 1 });
  await api('PATCH', `/leads/${lead.id}`, { version: 2, changes: { stage: 'Lost' } });
  await page.reload();
  await cardIn(page, 'Lost', 'Pia Trashed').waitFor();
  await drag(page, 'Pia Trashed', 'Won');
  await page.getByText('client record for Pia Trashed is in Trash').waitFor();
  await page.getByRole('button', { name: 'Restore client' }).click();
  await page.getByText('is back on the client list').waitFor();
  assert.ok((await api('GET', '/clients')).some((c) => c.name === 'Pia Trashed'));
});

test('staff do not see owner buttons', { skip }, async () => {
  const page = await open('staff', 'clients');
  await page.locator('.row').first().waitFor();
  for (const name of ['Import', 'Export']) assert.equal(await page.getByRole('button', { name }).count(), 0);
  assert.equal(await page.getByRole('link', { name: 'Team' }).count(), 0);
});

test('on a phone: drag by the dots with a finger, and nothing runs off the side', { skip }, async () => {
  const page = await open('staff', 'leads', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const touch = await page.context().newCDPSession(page);
  const send = (type, x, y) => touch.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  const grip = await page.locator('.card', { hasText: 'Finn Abbott' }).locator('.grip').boundingBox();
  let [x, y] = [grip.x + grip.width / 2, grip.y + grip.height / 2];
  await send('touchStart', x, y);
  for (; x < 375; x += 8) await send('touchMove', x, y);
  await send('touchMove', 375, y); // hold at the edge until the board has scrolled to a column that started off screen
  await page.waitForFunction(() => document.querySelector('.column.over')?.dataset.stage === 'Proposal');
  await send('touchEnd');
  await cardIn(page, 'Proposal', 'Finn Abbott').waitFor();
  await settled(page);
  await page.reload();
  await cardIn(page, 'Proposal', 'Finn Abbott').waitFor();
  for (const screen of ['leads', 'clients', 'trash', 'history']) {
    await page.goto(`${base}/#${screen}`);
    await page.locator(`.screen.${screen} h1`).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${screen} is too wide`);
  }
  await page.goto(`${base}/#clients`);
  await page.locator('.row', { hasText: 'Ben Moss' }).click();
  await page.waitForTimeout(300);
  const save = await page.getByRole('button', { name: 'Save', exact: true }).boundingBox();
  assert.ok(save.y + save.height <= 844, 'Save is on screen without scrolling');
});
