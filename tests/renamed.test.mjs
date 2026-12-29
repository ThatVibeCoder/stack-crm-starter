// The screens when a business has renamed, reordered, recolored and added stages. Nothing may depend on a name.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { PHONE, api, base, count, day, open, skip, startApp, stopApp } from './browser.mjs';

const LONG = 'Waiting on the signed contract and the deposit';
before(() => startApp({ sql: [
  'UPDATE stages SET name = id', // names can't repeat, not even halfway through a swap
  // The cruelest case: the open one is called Won, the lost one New, and the won one something else. The lost one comes first.
  `UPDATE stages SET name = CASE id WHEN 'stage-new' THEN 'Won' WHEN 'stage-lost' THEN 'New' WHEN 'stage-won' THEN 'Booked' WHEN 'stage-talking' THEN '${LONG}' ELSE 'Lost' END,
     color = CASE id WHEN 'stage-new' THEN 'pink' ELSE color END, position = CASE id WHEN 'stage-lost' THEN 0 ELSE position END`,
  "INSERT INTO stages (id, account_id, name, kind, color, position) VALUES ('stage-extra', 'acct-demo', 'Extra', 'open', 'purple', 2.5)",
] }));
after(stopApp);

const column = (page, name) => page.getByRole('region', { name, exact: true });
const about = (page) => page.locator('.heading p').textContent();
async function drag(page, name, to) {
  const card = page.locator('.card', { hasText: name });
  await card.scrollIntoViewIfNeeded();
  const from = await card.boundingBox();
  const box = await column(page, to).boundingBox();
  await page.mouse.move(from.x + 40, from.y + 20);
  await page.mouse.down();
  await page.mouse.move(from.x + 60, from.y + 30, { steps: 3 });
  await page.mouse.move(box.x + box.width / 2, from.y + 20, { steps: 8 });
  await page.mouse.up();
}

test('add a lead, win it, and the totals and the menu counts follow the kind of stage', { skip }, async () => {
  const page = await open('owner', 'leads', { viewport: { width: 1700, height: 900 } });
  const names = await page.locator('.column').evaluateAll((all) => all.map((one) => one.ariaLabel));
  assert.deepEqual(names, ['New', 'Won', LONG, 'Extra', 'Lost', 'Booked']);
  const leads = await api(page, 'GET', '/leads');
  const open_ = leads.filter((lead) => !['stage-won', 'stage-lost'].includes(lead.stage_id));
  const worth = (more) => `$${(open_.reduce((sum, lead) => sum + lead.value, 0) + more).toLocaleString('en-US')}`;
  assert.equal(await about(page), `${leads.length} leads, ${open_.length} in play, worth ${worth(0)}`);
  await count(page, 'leads', open_.length);

  await page.getByRole('button', { name: 'Add lead' }).click();
  const stage = page.getByLabel('Stage');
  assert.equal(await stage.locator('option:checked').textContent(), 'Won', 'starts in the first open stage, whatever it is called');
  assert.deepEqual(await stage.locator('option').allTextContents(), ['New', 'Won', LONG, 'Extra', 'Lost'], 'the real won stage is not offered');
  await page.getByLabel('Name', { exact: true }).fill('Rena Named');
  await page.getByLabel('Value in dollars').fill('500');
  await page.getByLabel('Next step date').fill(day(1));
  await page.locator('dialog button[type=submit]').click();
  await column(page, 'Won').getByText('Rena Named').waitFor();
  assert.equal(await about(page), `${leads.length + 1} leads, ${open_.length + 1} in play, worth ${worth(500)}`);
  await count(page, 'leads', open_.length + 1);

  const clients = (await api(page, 'GET', '/clients')).length;
  await drag(page, 'Rena Named', 'Booked');
  await page.getByText('Rena Named is now a client too.').waitFor();
  await column(page, 'Booked').getByText('Rena Named').waitFor();
  assert.equal(await about(page), `${leads.length + 1} leads, ${open_.length} in play, worth ${worth(0)}`);
  await count(page, 'leads', open_.length);
  await count(page, 'clients', clients + 1);
  await page.goto(`${base}/#leads/due`);
  await page.getByRole('heading', { name: 'Due soon' }).waitFor();
  assert.equal(await page.locator('.card', { hasText: 'Rena Named' }).count(), 0, 'a won lead is not due');
  assert.deepEqual(page.errors, []);
});

test('Find, Trash, the empty hint, a clash and going back all show the new names', { skip }, async () => {
  const page = await open('owner', 'leads/no-next-step', { viewport: { width: 1700, height: 900 } });
  await column(page, 'Booked').getByText('Drop a lead here and it becomes a client.').waitFor();
  assert.equal(await page.getByText('Drop a lead here').count(), 1);
  const lead = await api(page, 'POST', '/leads', { name: 'Nia Names', stage_id: 'stage-extra' });
  await page.keyboard.press('/');
  await page.getByRole('combobox', { name: 'Find anyone' }).fill('nia names');
  await page.getByText('Lead, Extra').waitFor();
  await page.keyboard.press('Enter');
  assert.equal(await page.getByLabel('Stage').inputValue(), 'stage-extra');
  // Someone else moves it while this form is open.
  await api(page, 'PATCH', `/leads/${lead.id}`, { version: lead.version, changes: { stage_id: 'stage-proposal' } });
  await page.getByLabel('Stage').selectOption({ label: LONG });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByText('Stage: Lost', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Keep mine and save' }).click();
  await column(page, LONG).getByText('Nia Names').waitFor();

  await page.route('**/api/leads/*', (route) => route.abort());
  await drag(page, 'Nia Names', 'Extra');
  await page.getByText(`Nia Names went back to ${LONG}.`).waitFor();
  await page.unrouteAll({ behavior: 'wait' });
  const now = (await api(page, 'GET', '/leads')).find((one) => one.id === lead.id);
  await api(page, 'POST', `/leads/${lead.id}/trash`, { version: now.version });
  await page.goto(`${base}/#trash`);
  await page.getByText(`Lead, was in ${LONG}`).waitFor();
  assert.deepEqual(page.errors, []);
});

test('a client\'s page goes by the kind of stage too: what is next, planning, their leads and a lost lead', { skip }, async () => {
  const page = await open('owner', 'clients');
  const make = async (name, stage_id, step) => {
    const lead = await api(page, 'POST', '/leads', { name, email: 'three.jobs@example.com' });
    await api(page, 'PATCH', `/leads/${lead.id}`, { version: lead.version, changes: { stage_id: 'stage-won' } });
    const won = (await api(page, 'GET', '/leads')).find((one) => one.id === lead.id);
    const { error } = await api(page, 'PATCH', `/leads/${lead.id}`, { version: won.version, changes: { stage_id, ...step } });
    assert.equal(error, undefined);
    return won.client_id;
  };
  const id = await make('Finished Job', 'stage-won');
  assert.equal(await make('Live Job', 'stage-new'), id);
  assert.equal(await make('Gone Job', 'stage-lost', { next_step: 'Not shown' }), id);
  await page.goto(`${base}/#client/${id}`);
  const next = page.getByRole('region', { name: "What's next" });
  await next.getByText('Nothing planned.').waitFor();
  assert.equal(await next.getByText('Not shown').count(), 0, 'the lost lead, now called New, is left out');
  const theirs = page.getByRole('region', { name: 'Leads', exact: true }).locator('button');
  assert.deepEqual(await theirs.locator('strong').allTextContents(), ['Gone Job', 'Live Job', 'Finished Job'], 'in the order of the columns');
  assert.deepEqual(await theirs.locator('.stage').allTextContents(), ['New', 'Won', 'Booked']);
  assert.equal(new Set(await theirs.locator('.stage').evaluateAll((all) => all.map((one) => getComputedStyle(one, '::before').backgroundColor))).size, 3);

  await next.getByRole('button', { name: 'Plan a next step' }).click();
  await page.getByRole('heading', { name: 'Next step for Live Job' }).waitFor();
  const live = (await api(page, 'GET', '/leads')).find((one) => one.name === 'Live Job');
  await api(page, 'PATCH', `/leads/${live.id}`, { version: live.version, changes: { stage_id: 'stage-lost' } });
  await page.getByLabel('Next step', { exact: true }).fill('Too late');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByText("Saved, but Live Job is in New now, so the step doesn't show here.").waitFor();
  assert.deepEqual(page.errors, []);
});

test('every stage has its own color, and a long name fits on a phone', { skip }, async () => {
  const page = await open('staff', 'leads', PHONE);
  const dots = await page.locator('.column h2').evaluateAll((all) => all.map((one) => getComputedStyle(one, '::before').backgroundColor));
  assert.equal(new Set(dots).size, 6);
  assert.ok(!dots.includes('rgba(0, 0, 0, 0)'), 'none is invisible');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  for (const h2 of await page.locator('.column h2').all()) assert.ok(await h2.evaluate((one) => one.scrollWidth <= one.clientWidth));
});
