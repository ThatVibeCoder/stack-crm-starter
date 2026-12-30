// The menu, its shortcuts and Find, used the way a person would.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { PHONE, api, base, day, open, skip, startApp, stopApp } from './browser.mjs';

before(startApp);
after(stopApp);
const names = (page) => page.locator('.card strong, .list .row strong').allTextContents().then((all) => all.sort());
// Closed, the menu is a strip of icons. Its width says which it is.
const wide = (page, width) => page.waitForFunction((w) => document.getElementById('side').getBoundingClientRect().width === w, width);
const width = (page) => page.locator('#side').evaluate((side) => side.getBoundingClientRect().width);
const [STRIP, OPEN] = [64, 252];
const focused = (page) => page.evaluate(() => document.activeElement.id || document.activeElement.className || document.activeElement.tagName);

test('shortcuts: late, soon and closed land in the right place', { skip }, async () => {
  const page = await open('owner');
  // Set every date here, so this passes on any day of the year.
  for (const lead of await api(page, 'GET', '/leads')) await api(page, 'PATCH', `/leads/${lead.id}`, { version: lead.version, changes: { next_step: 'Later', next_step_date: day(90) } });
  for (const [name, extra] of Object.entries({
    'Late Lead': { next_step_date: day(-3) }, 'Week Lead': { next_step_date: day(7) }, 'Eight Lead': { next_step_date: day(8) },
    'Blank Lead': {}, 'Words Lead': { next_step: 'Call' }, 'Lost Lead': { stage_id: 'stage-lost', next_step_date: day(1) },
  })) await api(page, 'POST', '/leads', { name, ...extra });
  await page.reload();
  assert.equal(await page.locator('nav b').count(), 0, 'no numbers in the menu');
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
  const lead = await api(page, 'POST', '/leads', { name: 'Drag Me', stage_id: 'stage-proposal', next_step_date: day(2) });
  await api(page, 'POST', '/leads', { name: 'Hidden After', stage_id: 'stage-proposal', next_step_date: day(50) });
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
  const lost = await page.locator('.column[aria-label="Lost"]').boundingBox();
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
  await page.getByRole('heading', { name: 'Ben Moss', level: 1 }).waitFor();
  assert.match(page.url(), /#client\/client-2$/);
  await page.getByRole('button', { name: 'Edit' }).click();
  await page.getByLabel('Phone').fill('1/2');
  assert.equal(await page.getByLabel('Phone').inputValue(), '1/2', 'a slash while typing is only a slash');
  assert.deepEqual(page.errors, []);
});

test('add from the menu on any screen', { skip }, async () => {
  const page = await open('staff', 'trash');
  const now = (await api(page, 'GET', '/clients')).length;
  await page.getByRole('button', { name: 'Add someone' }).click();
  await page.getByRole('button', { name: 'New client' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Menu Made');
  await page.locator('dialog button[type=submit]').click();
  await page.getByText('Saved.').waitFor();
  assert.equal((await api(page, 'GET', '/clients')).length, now + 1);
});

test('the menu closes to its icons, stays closed after a refresh, and opens again', { skip }, async () => {
  const page = await open('owner');
  const close = page.getByRole('button', { name: 'Close the menu' });
  const show = page.getByRole('button', { name: 'Open the menu' });
  await close.click();
  await wide(page, STRIP);
  assert.equal(await focused(page), 'show-menu');
  await page.reload();
  await show.waitFor();
  assert.equal(await width(page), STRIP);
  for (const screen of ['dashboard', 'leads', 'clients', 'month', 'todo', 'meetings', 'agents', 'history', 'team', 'trash']) {
    await page.goto(`${base}/#${screen}`);
    await page.locator(`.screen.${screen} h1`).waitFor();
    assert.ok((await page.locator('h1').boundingBox()).x > STRIP, `${screen}: the icons cover the title`);
    assert.equal(await page.locator('nav a[aria-current] .icon').first().isVisible(), true, `${screen}: its icon shows where you are`);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${screen} is too wide`);
  }
  await page.goto(`${base}/#settings`);
  await page.locator('.settings-menu').waitFor();
  assert.equal(await show.isVisible(), false, 'Settings has its own menu');
  await page.goto(`${base}/#clients`);
  await show.click();
  await page.waitForFunction(() => { const box = document.getElementById('side').getBoundingClientRect(); return box.left === 12 && box.width === 252; });
  assert.equal(await focused(page), 'fold');
  await page.keyboard.press('[');
  await wide(page, STRIP);
  await page.keyboard.press('[');
  await wide(page, OPEN);
  await page.getByRole('button', { name: 'Add someone' }).click();
  await page.keyboard.press('[');
  await wide(page, STRIP);
  await show.click();
  assert.equal(await page.locator('#add-menu').isVisible(), false, 'an open list closes with the menu');
  await wide(page, OPEN);
  await page.getByLabel('Search clients').press('[');
  await page.waitForTimeout(300);
  assert.equal(await width(page), OPEN, 'a bracket while typing is only a bracket');
  assert.deepEqual(page.errors, []);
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

test('letting go of a card over the menu puts it back', { skip }, async () => {
  const page = await open('owner');
  const lead = await api(page, 'POST', '/leads', { name: 'Put Me Back', stage_id: 'stage-lost' });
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
  assert.deepEqual([now.stage_id, now.version], ['stage-lost', lead.version]);
  assert.equal(new URL(page.url()).hash, '#leads');
});

test('closed, the icons open over the page for the mouse and close again, and a pick inside works', { skip }, async () => {
  const page = await open('owner', 'leads');
  await page.keyboard.press('[');
  await wide(page, STRIP);
  await page.mouse.move(700, 500);
  // The page slides a moment longer than the menu. Measure it once it has stopped.
  await page.evaluate(() => Promise.allSettled(document.getAnimations().map((one) => one.finished)));
  const at = (what) => page.locator(what).first().boundingBox();
  // Every icon in the strip, up and down as well as across: a move here means the click lands on the wrong place.
  const icons = () => page.locator('nav .group > :is(a, button) > .icon').evaluateAll((all) => all.map((one) => { const box = one.getBoundingClientRect(); return [Math.round(box.x), Math.round(box.y)]; }));
  const title = (await at('h1')).x, before = await icons();
  await page.mouse.move(30, 400);
  await wide(page, OPEN);
  assert.equal((await at('h1')).x, title, 'the page stays where it is');
  await page.waitForTimeout(300);
  assert.ok(before.length > 8);
  assert.deepEqual(await icons(), before, 'the icons stay where they are');
  assert.equal(await page.locator('#views-leads').isVisible(), false);
  await page.locator('nav a[href="#clients"]').click();
  await page.getByRole('heading', { name: 'Clients', exact: true }).waitFor();
  await page.locator('#views-clients a').first().waitFor(); // its links open once it is clicked
  await page.locator('nav a[href="#clients"]').click();
  await page.locator('#views-clients a').first().waitFor({ state: 'hidden' });
  await page.waitForTimeout(400);
  assert.equal(await width(page), OPEN, 'it stays while the mouse is on it');
  await page.mouse.move(700, 500, { steps: 5 });
  await wide(page, STRIP);
  await page.mouse.move(30, 400);
  await wide(page, OPEN);
  await page.getByRole('button', { name: 'Add someone' }).click();
  await page.mouse.move(700, 500);
  await page.waitForTimeout(500);
  assert.equal(await page.locator('#add-menu').isVisible(), true, 'an open list keeps it');
  await page.keyboard.press('Escape');
  assert.equal(await width(page), OPEN, 'the list closes first');
  await page.keyboard.press('Escape');
  await wide(page, STRIP);
  assert.equal(await focused(page), 'show-menu');
  await page.mouse.move(30, 400);
  await wide(page, OPEN);
  await page.reload();
  await page.mouse.move(700, 500);
  await wide(page, STRIP); // only a click keeps it open
  await page.mouse.move(30, 400);
  await page.getByRole('button', { name: 'Keep the menu open' }).click();
  await page.mouse.move(700, 500);
  await page.waitForTimeout(500);
  assert.equal(await width(page), OPEN);
  assert.ok((await at('h1')).x > OPEN, 'kept open, the page makes room');
  assert.deepEqual(page.errors, []);
});

test('closed, the keyboard opens the icons, and a tap on Content opens the menu to its links', { skip }, async () => {
  const page = await open('owner', 'dashboard');
  await page.keyboard.press('[');
  await wide(page, STRIP);
  await page.locator('nav a[href="#leads"]').focus();
  await page.keyboard.press('Tab');
  await wide(page, OPEN);
  await page.keyboard.press('Escape');
  await wide(page, STRIP);
  await page.locator('.cc-disclosure').dispatchEvent('click'); // a finger has no hover first
  await wide(page, OPEN);
  await page.locator('nav a[href^="#content/tiktok"]').waitFor();
  assert.deepEqual(page.errors, []);
});

test('on a tablet, a tap on the closed icons lands on the one under the finger, also after scrolling', { skip }, async () => {
  const page = await open('owner', 'dashboard', { viewport: { width: 1024, height: 400 }, hasTouch: true });
  await wide(page, STRIP);
  await page.locator('nav a[href="#leads"]').tap();
  await page.getByRole('heading', { name: 'Leads', exact: true }).waitFor();
  assert.equal(await page.locator('nav a[href="#leads"]').getAttribute('aria-expanded'), 'false', 'it says closed while its links are hidden');
  await page.locator('#side').evaluate((side) => { side.scrollTop = 160; });
  await page.waitForTimeout(100);
  // Whichever icon is where the keep-open button sat before the scroll.
  const under = await page.evaluate(() => [...document.querySelectorAll('nav .icon')].map((one) => { const box = one.getBoundingClientRect(); return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; }).filter(({ x, y }) => y > 0 && y < 60)
    .every(({ x, y }) => document.elementFromPoint(x, y).closest('nav')));
  assert.equal(under, true);
  await page.locator('#side').evaluate((side) => { side.scrollTop = 0; });
  await page.locator('nav a[href="#leads"]').tap(); // the place you're on: opens the menu to its links
  await wide(page, OPEN);
  await page.locator('#views-leads a').first().waitFor();
  assert.deepEqual(page.errors, []);
});

test('on a phone, picking a screen shows it from the top', { skip }, async () => {
  const page = await open('owner', 'leads', PHONE);
  // Look in the same instant as the tap. A moment later the new screen can hide a jump, depending on how fast it loads.
  await page.getByRole('button', { name: 'Open the menu' }).click();
  assert.deepEqual(await page.evaluate(() => {
    document.getElementById('main').style.minHeight = '3000px'; // plenty to scroll
    document.querySelector('nav a[href="#clients"]').click();
    const jumped = scrollY;
    document.getElementById('main').style.minHeight = '';
    return [document.activeElement.id, jumped];
  }), ['main', 0]);
  await page.getByRole('heading', { name: 'Clients', exact: true }).waitFor();
  for (const [link, title] of [[/^Clients/, 'Clients'], [/^Active/, 'Active clients'], [/^Leads/, 'Leads'], [/^Due soon/, 'Due soon'], ['History', 'History']]) {
    await page.getByRole('button', { name: 'Open the menu' }).click();
    await page.locator('#side').getByRole('link', { name: link }).click();
    await page.getByRole('heading', { name: title, exact: true }).waitFor();
    await page.waitForTimeout(250);
    assert.equal(await page.evaluate(() => scrollY), 0, title);
    const [bar, heading] = [await page.locator('#top').boundingBox(), await page.locator('h1').boundingBox()];
    assert.ok(heading.y >= bar.y + bar.height, `${title} is under the top bar`);
  }
});

test('someone who asked for less motion gets no sliding', { skip }, async () => {
  const page = await open('owner', 'leads', { ...PHONE, reducedMotion: 'reduce' });
  await page.getByRole('button', { name: 'Open the menu' }).click();
  assert.deepEqual(await page.locator('#side').evaluate((side) => [getComputedStyle(side).transitionDuration, side.getBoundingClientRect().left]), ['0s', 0]);
});

test('a place opens its own links, one at a time, and a second click closes them', { skip }, async () => {
  const page = await open('owner', 'dashboard');
  const [leads, clients] = ['leads', 'clients'].map((name) => page.locator(`nav a.place[href="#${name}"]`));
  const [due, paused] = [page.locator('nav a[href="#leads/due"]'), page.locator('nav a[href="#clients/paused"]')];
  assert.equal(await due.isVisible(), false);
  await leads.click();
  await due.waitFor();
  assert.equal(await leads.getAttribute('aria-expanded'), 'true');
  await clients.press('Enter');
  await paused.waitFor();
  await due.waitFor({ state: 'hidden' });
  await clients.click();
  await paused.waitFor({ state: 'hidden' });
  assert.equal(await clients.getAttribute('aria-expanded'), 'false');
  assert.equal(new URL(page.url()).hash, '#clients', 'closing the links stays on the screen');
  await clients.click();
  await paused.click();
  await page.getByRole('heading', { name: 'Paused clients' }).waitFor();
  assert.equal(await paused.isVisible(), true);
  await clients.click(); // from one of its links, the place is the way back to everyone
  await page.getByRole('heading', { name: 'Clients', exact: true }).waitFor();
  assert.equal(await paused.isVisible(), true);
  assert.deepEqual(page.errors, []);
});

test('on a phone, every link in the menu is one tap away', { skip }, async () => {
  const page = await open('staff', 'history', PHONE);
  await page.locator('#open-menu').click();
  assert.equal(await page.locator('nav a.short').evaluateAll((all) => all.every((a) => a.checkVisibility({ visibilityProperty: true }))), true);
  assert.equal(await page.locator('#main').evaluate((main) => main.inert), true);
  await page.locator('#views-todo a').click();
  await page.locator('.todo h1').waitFor();
  await page.locator('#side').waitFor({ state: 'hidden' });
  assert.deepEqual(page.errors, []);
});

test('the ten CRM screens fit phones and use the space next to the menu on wide displays', { skip }, async () => {
  const page = await open('owner', 'dashboard');
  const task = await api(page, 'POST', '/to_dos', { name: 'Finish the gallery', client_id: 'client-4' });
  const lead = await api(page, 'POST', '/leads', { name: 'Archive sample' });
  await api(page, 'POST', '/leads/' + lead.id + '/trash', { version: lead.version });
  await api(page, 'POST', '/plans', { name: 'Care', items: [{ name: 'Blog', monthly: 2 }] });
  await api(page, 'POST', '/clients', { name: 'Long' + 'o'.repeat(90), service: 'Care'.repeat(20) });
  const screens = {
    dashboard: '.totals', leads: '.board', clients: '.row', 'client/client-4': '.client-panels', month: '.their-month',
    todo: `[data-id="${task.id}"]`, history: 'ol li', team: '.row', trash: '.row', settings: '.settings-panel .row',
  };
  for (const [name, ready] of Object.entries(screens)) {
    await page.goto(base + '/#' + name);
    await page.locator('.screen.' + name.split('/')[0] + ' ' + ready).first().waitFor();
    for (const width of [390, 1440, 1900, 2560]) {
      await page.setViewportSize({ width, height: 900 });
      const result = await page.evaluate(async () => {
        await Promise.allSettled(document.getAnimations().map((one) => one.finished)); // the menu slides in as the window grows
        const box = document.querySelector('.settings-panel .list, .screen:not(.settings)').getBoundingClientRect();
        const side = document.querySelector('.settings-menu') ?? document.querySelector('#side');
        return [document.documentElement.scrollWidth <= innerWidth, box.left - side.getBoundingClientRect().right, innerWidth - box.right];
      });
      assert.ok(result[0], name + ' overflows at ' + width);
      if (width > 390) assert.ok(result[1] <= 32 && result[1] >= 0 && result[2] <= 32, name + ' at ' + width + ' leaves ' + result.slice(1));
    }
  }
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

test('Leads and Clients can be a table, sorted by any column, and each person keeps their own choice', { skip }, async () => {
  const page = await open('owner', 'leads');
  for (const [name, value] of [['Zed Table', 90], ['Abe Table', 700], ['Blank Table', 0]]) await api(page, 'POST', '/leads', { name, value });
  await page.reload();
  await page.locator('.board').waitFor();
  await page.getByRole('button', { name: 'Table', exact: true }).click();
  await page.locator('.sheet').waitFor();
  const people = async () => (await page.locator('.sheet tbody th').allTextContents()).filter((name) => name.endsWith('Table'));
  const sort = (name) => page.locator('.sheet thead').getByRole('button', { name, exact: true }).click();
  await sort('Value');
  assert.deepEqual(await people(), ['Zed Table', 'Abe Table', 'Blank Table'], 'numbers, not words, with empty ones last');
  await sort('Value');
  assert.deepEqual(await people(), ['Abe Table', 'Zed Table', 'Blank Table']);
  assert.equal(await page.locator('[aria-sort=descending]').textContent(), 'Value');
  // Anywhere in a row opens it, and a save keeps the table.
  await page.locator('.sheet tr', { hasText: 'Zed Table' }).locator('td').nth(2).click();
  assert.equal(await page.locator('#field-name').inputValue(), 'Zed Table');
  await page.locator('#field-name').fill('Zoe Table');
  await page.locator('dialog button[type=submit]').click();
  await page.locator('.sheet').getByRole('button', { name: 'Zoe Table' }).waitFor();
  await page.reload();
  await page.locator('.sheet').waitFor();
  await page.goto(`${base}/#clients`);
  await page.locator('.clients .row').first().waitFor(); // one page's choice leaves the other alone
  await page.getByRole('button', { name: 'Table', exact: true }).click();
  await page.getByLabel('Search clients').fill('ada');
  assert.deepEqual(await page.locator('.sheet tbody th').allTextContents(), ['Ada Lark']);
  await page.locator('.sheet tbody td').first().click();
  await page.locator('.client h1').waitFor();
  assert.deepEqual(page.errors, []);
});
