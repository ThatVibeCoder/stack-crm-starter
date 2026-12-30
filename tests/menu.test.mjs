// The menu, its shortcuts and Find, used the way a person would.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { PHONE, api, base, count, day, open, skip, startApp, stopApp } from './browser.mjs';

before(startApp);
after(stopApp);
const names = (page) => page.locator('.card strong, .list .row strong').allTextContents().then((all) => all.sort());
const focused = (page) => page.evaluate(() => document.activeElement.id || document.activeElement.className || document.activeElement.tagName);

test('shortcuts: the counts match the lists, and late, soon and closed land in the right place', { skip }, async () => {
  const page = await open('owner');
  // Set every date here, so this passes on any day of the year.
  for (const lead of await api(page, 'GET', '/leads')) await api(page, 'PATCH', `/leads/${lead.id}`, { version: lead.version, changes: { next_step: 'Later', next_step_date: day(90) } });
  for (const [name, extra] of Object.entries({
    'Late Lead': { next_step_date: day(-3) }, 'Week Lead': { next_step_date: day(7) }, 'Eight Lead': { next_step_date: day(8) },
    'Blank Lead': {}, 'Words Lead': { next_step: 'Call' }, 'Lost Lead': { stage_id: 'stage-lost', next_step_date: day(1) },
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

test('the menu closes all the way, stays closed after a refresh, and opens again', { skip }, async () => {
  const page = await open('owner');
  const side = page.locator('#side');
  const close = page.getByRole('button', { name: 'Close the menu' });
  const show = page.getByRole('button', { name: 'Open the menu' });
  await close.click();
  assert.equal(await side.isVisible(), false);
  assert.equal(await focused(page), 'show-menu');
  await page.reload();
  await show.waitFor();
  assert.equal(await side.isVisible(), false);
  for (const screen of ['dashboard', 'leads', 'clients', 'month', 'todo', 'meetings', 'agents', 'history', 'team', 'trash']) {
    await page.goto(`${base}/#${screen}`);
    await page.locator(`.screen.${screen} h1`).waitFor();
    const [button, title] = [await show.boundingBox(), await page.locator('h1').boundingBox()];
    assert.ok(button.x + button.width <= title.x, `${screen}: the button covers the title`);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${screen} is too wide`);
  }
  await page.goto(`${base}/#settings`);
  await page.locator('.settings-menu').waitFor();
  assert.equal(await show.isVisible(), false, 'Settings has its own menu');
  await page.goto(`${base}/#clients`);
  await show.click();
  assert.equal((await side.boundingBox()).width, 250);
  assert.equal(await focused(page), 'fold');
  await page.keyboard.press('[');
  await side.waitFor({ state: 'hidden' });
  await page.keyboard.press('[');
  await side.waitFor();
  await page.getByRole('button', { name: 'Add someone' }).click();
  await page.keyboard.press('[');
  await side.waitFor({ state: 'hidden' });
  await show.click();
  assert.equal(await page.locator('#add-menu').isVisible(), false, 'an open list closes with the menu');
  await page.getByLabel('Search clients').press('[');
  assert.equal(await side.isVisible(), true, 'a bracket while typing is only a bracket');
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
  await page.getByRole('button', { name: 'Clients views' }).click();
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

test('with its group closed, the menu still shows where you are', { skip }, async () => {
  const page = await open('owner', 'leads/due');
  const toggle = page.getByRole('button', { name: 'Leads views' });
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true', 'the group you are in starts open');
  await toggle.click();
  assert.equal(await page.locator('#views-leads').isVisible(), false);
  const color = (name) => page.locator(`nav a.place[href="#${name}"]`).evaluate((a) => [a.getAttribute('aria-current'), getComputedStyle(a).backgroundColor]);
  const [here, other] = [await color('leads'), await color('clients')];
  assert.equal(here[0], 'true');
  assert.notEqual(here[1], other[1]);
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

test('groups open and close anywhere, keep their counts and remember each person separately', { skip }, async () => {
  const page = await open('owner', 'dashboard');
  const toggle = page.getByRole('button', { name: 'Clients views' });
  const views = page.locator('#views-clients');
  const clients = page.locator('nav a[href="#clients"]');
  const expanded = () => toggle.getAttribute('aria-expanded');
  assert.equal(await toggle.getAttribute('aria-controls'), 'views-clients');
  assert.equal(await expanded(), 'false');
  await clients.press('Enter');
  await views.waitFor(); // going there opens it
  const before = await clients.locator('b').innerText();
  await toggle.press('Space');
  assert.equal(await expanded(), 'false', 'the group you are in closes too');
  assert.equal(await views.isVisible(), false);
  assert.equal(await clients.locator('b').innerText(), before);
  assert.equal(await clients.locator('b').isVisible(), true);
  await page.reload();
  await page.locator('.clients h1').waitFor();
  assert.equal(await expanded(), 'false');
  await toggle.click();
  await page.locator('nav a[href="#history"]').click();
  await page.getByRole('heading', { name: 'History' }).waitFor();
  assert.equal(await expanded(), 'true', 'opened by hand, it stays open');
  await page.goto(base + '/made-up-login?as=staff');
  await page.locator('nav').waitFor();
  assert.equal(await expanded(), 'false', 'another person has their own');
  await page.context().close();
});

test('groups open and close inside the phone drawer', { skip }, async () => {
  const page = await open('staff', 'history', PHONE);
  await page.locator('#open-menu').click();
  const tasks = page.getByRole('button', { name: 'Task list views' });
  await tasks.click();
  assert.equal(await tasks.getAttribute('aria-expanded'), 'true');
  await tasks.click();
  assert.equal(await tasks.getAttribute('aria-expanded'), 'false');
  assert.equal(await page.locator('#main').evaluate((main) => main.inert), true);
  await tasks.click();
  await page.locator('#views-todo a').click();
  await page.locator('.todo h1').waitFor();
  await page.locator('#side').waitFor({ state: 'hidden' });
  assert.deepEqual(page.errors, []);
  await page.context().close();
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
      const result = await page.evaluate(() => {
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
