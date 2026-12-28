// The menu, its shortcuts and Find, used the way a person would.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import { ROOT, cleanEnv } from '../scripts/lib.mjs';

const folder = mkdtempSync(join(tmpdir(), 'client-board-'));
let browser, server, base;
for (const channel of ['chrome', 'msedge']) browser ??= await chromium.launch({ channel }).catch(() => undefined);
const skip = browser ? false : 'NOT CHECKED: these need Google Chrome or Microsoft Edge on this computer';
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };

before(async () => {
  if (skip) return;
  server = spawn(process.execPath, ['scripts/start.mjs'], { cwd: ROOT, env: cleanEnv({ NO_OPEN: '1', PORT: '8970', CLIENT_BOARD_STATE: folder }) });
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
  if (server) { const gone = new Promise((resolve) => server.once('close', resolve)); server.kill('SIGTERM'); await gone; }
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
});

async function open(who, address = 'leads', options = {}) {
  const context = await browser.newContext({ viewport: { width: 1360, height: 850 }, ...options });
  context.setDefaultTimeout(8000);
  const page = await context.newPage();
  page.errors = [];
  page.on('pageerror', (error) => page.errors.push(error.message));
  await page.goto(`${base}/made-up-login?as=${who}`);
  await page.goto(`${base}/#${address}`);
  await page.locator('h1').waitFor();
  return page;
}
const api = (page, method, path, body) => page.evaluate(async ([m, p, b]) => (await fetch(`/api${p}`, { method: m, headers: { 'x-client-board': '1' }, body: b && JSON.stringify(b) })).json(), [method, path, body]);
const day = (count) => { const d = new Date(); d.setDate(d.getDate() + count); return d.toLocaleDateString('en-CA'); };
const count = (page, key, value) => page.locator(`nav a[data-count="${key}"] b`, { hasText: new RegExp(`^${value}$`) }).waitFor();
const names = (page) => page.locator('.card strong, .list .row strong').allTextContents().then((all) => all.sort());

test('shortcuts: the counts match the lists, and late, soon and closed land in the right place', { skip }, async () => {
  const page = await open('owner');
  // Set every date here, so this passes on any day of the year.
  for (const lead of await api(page, 'GET', '/leads')) await api(page, 'PATCH', `/leads/${lead.id}`, { version: lead.version, changes: { next_step: 'Later', next_step_date: day(90) } });
  for (const [name, extra] of Object.entries({
    'Late Lead': { next_step_date: day(-3) }, 'Week Lead': { next_step_date: day(7) }, 'Eight Lead': { next_step_date: day(8) },
    'Blank Lead': {}, 'Words Lead': { next_step: 'Call' }, 'Lost Lead': { stage: 'Lost', next_step_date: day(1) },
  })) await api(page, 'POST', '/leads', { name, ...extra });
  await page.reload();
  await count(page, 'leads/due', 2);
  await count(page, 'leads/no-next-step', 1);
  await page.getByRole('link', { name: /^Due soon/ }).click();
  await page.getByRole('heading', { name: 'Due soon' }).waitFor();
  assert.deepEqual(await names(page), ['Late Lead', 'Week Lead']);
  await page.reload();
  await page.getByRole('heading', { name: 'Due soon' }).waitFor();
  assert.deepEqual(await names(page), ['Late Lead', 'Week Lead'], 'a refresh keeps the shortcut');
  await page.getByRole('link', { name: 'Show all leads' }).click();
  await page.locator('.card', { hasText: 'Eight Lead' }).waitFor();
  await page.goBack();
  await page.getByRole('heading', { name: 'Due soon' }).waitFor();
  assert.deepEqual(page.errors, []);
});

test('client shortcuts, the status box and the address stay in step', { skip }, async () => {
  const page = await open('staff', 'clients');
  await page.getByLabel('Search clients').fill('nobody at all');
  await page.getByText('No client matches that.').waitFor();
  await page.getByRole('link', { name: /^Paused/ }).click();
  await page.getByRole('heading', { name: 'Paused clients' }).waitFor();
  assert.deepEqual(await names(page), ['Cleo Park'], 'a leftover search must not hide who the count promised');
  assert.equal(await page.getByLabel('Status').inputValue(), 'paused');
  await page.getByLabel('Status').selectOption('Past');
  await page.getByRole('heading', { name: 'Past clients' }).waitFor();
  assert.deepEqual(await names(page), ['Elle Quinn']);
  assert.match(await page.locator('nav a[aria-current=page]').textContent(), /^Past/);
  await page.goto(`${base}/#clients/constructor`);
  await page.getByRole('heading', { name: 'Clients', exact: true }).waitFor();
  assert.equal(new URL(page.url()).hash, '#clients');
});

test('drag inside a shortcut: a click-sized drop changes nothing, and a closed lead says where it went', { skip }, async () => {
  const page = await open('owner');
  const lead = await api(page, 'POST', '/leads', { name: 'Drag Me', stage: 'Proposal', next_step_date: day(2) });
  await api(page, 'POST', '/leads', { name: 'Hidden After', stage: 'Proposal', next_step_date: day(50) });
  await page.goto(`${base}/#leads/due`);
  const card = page.locator('.card', { hasText: 'Drag Me' });
  await card.waitFor();
  const box = await card.boundingBox();
  await page.mouse.move(box.x + 40, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + 55, box.y + 24, { steps: 4 });
  await page.mouse.up();
  await page.waitForTimeout(400);
  assert.equal((await api(page, 'GET', '/leads')).find((l) => l.id === lead.id).position, lead.position);
  const lost = await page.locator('.column[data-stage="Lost"]').boundingBox();
  await page.mouse.move(box.x + 40, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(lost.x + lost.width / 2, lost.y + 200, { steps: 8 });
  await page.mouse.up();
  await page.getByText('Drag Me is in Lost now.').waitFor();
  assert.equal(await card.count(), 0);
});

test('Find opens with a slash, searches both lists, and opens the person', { skip }, async () => {
  const page = await open('staff', 'history');
  await page.keyboard.press('/');
  const box = page.getByRole('combobox', { name: 'Find anyone' });
  await box.fill('dev hart');
  await page.getByRole('option').nth(1).waitFor();
  assert.deepEqual(await page.locator('.kind').allTextContents(), ['Client, Active', 'Lead, Won']);
  await box.fill('5550101');
  await page.getByRole('option', { name: /Ada Lark/ }).waitFor();
  await box.fill('nobody like this');
  await page.getByText('Nobody matches that.').waitFor();
  await box.fill('moss');
  await page.getByRole('option', { name: /Ben Moss/ }).waitFor();
  await page.keyboard.press('Enter');
  await page.getByRole('heading', { name: 'Ben Moss' }).waitFor();
  await page.getByLabel('Phone').fill('1/2');
  assert.equal(await page.getByLabel('Phone').inputValue(), '1/2', 'a slash while typing is only a slash');
  assert.deepEqual(page.errors, []);
});

test('add from the menu on any screen, and the count goes up', { skip }, async () => {
  const page = await open('staff', 'trash');
  const now = (await api(page, 'GET', '/clients')).length;
  await count(page, 'clients', now);
  await page.getByRole('button', { name: 'Add someone' }).click();
  await page.getByRole('button', { name: 'New client' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Menu Made');
  await page.locator('dialog button[type=submit]').click();
  await page.getByText('Saved.').waitFor();
  await count(page, 'clients', now + 1);
});

test('the menu folds, stays folded after a refresh, and every link still has a name', { skip }, async () => {
  const page = await open('owner');
  await page.getByRole('button', { name: 'Fold the menu' }).click();
  await page.reload();
  await page.getByRole('button', { name: 'Open the menu' }).waitFor();
  assert.equal((await page.locator('#side').boundingBox()).width, 68);
  await page.getByRole('link', { name: 'Clients' }).click();
  await page.getByRole('heading', { name: 'Clients' }).waitFor();
  await page.getByRole('button', { name: 'Open the menu' }).click();
  assert.equal((await page.locator('#side').boundingBox()).width, 250);
});

test('on a phone: the menu slides in, closes three ways, and every screen fits', { skip }, async () => {
  const page = await open('owner', 'leads', PHONE);
  const opener = page.getByRole('button', { name: 'Open the menu' });
  const side = page.locator('#side');
  assert.equal(await side.isVisible(), false);
  await opener.click();
  await side.waitFor();
  await page.keyboard.press('Escape');
  await side.waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => document.activeElement.id), 'open-menu');
  await opener.click();
  await page.waitForTimeout(300);
  await page.touchscreen.tap(370, 400);
  await side.waitFor({ state: 'hidden' });
  await opener.click();
  await page.getByRole('link', { name: /^Paused/ }).click();
  await page.getByRole('heading', { name: 'Paused clients' }).waitFor();
  await side.waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => document.getElementById('main').inert), false);
  for (const screen of ['leads', 'leads/due', 'clients', 'clients/renewing', 'team', 'trash', 'history']) {
    await page.goto(`${base}/#${screen}`);
    await page.locator('h1').waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${screen} is too wide`);
  }
  assert.deepEqual(page.errors, []);
});

const focused = (page) => page.evaluate(() => document.activeElement.id || document.activeElement.className || document.activeElement.tagName);
const comeBack = (page) => page.evaluate(() => dispatchEvent(new Event('focus')));

test('Find fits on screen with many matches, ignores accents, and one Escape closes it', { skip }, async () => {
  const page = await open('owner', 'team');
  for (let i = 0; i < 14; i++) await api(page, 'POST', '/leads', { name: `Ren\u00e9e Many ${i}`, next_step_date: day(80) });
  for (const [width, height] of [[1440, 900], [1440, 500], [390, 844], [320, 568]]) {
    await page.setViewportSize({ width, height });
    await page.keyboard.press('/');
    await page.getByRole('combobox', { name: 'Find anyone' }).fill('renee');
    await page.getByText('2 more. Keep typing to narrow it down.').waitFor();
    const box = await page.locator('.find-box').boundingBox();
    assert.ok(box.y >= 0 && box.y + box.height <= height, `${width}x${height}: the box ends at ${box.y + box.height}`);
    await page.locator('.found-note').scrollIntoViewIfNeeded();
    const note = await page.locator('.found-note').boundingBox();
    assert.ok(note.y + note.height <= height, `${width}x${height}: the last line can be reached`);
    await page.keyboard.press('Escape');
    await page.locator('.find-box').waitFor({ state: 'detached' });
  }
});

test('on a phone, focus always lands somewhere you can see', { skip }, async () => {
  const page = await open('owner', 'leads', PHONE);
  const opener = page.getByRole('button', { name: 'Open the menu' });
  await opener.focus();
  await page.keyboard.press('Enter');
  assert.equal(await focused(page), 'find');
  await page.keyboard.press('Enter');
  await page.getByRole('combobox', { name: 'Find anyone' }).waitFor();
  await page.keyboard.press('Escape');
  await page.locator('.find-box').waitFor({ state: 'detached' });
  assert.equal(await focused(page), 'open-menu', 'after Find');
  await opener.click();
  await page.getByRole('button', { name: 'Add someone' }).click();
  await page.getByRole('button', { name: 'New lead' }).click();
  await page.locator('dialog[open]').getByRole('button', { name: 'Close' }).click();
  assert.equal(await focused(page), 'open-menu', 'after the add form');
  await opener.click();
  await page.getByRole('link', { name: 'History' }).click();
  await page.getByRole('heading', { name: 'History' }).waitFor();
  assert.equal(await focused(page), 'main', 'after picking a screen');
});

test('coming back to the window: the count and the client list agree, and the search stays', { skip }, async () => {
  const page = await open('owner', 'clients/paused');
  await page.getByLabel('Search clients').fill('window');
  await api(page, 'POST', '/clients', { name: 'Other Window', status: 'Paused' });
  await comeBack(page);
  await page.locator('.row', { hasText: 'Other Window' }).waitFor();
  assert.equal(await page.getByLabel('Search clients').inputValue(), 'window');
  const shown = (await page.locator('.heading p').textContent()).match(/\d+/)[0];
  await count(page, 'clients/paused', shown);
});

test('letting go of a card over the menu puts it back', { skip }, async () => {
  const page = await open('owner');
  const lead = await api(page, 'POST', '/leads', { name: 'Put Me Back', stage: 'Lost' });
  await page.reload();
  const card = page.locator('.card', { hasText: 'Put Me Back' });
  await card.scrollIntoViewIfNeeded();
  const from = await card.boundingBox();
  const trash = await page.getByRole('link', { name: 'Trash' }).boundingBox();
  await page.mouse.move(from.x + 40, from.y + 20);
  await page.mouse.down();
  await page.mouse.move(trash.x + 50, trash.y + 10, { steps: 12 });
  assert.equal(await page.locator('.slot').count(), 0, 'it must not promise a place');
  await page.mouse.up();
  await page.waitForTimeout(300);
  const now = (await api(page, 'GET', '/leads')).find((l) => l.id === lead.id);
  assert.deepEqual([now.stage, now.version], ['Lost', lead.version]);
  assert.equal(new URL(page.url()).hash, '#leads');
});

test('folded, inside a shortcut, the menu still shows where you are', { skip }, async () => {
  const page = await open('owner', 'leads/due');
  await page.getByRole('button', { name: 'Fold the menu' }).click();
  const color = (name) => page.locator(`nav a.place[href="#${name}"]`).evaluate((a) => [a.getAttribute('aria-current'), getComputedStyle(a).backgroundColor]);
  const [here, other] = [await color('leads'), await color('clients')];
  assert.equal(here[0], 'true');
  assert.notEqual(here[1], other[1]);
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
