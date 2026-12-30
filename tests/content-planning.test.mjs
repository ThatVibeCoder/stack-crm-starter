import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { readFileSync } from 'node:fs';
import { api, base, open, PHONE, skip, startApp, stopApp } from './browser.mjs';
import { addDays, instants, local } from '../public/content-rules.js';

before(startApp);
after(stopApp);
const zone = 'America/New_York';
const desktop = { viewport: { width: 1440, height: 768 } };
const go = (page, path) => page.goto(base + '/#content/' + path);
const click = (page, name) => page.getByRole('button', { name, exact: true }).click();

async function setup(page, name, platform = 'x', handle = name.toLowerCase()) {
  const post = (path, body) => api(page, 'POST', '/content/' + path, body);
  const brand = await post('brands', { name, zone });
  const profile = await post('profiles', { brand_id: brand.id, platform, handle, display_name: name });
  const media = [];
  if (platform === 'instagram') {
    const response = await page.request.post(base + '/api/content/files?brand=' + brand.id, {
      headers: { 'x-client-board': '1', 'content-type': 'image/jpeg' },
      data: readFileSync('scripts/content-examples/arches.jpg'),
    });
    media.push((await response.json()).file.id);
  }
  const create = async () => {
    const [card] = await post('posts', { batch: crypto.randomUUID(), brand: brand.id, platform,
      choices: [{ profile: profile.id }], intent: 'review', caption: 'Folded paper', media });
    return card.id;
  };
  const schedule = (id, utc, version = 1, source = 'custom') => post('posts/' + id + (version === 1 ? '/hand' : '/move'), {
    version, brandVersion: 1, profileVersion: profile.version,
    ...(version === 1 && { previewed: true }),
    when: { ...local(utc, zone), utc, source, ruleVersion: profile.rule_version },
  });
  return { brand, profile, create, schedule, post };
}

// March 7 and November 7 are Sundays in 2027. Keep the same calendar after that year.
let year = Math.max(2027, new Date().getFullYear() + 1);
while (new Date(year + '-11-07').getUTCDay() !== 0) year++;
const march = instants(year + '-03-07', '09:00', zone)[0];
const november = instants(year + '-11-07', '01:30', zone);

test('long brand and handle stay inside every Content form on a phone', { skip }, async () => {
  const page = await open('owner', 'leads', PHONE);
  await api(page, 'POST', '/content/brands', { name: 'Other brand', zone });
  const { brand, create, schedule } = await setup(page, 'W'.repeat(80), 'linkedin', 'm'.repeat(100));
  const id = await create();
  const widths = [];
  async function check(name, parent = page) {
    await click(parent, name);
    const dialog = page.locator('dialog[open]');
    widths.push([name, await dialog.evaluate(d => d.scrollWidth - d.clientWidth)]);
    await page.keyboard.press('Escape');
  }
  await go(page, 'linkedin/post/' + id);
  await check('Approve');
  await check('Reject');
  await schedule(id, march);
  await page.reload();
  await check('Move');
  await check('Mark posted');
  await page.setViewportSize(desktop.viewport);
  widths.push(['Post header', await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)]);
  await page.setViewportSize(PHONE.viewport);
  await page.goto(base + '/#settings/brands');
  const row = page.locator('.cc-setting').filter({ hasText: brand.name });
  await check('Add brand');
  await check('Edit', row);
  await row.getByText('Accounts').click();
  await check('Add account');
  await check('Edit', page.locator('.cc-setting'));
  await page.getByText('Set times').click();
  await check('Add time');
  assert.deepEqual(widths.filter(([, excess]) => excess > 0), []);
});

test('posting early frees both custom and weekly Instagram times for another approval', { skip }, async () => {
  const page = await open('owner');
  const { create, schedule, profile, post } = await setup(page, 'Fold', 'instagram');
  Object.assign(profile, await api(page, 'PATCH', '/content/profiles/' + profile.id + '/times',
    { version: 1, weekly: [[7, '09:00']] }));
  const previous = await api(page, 'GET', '/content/busy');
  for (const [utc, source] of [[march, 'custom'], [instants(year + '-11-07', '09:00', zone)[0], 'weekly']]) {
    const first = await create();
    const other = await create();
    assert.equal((await schedule(first, utc, 1, source)).state, 'scheduled');
    const posted = await post('posts/' + first + '/posted', { version: 2 });
    assert.equal(posted.state, 'posted');
    const next = await schedule(other, utc, 1, source);
    assert.equal(next.state, 'scheduled', next.error);
    assert.equal(posted.slot_at, null);
    await post('posts/' + other + '/release', { version: 2 });
    assert.deepEqual(await api(page, 'GET', '/content/busy'), previous);
  }
});

for (const repeated of [true, false]) {
  test(repeated ? 'History distinguishes the two 1:30 AMs' : 'a Pacific browser sees the New York booking in History', { skip }, async () => {
    const page = await open('owner', 'leads', { timezoneId: repeated ? zone : 'America/Los_Angeles' });
    const { create, schedule } = await setup(page, repeated ? 'Autumn' : 'Coast');
    const id = await create();
    await schedule(id, repeated ? november[0] : march);
    if (repeated) await schedule(id, november[1], 2);
    await go(page, 'x/post/' + id);
    const text = await page.locator('.history .diff').first().innerText();
    // When it was done reads like every other line. Only the booking names a time zone.
    assert.doesNotMatch(await page.locator('.history time').first().innerText(), /Time|UTC/);
    assert.match(text, repeated ? /1:30 AM.*UTC-04:00.*1:30 AM.*UTC-05:00/ : /9:00 AM.*Eastern Time/);
    assert.match(text, /Eastern Time/);
  });
}

test('empty approval is quiet, skipped hours warn and only repeated hours ask for an offset', { skip }, async () => {
  const page = await open('owner');
  const { create } = await setup(page, 'Clock');
  await go(page, 'x/post/' + await create());
  await click(page, 'Approve');
  const form = page.locator('.cc-form');
  const warning = form.locator('[role=status]');
  const offset = form.getByLabel('UTC offset');
  assert.equal(await warning.textContent(), '');
  await form.locator('[type=date]').fill(year + '-03-14');
  await form.locator('[type=time]').fill('02:30');
  assert.match(await warning.textContent(), /exists/);
  await form.locator('[type=time]').fill('09:00');
  assert.equal(await warning.textContent(), '');
  assert.equal(await offset.isVisible(), false);
  await form.locator('[type=date]').fill(year + '-11-07');
  await form.locator('[type=time]').fill('01:30');
  assert.equal(await offset.isVisible(), true);
  assert.equal(await offset.inputValue(), '');
  await offset.selectOption(november[1]);
  await form.locator('[type=submit]').click();
  await page.getByText('Move', { exact: true }).waitFor();
});

test('heading and approval use the common time zone name', { skip }, async () => {
  const page = await open('owner');
  const { create } = await setup(page, 'River');
  await go(page, 'x/post/' + await create());
  await click(page, 'Approve');
  for (const selector of ['.cc-identity', '.cc-form']) assert.match(await page.locator(selector).innerText(), /Eastern Time/);
});

test('review actions fit a laptop and the post has the same Needs review label', { skip }, async () => {
  const page = await open('owner', 'leads', desktop);
  const { create, brand, post } = await setup(page, 'Petal', 'instagram');
  await create();
  const profile = await post('profiles', { brand_id: brand.id, platform: 'linkedin', handle: 'studio' });
  const photo = (await api(page, 'GET', '/content/setup')).files.find(file => file.brand_id === brand.id);
  await post('posts', { brand: brand.id, platform: 'linkedin', choices: [{ profile: profile.id }],
    batch: crypto.randomUUID(), intent: 'review', media: [photo.id], caption: 'A line of text.\n'.repeat(6) });
  await go(page, 'linkedin/review?brand=' + brand.id);
  const feed = await page.locator('.cc-review.feed .cc-controls').evaluate(node => node.getBoundingClientRect().bottom);
  assert.ok(feed <= desktop.viewport.height, 'LinkedIn actions end at ' + feed);
  await go(page, 'instagram/review?brand=' + brand.id);
  await page.locator('.cc-review.portrait').waitFor();
  const controls = page.locator('.cc-review .cc-controls');
  const bottom = await controls.evaluate(node => node.getBoundingClientRect().bottom);
  await click(page, 'Review post');
  const state = await page.locator('.cc-between .state').innerText();
  assert.deepEqual({ visible: bottom <= desktop.viewport.height, state }, { visible: true, state: 'Needs review' });
});

test('late in a month, Month shows all of it, and a list opens at today with earlier posts one click away', { skip }, async () => {
  const page = await open('owner', 'leads', desktop);
  const { brand, profile } = await setup(page, 'Late');
  const data = await api(page, 'GET', '/content/setup');
  // Freeze the brand clock and show a busy December, even on the first day of a month.
  await page.route('**/api/content/setup', route => route.fulfill({ json: { ...data, now: '2026-12-30T15:00:00Z' } }));
  const posts = [15, 22, 30].map(day => ({
    profile_id: profile.id, id: String(day), state: 'posted', caption: 'Paper ' + day,
    options: {}, media: [], posted_at: '2026-12-' + day + 'T14:00:00Z',
  }));
  await page.route('**/api/content/posts?platform=x', route => route.fulfill({ json: posts }));
  await go(page, 'x/calendar?brand=' + brand.id);
  await page.locator('.cc-calendar-day-number[aria-current=date]').waitFor();
  assert.equal(await page.locator('.cc-calendar-day:not(.cc-calendar-outside)').count(), 31, 'the whole month');
  await page.getByText('Paper 15').waitFor();
  assert.equal(await page.getByText('Show earlier').count(), 0);
  await page.setViewportSize(PHONE.viewport);
  await page.reload();
  const first = await page.locator('.cc-calendar-list h3').first().innerText();
  assert.ok(first.includes('Dec 30'), first);
  await page.getByText('Show earlier', { exact: true }).click();
  await page.getByText('Paper 15').waitFor();
  await page.getByText('Today', { exact: true }).click();
  await page.getByText('Paper 15').waitFor({ state: 'hidden' });
});

test('Move appears on hover, keyboard focus and touch', { skip }, async () => {
  const page = await open('owner', 'leads', desktop);
  const { brand, create, schedule } = await setup(page, 'Hover');
  await schedule(await create(), march);
  const path = 'x/calendar?brand=' + brand.id + '&month=' + year + '-03';
  await go(page, path);
  const card = page.locator('.cc-calendar-post');
  const opacity = p => p.locator('.cc-calendar-move').evaluate(node => getComputedStyle(node).opacity);
  assert.equal(await opacity(page), '0');
  await card.hover();
  assert.equal(await opacity(page), '1');
  await page.mouse.move(0, 0);
  await card.locator('a').focus();
  assert.equal(await opacity(page), '1');
  await page.keyboard.press('Tab');
  assert.equal(await card.locator('button').evaluate(b => b === document.activeElement), true);
  const touch = await open('owner', 'content/' + path, PHONE);
  assert.equal(await opacity(touch), '1');
});

test('Create selects a sole active profile but leaves several accounts unchecked', { skip }, async () => {
  const page = await open('owner');
  const { brand, post } = await setup(page, 'Solo');
  await go(page, 'x/new?brand=' + brand.id);
  const checks = page.locator('.editor-check input');
  assert.equal(await checks.isChecked(), true);
  assert.equal(await page.locator('.editor-schedule').count(), 1);
  await post('profiles', { brand_id: brand.id, platform: 'x', handle: 'duo' });
  await page.reload();
  await checks.nth(1).waitFor();
  assert.equal(await page.locator('.editor-check input:checked').count(), 0);
});

test('dropping photos shows small previews and applies the same file checks as picking', { skip }, async () => {
  const page = await open('owner');
  const { brand } = await setup(page, 'Gallery');
  await go(page, 'x/new?brand=' + brand.id);
  const files = page.locator('.editor-media-options');
  const photo = readFileSync('scripts/content-examples/arches.jpg').toString('base64');
  const drop = type => files.locator('.editor-drop').evaluate((box, { type, photo }) => {
    const transfer = new DataTransfer();
    const bytes = Uint8Array.from(atob(photo), c => c.charCodeAt(0));
    transfer.items.add(new File([bytes], 'sample', { type }));
    box.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }));
  }, { type, photo });
  await drop('image/jpeg');
  assert.equal(await files.locator('.editor-mini').count(), 1);
  await files.locator('.editor-mini').evaluate(img => img.decode());
  await drop('image/svg+xml');
  assert.match(await page.locator('.editor-error').innerText(), /JPEG/);
  assert.equal(await files.locator('.editor-mini').count(), 1);
  await files.getByLabel('Add photos or video').setInputFiles('scripts/content-examples/arches.jpg');
  assert.equal(await files.locator('.editor-mini').count(), 2);
});

test('editing after a brand clock change keeps the instant as a usable custom time', { skip }, async () => {
  const page = await open('owner');
  const { brand, profile, create, schedule, post } = await setup(page, 'Clocks', 'x', crypto.randomUUID());
  Object.assign(profile, await api(page, 'PATCH', '/content/profiles/' + profile.id + '/times',
    { version: 1, weekly: [[7, '09:00']] }));
  const id = await create();
  assert.equal((await schedule(id, march, 1, 'weekly')).state, 'scheduled');
  await api(page, 'PATCH', '/content/brands/' + brand.id, { version: 1, zone: 'Asia/Kolkata', confirmZone: true });
  await post('posts/' + id + '/release', { version: 2 });
  await go(page, 'x/post/' + id + '/edit');
  await page.getByLabel('Caption').fill('New caption');
  const saved = page.waitForResponse(r => r.request().method() === 'PATCH' && r.url().endsWith('/posts/' + id));
  await click(page, 'Send to Review');
  const row = await (await saved).json();
  assert.deepEqual([row.caption, row.time_source, row.proposed_at], ['New caption', 'custom', march], row.error);

  await page.locator('.cc-controls').waitFor();
  // Another post can claim a released time before the next edit.
  const other = await create();
  const taken = await post('posts/' + other + '/hand', {
    version: 1, brandVersion: 2, profileVersion: profile.version,
    when: { ...local(march, 'Asia/Kolkata'), utc: march, source: 'custom' },
  });
  assert.equal(taken.state, 'scheduled');
  await go(page, 'x/post/' + id + '/edit');
  assert.equal(await page.locator('.editor-schedule select').first().inputValue(), 'weekly');
  await click(page, 'Send to Review');
  await page.locator('.cc-controls').waitFor();
  assert.equal((await api(page, 'GET', '/content/posts/' + id)).time_source, 'weekly');
});

test('a distant calendar opening stays weekly through Review, approval and Move', { skip }, async () => {
  const page = await open('owner');
  const { brand, profile } = await setup(page, 'Distant', 'x', crypto.randomUUID());
  const rule = await api(page, 'PATCH', '/content/profiles/' + profile.id + '/times',
    { version: 1, weekly: [[7, '09:00']] });
  const month = (year + 7) + '-11';
  await go(page, 'x/calendar?brand=' + brand.id + '&month=' + month);
  const opening = page.locator('.cc-calendar-day:not(.cc-calendar-outside) .cc-calendar-opening').first();
  const proposed = new URLSearchParams((await opening.getAttribute('href')).split('?')[1]).get('at');
  await opening.click();
  await page.getByLabel('Caption').fill('Next season');
  const created = page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/content/posts'));
  await click(page, 'Send to Review');
  const [card] = await (await created).json();
  const path = '/content/posts/' + card.id;
  const check = async (field, expected) => {
    const row = await api(page, 'GET', path);
    assert.deepEqual([row[field], row.time_source, row.rule_version], [expected, 'weekly', rule.rule_version]);
  };
  await check('proposed_at', proposed);
  await click(page, 'Approve');
  await page.locator('.cc-form [type=submit]').click();
  await page.getByText('Move', { exact: true }).waitFor();
  await check('slot_at', proposed);
  await click(page, 'Move');
  const next = addDays(local(proposed, zone).day, 7);
  await page.locator('.cc-form [type=date]').fill(next);
  await page.locator('.cc-form [type=submit]').click();
  await page.locator('.cc-form').waitFor({ state: 'hidden' });
  await check('slot_at', instants(next, '09:00', zone)[0]);
});

test('two posts want the same opening: approving the second offers the next one', { skip }, async () => {
  const page = await open('owner');
  const { brand, profile } = await setup(page, 'Same time', 'x', crypto.randomUUID());
  await api(page, 'PATCH', '/content/profiles/' + profile.id + '/times', { version: 1, weekly: [[5, '09:00']] });
  await go(page, 'x/calendar?brand=' + brand.id + '&month=' + (year + 6) + '-11');
  const opening = await page.locator('.cc-calendar-day:not(.cc-calendar-outside) .cc-calendar-opening').first().getAttribute('href');
  const wanted = new URLSearchParams(opening.split('?')[1]).get('at');
  const ids = [];
  for (const caption of ['First', 'Second']) {
    await page.goto(base + '/' + opening);
    await page.getByLabel('Caption').fill(caption);
    const created = page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/content/posts'));
    await click(page, 'Send to Review');
    ids.push((await (await created).json())[0].id);
    await page.locator('.cc-controls').waitFor();
  }
  const slots = [];
  for (const id of ids) {
    await go(page, 'x/post/' + id);
    await page.reload();
    await click(page, 'Approve');
    await page.locator('.cc-form [type=submit]').click();
    await page.getByText('Move', { exact: true }).waitFor();
    slots.push((await api(page, 'GET', '/content/posts/' + id)).slot_at);
  }
  assert.equal(slots[0], wanted);
  assert.ok(slots[1] && slots[1] !== wanted, slots[1]);
});
