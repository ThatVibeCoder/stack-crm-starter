// Changing things from one client's page: next steps, history, forms, and saves that come back late.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { PHONE, api, day, open, skip, startApp, stopApp } from './browser.mjs';
import { comeBack, edit, go, patch, planned, title, won } from './client.mjs';

before(startApp);
after(stopApp);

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
  await edit(page);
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
  for (let i = 0; i < 3; i++) await api(page, 'POST', '/leads', { name: `Above ${i}`, stage: 'Talking' }); // so its card sits lower in its column than the finished one
  await patch(page, 'leads', lead.id, { stage: 'Talking' });
  assert.equal((await api(page, 'GET', '/leads')).find((one) => one.id === lead.id).client_id, id);
  await go(page, `client/${id}`);
  await page.getByRole('button', { name: 'Plan a next step' }).click();
  await page.getByRole('heading', { name: 'Next step for Live Job' }).waitFor();
});
