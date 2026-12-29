// One client's page, used the way a person would.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { PHONE, api, base, day, open, skip, startApp, stopApp } from './browser.mjs';

before(startApp);
after(stopApp);

const title = (page, name) => page.getByRole('heading', { name, level: 1, exact: true }).waitFor();
const planned = (page) => page.locator('.next-up li').evaluateAll((all) => all.map((li) => [li.querySelector('strong').textContent, li.querySelector('.when').textContent]));
const edit = (page) => page.getByRole('button', { name: 'Edit', exact: true }).click();
const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const go = (page, address) => page.evaluate((hash) => { location.hash = hash; }, address);
const comeBack = (page) => page.evaluate(() => dispatchEvent(new Event('focus')));
const patch = async (page, table, id, changes) => {
  const { version } = (await api(page, 'GET', `/${table}`)).find((one) => one.id === id);
  return api(page, 'PATCH', `/${table}/${id}`, { version, changes });
};
// A lead that was won, which makes a client and links the two.
async function won(page, name, more = {}) {
  const lead = await api(page, 'POST', '/leads', { name, ...more });
  await patch(page, 'leads', lead.id, { stage_id: 'stage-won' });
  const saved = (await api(page, 'GET', '/leads')).find((one) => one.id === lead.id);
  assert.ok(saved.client_id, 'winning a lead links a client');
  return { lead: saved, id: saved.client_id };
}

test('the list, Find and a won lead all open the same page, which survives a refresh, Back and being shared', { skip }, async () => {
  const page = await open('owner', 'clients/active');
  await page.locator('.row', { hasText: 'Dev Hart' }).click();
  await title(page, 'Dev Hart');
  const link = page.url();
  assert.equal(new URL(link).hash, '#client/client-4');
  await page.reload();
  await title(page, 'Dev Hart');
  assert.equal(await page.locator('nav a[href="#clients"]').getAttribute('aria-current'), 'true');
  await page.goBack();
  await title(page, 'Active clients');

  await page.keyboard.press('/');
  await page.getByRole('combobox', { name: 'Find anyone' }).fill('dev hart');
  await page.getByRole('option', { name: /Client/ }).click();
  await title(page, 'Dev Hart');

  await go(page, 'leads');
  await page.locator('.card .open', { hasText: 'Dev Hart' }).click();
  await page.getByRole('link', { name: 'Open their page' }).click();
  await title(page, 'Dev Hart');
  assert.equal(await page.locator('dialog[open]').count(), 0);
  assert.equal(page.url(), link);

  const teammate = await open('staff');
  await teammate.goto(link);
  await title(teammate, 'Dev Hart');
  assert.deepEqual([...page.errors, ...teammate.errors], []);
});

test('one page shows their details, notes, leads and history', { skip }, async () => {
  const page = await open('staff', 'client/client-4');
  await title(page, 'Dev Hart');
  const part = (name) => page.getByRole('region', { name, exact: true });
  await part('Details').getByRole('link', { name: 'dev@example.com' }).waitFor();
  assert.match(await part('Details').innerText(), /555-0104[\s\S]*hartweddings[\s\S]*Monthly SEO[\s\S]*Aug 1, 2026/);
  assert.match(await part('Leads').innerText(), /Dev Hart[\s\S]*Won[\s\S]*\$6,000/);
  await part('Staff notes').getByText('No notes yet.').waitFor();
  await patch(page, 'clients', 'client-4', { staff_notes: 'Line one\nLine two' });
  await comeBack(page);
  await part('Staff notes').getByText('Line two').waitFor();
  await part('History').locator('li', { hasText: 'Sam Staff' }).first().waitFor().catch(async () => assert.fail(await part('History').innerText()));
  // Their lead opens from here too, and the page shows what was saved.
  await part('Leads').getByRole('button', { name: /Dev Hart/ }).click();
  await page.getByLabel('Next step', { exact: true }).fill('Send the album');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await part("What's next").getByText('Send the album').waitFor();
});

test("what's next: soonest first, late is said, lost and trashed leads are left out, the renewal comes last", { skip }, async () => {
  const page = await open('owner');
  const { lead, id } = await won(page, 'Nell Next', { next_step: 'Later step', next_step_date: day(9) });
  await go(page, `client/${id}`);
  await title(page, 'Nell Next');
  assert.deepEqual((await planned(page)).map(([what]) => what), ['Later step']);
  await patch(page, 'clients', id, { renewal_date: day(-40) });
  await patch(page, 'leads', lead.id, { next_step: 'Late step', next_step_date: day(-1) });
  await page.reload();
  await title(page, 'Nell Next');
  const [step, renewal] = await planned(page);
  assert.deepEqual([step[0], renewal[0]], ['Late step', 'Renewal']);
  for (const [, when] of [step, renewal]) assert.match(when, /^Was due /);
  assert.equal(await page.locator('.next-up .late').count(), 2);

  await patch(page, 'leads', lead.id, { next_step_date: day(0) });
  await comeBack(page);
  await page.locator('.next-up').getByText('Today').waitFor();
  await patch(page, 'leads', lead.id, { next_step: '', next_step_date: day(3) });
  await comeBack(page);
  await page.locator('.next-up').getByText('Next step', { exact: true }).waitFor(); // a date with no words still shows
  await patch(page, 'leads', lead.id, { next_step: 'No date step', next_step_date: '' });
  await comeBack(page);
  await page.locator('.next-up').getByText('No date', { exact: true }).waitFor();

  await patch(page, 'leads', lead.id, { stage_id: 'stage-lost' });
  await patch(page, 'clients', id, { renewal_date: '' });
  await page.reload();
  await page.getByText('Nothing planned.').waitFor();
  const back = await patch(page, 'leads', lead.id, { stage_id: 'stage-won' });
  await comeBack(page);
  await page.locator('.next-up').getByText('No date step').waitFor();
  await api(page, 'POST', `/leads/${lead.id}/trash`, { version: back.version });
  await comeBack(page);
  await page.getByText('Nothing planned.').waitFor();
});

test('editing from the page: saved details show at once, a clash warns, and typed text is not lost by accident', { skip }, async () => {
  const [one, two] = [await open('owner', 'client/client-1'), await open('staff', 'client/client-1')];
  for (const page of [one, two]) { await title(page, 'Ada Lark'); await edit(page); }
  await one.route('**/api/clients', async (route) => { await new Promise((done) => setTimeout(done, 1500)); await route.continue(); });
  await one.getByLabel('Service').fill('Saved first');
  await one.getByRole('button', { name: 'Save', exact: true }).click();
  await one.getByRole('region', { name: 'Details' }).getByText('Saved first').waitFor({ timeout: 1000 });
  await one.unrouteAll({ behavior: 'wait' });
  await one.getByRole('region', { name: 'History' }).getByText('Saved first').waitFor(); // and the history has it, without a refresh

  await two.getByLabel('Service').fill('Typed second');
  await two.getByRole('button', { name: 'Save', exact: true }).click();
  await two.getByText('Service: Saved first').waitFor();
  assert.equal(await two.getByLabel('Service').inputValue(), 'Typed second');
  two.once('dialog', (box) => box.dismiss());
  await two.locator('dialog[open]').getByRole('button', { name: 'Close' }).click();
  assert.equal(await two.getByLabel('Service').inputValue(), 'Typed second');

  // The link on a lead asks as well.
  await go(one, 'leads');
  await one.locator('.card .open', { hasText: 'Dev Hart' }).click();
  await one.getByLabel('Where they came from').fill('Half typed');
  one.once('dialog', (box) => box.dismiss());
  await one.getByRole('link', { name: 'Open their page' }).click();
  assert.equal(await one.getByLabel('Where they came from').inputValue(), 'Half typed');
  assert.match(one.url(), /#leads$/);
  assert.deepEqual([...one.errors, ...two.errors], []);
});

test('Trash works from the page, and a trashed, erased or made-up address says so', { skip }, async () => {
  const page = await open('owner', 'clients');
  const { id } = await api(page, 'POST', '/clients', { name: 'Going Away' });
  await go(page, `client/${id}`);
  await title(page, 'Going Away');
  const watching = await open('staff', `client/${id}`);
  await title(watching, 'Going Away');
  await edit(page);
  await page.getByRole('button', { name: 'Move to Trash' }).click();
  await title(page, 'Clients');
  await page.getByText('Going Away is in Trash').waitFor();
  assert.equal(await page.locator('.row', { hasText: 'Going Away' }).count(), 0);
  await comeBack(watching);
  await title(watching, 'Going Away is in Trash');
  await watching.getByRole('link', { name: 'Open Trash' }).click();
  await title(watching, 'Trash');

  const { version } = (await api(page, 'GET', '/trash')).items.find((item) => item.id === id);
  await api(page, 'POST', `/clients/${id}/erase`, { version });
  const said = [];
  // Erased, made up, a lead's id, nothing at all, and nonsense. Another business's id reaches this same place: the server never sends it.
  for (const address of [`client/${id}`, 'client/made-up', 'client/lead-6', 'client/', 'client/%3Cimg%20src=x%3E']) {
    await go(page, 'trash');
    await title(page, 'Trash');
    await go(page, address);
    await title(page, 'No client here');
    said.push(await page.locator('.screen').innerText());
  }
  assert.equal(new Set(said).size, 1, 'all say the same');
  await page.getByRole('link', { name: 'All clients' }).click();
  await title(page, 'Clients');
  assert.deepEqual([...page.errors, ...watching.errors], []);
});

test('only a real web address becomes a link, and nothing typed runs as code', { skip }, async () => {
  const page = await open('owner');
  page.on('dialog', () => page.errors.push('an alert opened'));
  const links = [];
  const { id } = await api(page, 'POST', '/clients', { name: '<b>Link</b>', staff_notes: '<img src=x onerror=alert(1)>', phone: '555-0101 ext 22' });
  // The server already refuses most of these. The page must be safe without it too, so hand it a bad answer.
  let website = '';
  await page.route('**/api/clients', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: (await response.json()).map((client) => (client.id === id ? { ...client, website } : client)) });
  });
  for (website of ['javascript:alert(1)', 'data:text/html,x', 'not a site', 'studio.example', 'https://studio.example/a?b=c']) {
    await go(page, 'trash');
    await title(page, 'Trash');
    await go(page, `client/${id}`);
    await page.getByRole('region', { name: 'Details' }).getByText(website, { exact: true }).waitFor();
    links.push(await page.locator('dd a[target]').evaluateAll((all) => all.map((a) => a.href)));
  }
  await page.unrouteAll({ behavior: 'wait' });
  assert.equal(await page.getByRole('link', { name: '555-0101 ext 22' }).getAttribute('href'), 'tel:5550101');
  assert.deepEqual(links, [[], [], [], ['https://studio.example/'], ['https://studio.example/a?b=c']]);
  assert.deepEqual(page.errors, []);
});

test('the address and the tab never hold a name or an email', { skip }, async () => {
  const page = await open('owner', 'clients');
  await page.locator('.row', { hasText: 'Cleo Park' }).click();
  await title(page, 'Cleo Park');
  for (const text of [page.url(), await page.title()]) assert.doesNotMatch(text, /cleo|park|@|%40/i);
});

test('on a phone: a very long name, a client with nothing filled in, and the way back', { skip }, async () => {
  const page = await open('owner', 'clients', PHONE);
  const long = 'Bartholomew-Fitzgerald'.repeat(5);
  const { id } = await won(page, long, { next_step: 'x'.repeat(150), next_step_date: day(1), value: 1234567.5 });
  await patch(page, 'clients', id, { business: 'y'.repeat(100), email: `${'z'.repeat(50)}@example.com`, website: `https://${'w'.repeat(50)}.example/${'v'.repeat(80)}` });
  await go(page, `client/${id}`);
  await title(page, long);
  assert.ok(await fits(page), 'the long one is too wide');

  const { id: bare } = await api(page, 'POST', '/clients', { name: 'Bare' });
  await go(page, 'clients');
  await page.locator('.row', { hasText: 'Bare' }).tap();
  await title(page, 'Bare');
  assert.match(page.url(), new RegExp(bare));
  for (const text of ['Nothing planned.', 'A next step is planned on a lead, and this client has none open or won.', 'Nothing filled in yet. Choose Edit to add it.', 'No notes yet.', 'No leads yet. A lead shows here once it is won.']) await page.getByText(text).waitFor();
  assert.equal(await page.evaluate(() => scrollY), 0);
  assert.ok(await fits(page));
  await page.getByRole('link', { name: 'All clients' }).tap();
  await title(page, 'Clients');
  assert.deepEqual(page.errors, []);
});

test('with only a keyboard: open, edit, and come back to the same person', { skip }, async () => {
  const page = await open('owner', 'clients');
  for (let i = 0; i < 25; i++) await api(page, 'POST', '/clients', { name: `Kay ${String(i).padStart(2, '0')}` });
  await page.reload();
  await page.locator('.row', { hasText: 'Kay 20' }).focus();
  await page.keyboard.press('Enter');
  await title(page, 'Kay 20');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'main');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'All clients');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await page.getByLabel('Phone').fill('555-0177');
  await page.keyboard.press('Enter');
  await page.getByRole('link', { name: '555-0177' }).waitFor();
  await page.getByRole('region', { name: 'History' }).getByText('555-0177').waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Edit');
  await page.goBack();
  await title(page, 'Clients');
  const row = page.locator('.row', { hasText: 'Kay 20' });
  await page.waitForFunction(() => document.activeElement.textContent.startsWith('Kay 20'));
  const box = await row.boundingBox();
  assert.ok(box.y > 0 && box.y + box.height < 850, 'their row is on screen');
});

test('a slow answer for one client never lands on the next one', { skip }, async () => {
  const page = await open('owner', 'clients');
  await page.locator('.row').first().waitFor();
  let slow = true;
  await page.route('**/api/leads', async (route) => { if (slow) { slow = false; await new Promise((done) => setTimeout(done, 1200)); } await route.continue(); });
  await go(page, 'client/client-1');
  await page.waitForTimeout(100);
  await go(page, 'client/client-2');
  await title(page, 'Ben Moss');
  await page.waitForTimeout(1500);
  await title(page, 'Ben Moss');
  await page.unrouteAll({ behavior: 'wait' });
  assert.deepEqual(page.errors, []);
});

test('a next step can be finished, changed and planned from the page, and the history has it', { skip }, async () => {
  const page = await open('staff', 'client/client-4');
  await title(page, 'Dev Hart');
  const box = page.getByRole('region', { name: "What's next" });
  const past = page.getByRole('region', { name: 'History' });
  await patch(page, 'leads', 'lead-6', { next_step: 'Send the proofs', next_step_date: day(-2) });
  await comeBack(page);
  await box.getByRole('button', { name: 'Done' }).click();
  await page.locator('dialog[open]').getByRole('button', { name: 'Cancel' }).click();
  await box.getByText('Send the proofs').waitFor(); // a slip of the thumb loses nothing
  await box.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Mark as done' }).click();
  await box.getByText('Send the proofs').waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => document.activeElement.id), 'main');
  await past.getByText('Next step finished or removed: Send the proofs').waitFor();
  assert.match(await past.locator('li').first().innerText(), /^Sam Staff changed lead Dev Hart\n+Next step finished or removed: Send the proofs\n+\w+ \d+, \d{4}/);

  await box.getByRole('button', { name: 'Plan a next step' }).click();
  assert.equal(await page.evaluate(() => document.activeElement.name), 'next_step');
  assert.deepEqual(await page.locator('dialog[open] :is(input, select, textarea)').evaluateAll((all) => all.map((one) => one.name)), ['next_step', 'next_step_date'], 'only what and when');
  await page.keyboard.type('Book the shoot');
  await page.getByLabel('Next step date').fill(day(4));
  await page.keyboard.press('Enter');
  await box.getByText('Book the shoot').waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.id), 'main', 'the keyboard is not lost');
  await box.getByRole('button', { name: 'Change' }).click();
  assert.equal(await page.getByLabel('Next step date').inputValue(), day(4));
  // Someone else changes another box meanwhile. This only saves the step, so nothing clashes and theirs stays.
  await patch(page, 'leads', 'lead-6', { source: 'Changed elsewhere' });
  await page.getByLabel('Next step', { exact: true }).fill('Book the big shoot');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await box.getByText('Book the big shoot').waitFor();
  assert.equal((await api(page, 'GET', '/leads')).find((lead) => lead.id === 'lead-6').source, 'Changed elsewhere');
  // The same box changed by both does warn, and keeps the small form.
  await box.getByRole('button', { name: 'Change' }).click();
  await patch(page, 'leads', 'lead-6', { next_step: 'Their step' });
  await page.getByLabel('Next step', { exact: true }).fill('My step');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByText('Next step: Their step').waitFor();
  await page.getByRole('button', { name: 'Use the saved version' }).click();
  assert.equal(await page.locator('dialog[open] input').count(), 2);
  assert.equal(await page.getByLabel('Next step', { exact: true }).inputValue(), 'Their step');
  await page.locator('dialog[open]').getByRole('button', { name: 'Close' }).click();
  await comeBack(page);
  await box.getByText('Their step').waitFor();

  // Someone only moves the lead's card, or changes another box: Done still works.
  await patch(page, 'leads', 'lead-6', { next_step: 'Moved meanwhile' });
  await comeBack(page);
  await box.getByText('Moved meanwhile').waitFor();
  await box.getByRole('button', { name: 'Done' }).click();
  await patch(page, 'leads', 'lead-6', { source: 'Another box' });
  await page.getByRole('button', { name: 'Mark as done' }).click();
  await box.getByText('Moved meanwhile').waitFor({ state: 'detached' });
  await patch(page, 'leads', 'lead-6', { next_step: 'One more' });
  await comeBack(page);
  await box.getByText('One more').waitFor();

  // Someone else changes the step first: Done says so and leaves their step alone.
  await box.getByRole('button', { name: 'Done' }).click();
  await patch(page, 'leads', 'lead-6', { next_step: 'Their newer step' });
  await page.getByRole('button', { name: 'Mark as done' }).click();
  await page.getByText('Someone else changed this lead').waitFor();
  await box.getByText('Their newer step').waitFor();
  assert.equal(await page.locator('dialog[open]').count(), 0);
  assert.equal((await api(page, 'GET', '/leads')).find((lead) => lead.id === 'lead-6').next_step, 'Their newer step');
  assert.deepEqual(page.errors, []);
});

test('a long history from two records comes in order, nothing missing or twice, 50 at a time', { skip }, async () => {
  const page = await open('owner', 'clients');
  const { lead, id } = await won(page, 'Long Past');
  for (let i = 0; i < 70; i++) await (i % 3 ? patch(page, 'clients', id, { service: `s${i}` }) : patch(page, 'leads', lead.id, { source: `s${i}` }));
  await go(page, `client/${id}`);
  const lines = page.locator('.panel .history li');
  await lines.nth(49).waitFor();
  assert.equal(await lines.count(), 50);
  await page.getByRole('button', { name: 'Show older' }).click();
  await lines.nth(69).waitFor();
  const seen = (await page.locator('.panel .history ins').allTextContents()).filter((text) => /^s\d+$/.test(text));
  assert.deepEqual(seen, Array.from({ length: 70 }, (_, i) => `s${69 - i}`));
  assert.equal(await page.getByRole('button', { name: 'Show older' }).count(), 0);
});

test('a form opens at its top, even after the last one was scrolled down', { skip }, async () => {
  const page = await open('owner', 'client/client-4', PHONE);
  await edit(page);
  await page.evaluate(() => { document.getElementById('dialog').scrollTop = 400; });
  await page.locator('dialog[open]').getByRole('button', { name: 'Close' }).click();
  await page.getByRole('region', { name: 'Leads' }).getByRole('button', { name: /Dev Hart/ }).click();
  assert.equal(await page.evaluate(() => document.getElementById('dialog').scrollTop), 0);
});

test('pressing Back with a form open, then saving, shows the change on the screen they landed on', { skip }, async () => {
  const page = await open('owner', 'clients/active');
  const { id } = await api(page, 'POST', '/clients', { name: 'Back Saver' });
  const save = () => page.getByRole('button', { name: 'Save', exact: true }).click();
  await comeBack(page);
  const row = page.locator('.row', { hasText: 'Back Saver' });
  await row.click();
  await page.getByRole('link', { name: 'Active clients' }).waitFor(); // back goes to the list they came from
  await edit(page);
  await page.getByLabel('Service').fill('Saved after Back');
  await page.goBack();
  await title(page, 'Active clients');
  await save();
  await row.getByText('Saved after Back').waitFor();

  await row.click();
  await edit(page);
  await page.goBack();
  await title(page, 'Active clients');
  await page.getByRole('button', { name: 'Move to Trash' }).click();
  await row.waitFor({ state: 'detached' });

  await go(page, 'leads');
  const card = page.locator('.card .open', { hasText: 'Dev Hart' });
  await card.click();
  await page.getByRole('link', { name: 'Open their page' }).click();
  await page.getByRole('region', { name: 'Leads' }).getByRole('button', { name: /Dev Hart/ }).click();
  await page.getByLabel('Next step', { exact: true }).fill('Step after Back');
  await page.goBack();
  await title(page, 'Leads');
  await save();
  await card.getByText('Step after Back').waitFor();
  await card.click();
  await page.getByLabel('Next step', { exact: true }).fill('And once more');
  await save();
  await card.getByText('And once more').waitFor(); // no warning about their own save

  // And the other way: a form opened on the board, saved on a client's page.
  await go(page, 'client/client-4');
  await title(page, 'Dev Hart');
  await go(page, 'leads');
  await card.click();
  await page.getByLabel('Next step', { exact: true }).fill('From the board');
  await page.goBack();
  await title(page, 'Dev Hart');
  await save();
  await page.locator('.next-up').getByText('From the board').waitFor();
  assert.ok(id);
  assert.deepEqual(page.errors, []);
});

test("what's next puts several leads in order: soonest first, no date after those, the renewal last", { skip }, async () => {
  const page = await open('owner', 'clients');
  const email = 'several@example.com';
  const { id } = await won(page, 'Several', { email, next_step: 'Third', next_step_date: day(20) });
  for (const [what, when] of [['First', day(-3)], ['No date yet', ''], ['Second', day(5)]]) assert.equal((await won(page, `Several ${what}`, { email, next_step: what, next_step_date: when })).id, id);
  await patch(page, 'clients', id, { renewal_date: day(1) });
  await go(page, `client/${id}`);
  await title(page, 'Several');
  assert.deepEqual((await planned(page)).map(([what]) => what), ['First', 'Second', 'Third', 'No date yet', 'Renewal']);
  await page.locator('.next-up').getByText('Lead: Several Second').waitFor();
  // Done finishes the one beside it, and only that one.
  await page.locator('.next-up li', { hasText: 'Second' }).getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Mark as done' }).click();
  await page.getByText('Lead: Several Second').waitFor({ state: 'detached' });
  assert.deepEqual((await planned(page)).map(([what]) => what), ['First', 'Third', 'No date yet', 'Renewal']);
});

test('a slow save never closes the next form, and an old answer never replaces a newer one', { skip }, async () => {
  const page = await open('owner', 'client/client-2');
  await title(page, 'Ben Moss');
  await edit(page);
  await page.getByLabel('Service').fill('Slow save');
  let letGo;
  const until = new Promise((done) => { letGo = done; });
  await page.route('**/api/clients/client-2', async (route) => { await until; await route.continue(); });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  page.once('dialog', (box) => box.accept());
  await page.locator('dialog[open]').getByRole('button', { name: 'Close' }).click();
  // Edit again waits for that save, so it never opens the old details. Any other form opens at once.
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.locator('dialog[open]').getByText('Opening Ben Moss...').waitFor();
  await page.locator('dialog[open]').getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Add someone' }).click();
  await page.getByRole('button', { name: 'New client' }).click();
  await page.getByLabel('Phone').fill('555-0142');
  letGo();
  await page.getByRole('region', { name: 'Details' }).getByText('Slow save').waitFor();
  assert.equal(await page.locator('dialog[open]').getByLabel('Phone').inputValue(), '555-0142');
  page.once('dialog', (box) => box.accept());
  await page.locator('dialog[open]').getByRole('button', { name: 'Close' }).click();
  await page.unrouteAll({ behavior: 'wait' });

  // Two refreshes: the first one's answer is older and lands last.
  let first = true, answer;
  const later = new Promise((done) => { answer = done; });
  let held;
  const taken = new Promise((done) => { held = done; });
  await page.route('**/api/leads', async (route) => { await route.continue(); });
  await page.route('**/api/clients', async (route) => {
    const response = await route.fetch();
    if (first) { first = false; held(); await later; }
    await route.fulfill({ response });
  });
  await page.evaluate(async () => { window.one = (await import('/client.js')).reload(); });
  await taken;
  const other = await open('staff');
  await patch(other, 'clients', 'client-2', { service: 'Newest' });
  await comeBack(page);
  await page.getByRole('region', { name: 'Details' }).getByText('Newest').waitFor();
  answer();
  await page.evaluate(() => window.one);
  await page.getByRole('region', { name: 'Details' }).getByText('Newest').waitFor({ timeout: 500 });
  await page.unrouteAll({ behavior: 'wait' });
});

test('the history: a failed load can be tried again, quick saves all show, and older lines stay open', { skip }, async () => {
  const page = await open('owner', 'clients');
  const { id } = await api(page, 'POST', '/clients', { name: 'History Hal' });
  const past = page.getByRole('region', { name: 'History' });
  await page.route('**/api/history*', (route) => route.abort());
  await go(page, `client/${id}`);
  await past.getByRole('button', { name: 'Try again' }).waitFor();
  await page.unrouteAll({ behavior: 'wait' });
  await past.getByRole('button', { name: 'Try again' }).click();
  await past.getByText('Olive Owner').waitFor();
  assert.equal(await past.getByRole('button', { name: 'Try again' }).count(), 0);

  // Two saves in a row while the history is slow. The second one must not go missing.
  await page.route('**/api/history*', async (route) => { await new Promise((done) => setTimeout(done, 1200)); await route.continue(); });
  for (const text of ['Quick one', 'Quick two']) {
    await edit(page);
    await page.getByLabel('Service').fill(text);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByRole('region', { name: 'Details' }).getByText(text).waitFor();
  }
  await past.locator('ins', { hasText: 'Quick two' }).waitFor();
  await page.unrouteAll({ behavior: 'wait' });

  for (let i = 0; i < 60; i++) await patch(page, 'clients', id, { phone: `555-${1000 + i}` });
  await comeBack(page);
  await past.getByRole('button', { name: 'Show older' }).click();
  await past.locator('li').nth(62).waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.tagName), 'LI');
  await patch(page, 'clients', id, { service: 'By someone else' });
  await comeBack(page);
  await past.locator('ins', { hasText: 'By someone else' }).waitFor();
  assert.ok(await past.locator('li').count() >= 63, 'the older lines stay open');
});

test('planning a step picks the lead still being worked on, not the finished one', { skip }, async () => {
  const page = await open('owner', 'clients');
  const email = 'two.jobs@example.com';
  const { id } = await won(page, 'Finished Job', { email });
  const { lead } = await won(page, 'Live Job', { email });
  for (let i = 0; i < 3; i++) await api(page, 'POST', '/leads', { name: `Above ${i}`, stage_id: 'stage-talking' }); // so its card sits lower in its column than the finished one
  await patch(page, 'leads', lead.id, { stage_id: 'stage-talking' });
  assert.equal((await api(page, 'GET', '/leads')).find((one) => one.id === lead.id).client_id, id);
  await go(page, `client/${id}`);
  await page.getByRole('button', { name: 'Plan a next step' }).click();
  await page.getByRole('heading', { name: 'Next step for Live Job' }).waitFor();
});
