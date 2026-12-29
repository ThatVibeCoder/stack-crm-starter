// The bar at the bottom of a phone: Leads, Clients, This month and Find.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { PHONE, api, base, open, skip, startApp, stopApp } from './browser.mjs';

before(() => startApp());
after(stopApp);

const bar = (page) => page.getByRole('navigation', { name: 'Quick menu' });
const barTop = async (page) => (await page.locator('#bar').boundingBox()).y;
const here = (page) => page.locator('#bar [aria-current]').allTextContents();
const heading = (page, name) => page.getByRole('heading', { name, level: 1, exact: true }).waitFor();
// A real finger, not a mouse: phones only pick a card up by its dots.
async function finger(page) {
  const phone = await page.context().newCDPSession(page);
  const send = (type, points) => phone.send('Input.dispatchTouchEvent', { type, touchPoints: points });
  return {
    down: (x, y) => send('touchStart', [{ x, y }]),
    move: async (x, y) => { await send('touchMove', [{ x, y }]); await page.waitForTimeout(30); },
    up: () => send('touchEnd', []),
  };
}

test('it is on every screen on a phone, says where you are, and is gone on a computer', { skip }, async () => {
  const page = await open('owner', 'leads', PHONE);
  for (const [address, name, marked] of [['leads', 'Leads', 'Leads'], ['leads/due', 'Due soon', 'Leads'], ['clients', 'Clients', 'Clients'], ['client/client-4', 'Dev Hart', 'Clients'], ['month', 'This month', 'This month'], ['agents', 'Agent teams'], ['history', 'History'], ['team', 'Team'], ['trash', 'Trash']]) {
    await page.goto(`${base}/#${address}`);
    await heading(page, name);
    assert.deepEqual(await here(page), marked ? [marked] : [], address);
    const box = await page.locator('#bar').boundingBox();
    assert.equal(Math.round(box.y + box.height), PHONE.viewport.height, address);
    for (const one of await page.locator('#bar > *').all()) assert.ok((await one.boundingBox()).height >= 44, 'big enough to tap');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), address);
  }
  await page.setViewportSize({ width: 320, height: 568 }); // the narrowest phone
  const each = await page.locator('#bar > *').evaluateAll((all) => all.map((one) => {
    const { width, height } = one.getBoundingClientRect();
    const words = one.querySelector('span');
    return { name: words.textContent, big: width >= 44 && height >= 44, fits: one.scrollWidth <= one.clientWidth && words.getClientRects().length === 1 && words.offsetHeight < 24 };
  }));
  assert.deepEqual(each, ['Leads', 'Clients', 'This month', 'Find'].map((name) => ({ name, big: true, fits: true })));
  await page.goto(`${base}/#month`);
  assert.ok((await page.getByRole('button', { name: 'Make a plan' }).boundingBox()).height >= 44);
  await page.setViewportSize({ width: 1200, height: 800 });
  assert.equal(await page.locator('#bar').isVisible(), false);
  assert.deepEqual(page.errors, []);
});

test('tapping goes there, tapping again starts it fresh, and Find gives the focus back', { skip }, async () => {
  const page = await open('staff', 'leads/due', PHONE);
  await heading(page, 'Due soon');
  await bar(page).getByRole('link', { name: 'Leads' }).tap();
  await heading(page, 'Leads');
  await bar(page).getByRole('link', { name: 'Clients' }).tap();
  await heading(page, 'Clients');
  await page.getByPlaceholder('Search clients').fill('ada');
  await page.waitForFunction(() => document.querySelectorAll('.row').length === 1);
  await bar(page).getByRole('link', { name: 'Clients' }).tap();
  await page.waitForFunction(() => document.querySelectorAll('.row').length > 1);
  await bar(page).getByRole('button', { name: 'Find' }).tap();
  await page.getByRole('combobox', { name: 'Find anyone' }).waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Find');
  // Behind the open menu it can't be used.
  await page.getByRole('button', { name: 'Open the menu' }).tap();
  assert.equal(await page.locator('#bar').evaluate((one) => one.inert), true);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#bar').evaluate((one) => one.inert), false);
  assert.deepEqual(page.errors, []);
});

test('it never covers the end of a screen, a message, or what the keyboard is on', { skip }, async () => {
  const page = await open('owner', 'clients', PHONE);
  for (let i = 0; i < 14; i++) await api(page, 'POST', '/clients', { name: `Zed ${String(i).padStart(2, '0')}` });
  await page.reload();
  const last = page.locator('.row', { hasText: 'Zed 13' });
  await last.waitFor();
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  let box = await last.boundingBox();
  assert.ok(box.y + box.height <= await barTop(page), 'the last client can be seen');
  await page.evaluate(() => scrollTo(0, 0));
  await page.getByPlaceholder('Search clients').focus();
  for (let i = 0; i < 15; i++) {
    await page.keyboard.press('Tab');
    const at = await page.evaluate(() => { const r = document.activeElement.getBoundingClientRect(); return { bottom: r.bottom, row: document.activeElement.matches('.row') }; });
    if (at.row) assert.ok(at.bottom <= await barTop(page) + 1, `row ${i} is not behind the bar`);
  }
  await page.goto(`${base}/#client/client-4`);
  await page.getByRole('button', { name: 'Plan a next step' }).tap();
  await page.getByRole('button', { name: 'Save', exact: true }).tap();
  await page.getByText('Nothing was planned').waitFor();
  box = await page.locator('#toast').boundingBox();
  assert.ok(box.y + box.height <= await barTop(page), 'the message is above it');
});

test('dragging a card down over the bar scrolls, shows where it will land, and never opens the bar', { skip }, async () => {
  const page = await open('owner', 'leads', PHONE);
  for (let i = 0; i < 12; i++) await api(page, 'POST', '/leads', { name: `Long ${String(i).padStart(2, '0')}`, stage_id: 'stage-new' });
  await page.reload();
  const column = page.locator('.column[data-stage="stage-new"]');
  await column.getByText('Long 11').waitFor();
  const names = () => column.locator('.card:not(.ghost) strong').allTextContents();
  // A short card: the outline is as tall as the card, so a short one is the easiest to lose behind the bar.
  const grip = await column.locator('.card', { hasText: 'Long 00' }).locator('.grip').boundingBox();
  const touch = await finger(page);
  const x = grip.x + grip.width / 2;
  await touch.down(x, grip.y + 20);
  await touch.move(x, grip.y + 60);
  // Watches how far below the top of the bar the outline ever gets while the page scrolls.
  await page.evaluate(() => {
    window.lowest = -Infinity;
    const look = () => {
      const slot = document.querySelector('.slot');
      if (slot) window.lowest = Math.max(window.lowest, slot.getBoundingClientRect().top - document.getElementById('bar').getBoundingClientRect().top);
      if (document.body.classList.contains('dragging')) requestAnimationFrame(look);
    };
    look();
  });
  await touch.move(x, await barTop(page) + 56); // on the bar itself, over Leads
  // Hold until the end of the column. Then letting go puts it last, where the outline is.
  await page.waitForFunction(() => scrollY + innerHeight >= document.documentElement.scrollHeight - 2);
  await page.waitForTimeout(100);
  assert.ok(await page.evaluate(() => scrollY) > 150, 'it scrolled');
  assert.ok(await page.evaluate(() => window.lowest) < 0, 'the outline never slips behind the bar');
  const slot = await page.locator('.slot').boundingBox();
  assert.ok(slot.y + slot.height <= await barTop(page), 'at the end, all of it can be seen');
  const saved = page.waitForResponse((response) => response.request().method() === 'PATCH');
  await touch.up();
  assert.equal((await saved).status(), 200);
  await page.waitForFunction(() => !document.querySelector('.card[aria-busy=true]'));
  assert.equal((await names()).at(-1), 'Long 00');
  assert.equal(await page.evaluate(() => location.hash), '#leads');
  assert.equal(await page.locator('dialog[open]').count(), 0);
  assert.deepEqual(page.errors, []);
});

test('a phone on its side still has room, with the words beside the icons', { skip }, async () => {
  const page = await open('owner', 'clients', { ...PHONE, viewport: { width: 667, height: 375 } });
  const box = await page.locator('#bar').boundingBox();
  assert.ok(box.height <= 46);
  const [picture, word] = [await page.locator('#bar a svg').first().boundingBox(), await page.locator('#bar a span').first().boundingBox()];
  assert.ok(word.x > picture.x + picture.width);
});

test('dragging sideways with a finger is slow enough to stop at the next column', { skip }, async () => {
  const page = await open('owner', 'leads', PHONE);
  const { id } = await api(page, 'POST', '/leads', { name: 'Side Ways', stage_id: 'stage-new' });
  await page.reload();
  const card = page.locator('.card', { hasText: 'Side Ways' });
  await card.scrollIntoViewIfNeeded();
  const grip = await card.locator('.grip').boundingBox();
  const touch = await finger(page);
  const y = grip.y + 20;
  await touch.down(grip.x + 20, y);
  for (const x of [320, 345, 372]) await touch.move(x, y - 100);
  // Someone who holds at the edge for most of a second is still over the next column.
  await page.waitForTimeout(650);
  assert.equal(await page.locator('.column.over').getAttribute('data-stage'), 'stage-talking');
  const saved = page.waitForResponse((response) => response.request().method() === 'PATCH');
  await touch.up();
  await saved;
  assert.equal((await api(page, 'GET', '/leads')).find((one) => one.id === id).stage_id, 'stage-talking');
  assert.deepEqual(page.errors, []);
});

test('the one box that has to be filled in says so', { skip }, async () => {
  const page = await open('owner', 'leads', PHONE);
  for (const table of ['New lead', 'New client']) {
    await page.getByRole('button', { name: 'Open the menu' }).tap();
    await page.getByRole('button', { name: 'Add someone' }).tap();
    await page.getByRole('button', { name: table }).tap();
    const marked = await page.locator('dialog .grid label').evaluateAll((all) => all.filter((one) => /required/.test(getComputedStyle(one.querySelector('span'), '::after').content)).map((one) => one.querySelector('span').textContent));
    assert.deepEqual(marked, ['Name'], table);
    await page.locator('dialog[open]').getByRole('button', { name: 'Close' }).tap();
  }
});

test('dragging a card back up is quick, and the outline stays in view', { skip }, async () => {
  const page = await open('owner', 'leads', PHONE);
  for (let i = 0; i < 26; i++) await api(page, 'POST', '/leads', { name: `Tall ${String(i).padStart(2, '0')}`, stage_id: 'stage-new' });
  await page.reload();
  const column = page.locator('.column[data-stage="stage-new"]');
  await column.getByText('Tall 25').waitFor();
  const grip = await column.locator('.card .grip').first().boundingBox();
  const touch = await finger(page);
  const x = grip.x + grip.width / 2;
  await touch.down(x, grip.y + 20);
  await touch.move(x, grip.y + 60);
  await touch.move(x, await barTop(page) + 30);
  await page.waitForFunction(() => scrollY > 500);
  await page.evaluate(() => {
    window.hidden = 0;
    window.lost = 0; // how far the page jumped back down while going up
    let before = scrollY;
    const look = () => {
      const slot = document.querySelector('.slot');
      if (slot && slot.getBoundingClientRect().bottom <= document.getElementById('top').getBoundingClientRect().bottom) window.hidden++;
      window.lost += Math.max(0, scrollY - before);
      before = scrollY;
      if (document.body.classList.contains('dragging')) requestAnimationFrame(look);
    };
    look();
  });
  await touch.move(x, 70);
  await page.evaluate(() => { window.lost = 0; });
  await page.waitForFunction(() => scrollY === 0);
  assert.equal(await page.evaluate(() => window.hidden), 0, 'the outline never goes behind the top bar');
  assert.ok(await page.evaluate(() => window.lost) < 30, 'the page never jumps back down');
  await touch.up();
  assert.deepEqual(page.errors, []);
});

test('with very large text, every screen still fits and the bar stays at the bottom', { skip }, async () => {
  for (const width of [390, 320]) {
    const page = await open('owner', 'leads', { ...PHONE, viewport: { width, height: 844 } });
    await page.addInitScript(() => addEventListener('DOMContentLoaded', () => { document.documentElement.style.webkitTextSizeAdjust = '200%'; }));
    await page.reload();
    for (const [address, name] of [['leads', 'Leads'], ['clients', 'Clients'], ['client/client-4', 'Dev Hart'], ['history', 'History'], ['team', 'Team'], ['trash', 'Trash']]) {
      await page.goto(`${base}/#${address}`);
      await heading(page, name);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${address} is too wide at ${width}`);
      const box = await page.locator('#bar').boundingBox();
      assert.ok(box.y + box.height <= 845, `the bar is off the screen on ${address} at ${width}`);
    }
  }
});
