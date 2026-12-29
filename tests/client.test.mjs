// One client's page, used the way a person would.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { api, day, open, skip, startApp, stopApp } from './browser.mjs';
import { comeBack, edit, go, listed, patch, planned, title, won } from './client.mjs';

before(startApp);
after(stopApp);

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

test('a refresh from before a save, still waiting for the leads, does not bring the old details back', { skip }, async () => {
  const page = await open('owner', 'client/client-4');
  await title(page, 'Dev Hart');
  const details = page.getByRole('region', { name: 'Details' });
  let letGo;
  const held = new Promise((go) => { letGo = go; });
  const both = listed(page, '/api/clients', 2); // the menu's count asks for it too
  await page.route('**/api/leads', async (route) => { const response = await route.fetch(); await held; await route.fulfill({ response }); });
  await page.evaluate(() => { dispatchEvent(new Event('focus')); }); // coming back to the window refreshes the page
  await both;

  await page.route('**/api/clients', (route) => route.abort()); // so no newer list can put it right
  await edit(page);
  await page.getByLabel('Service').fill('Just saved');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await details.getByText('Just saved').waitFor();
  const leads = listed(page, '/api/leads', 1);
  letGo();
  await leads;
  await page.waitForTimeout(300); // time to draw the old details, if it is going to
  assert.equal(await details.getByText('Just saved').count(), 1, 'it is saved, so it stays');
  assert.deepEqual(page.errors, []);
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

test('extending a renewal asks on Edit and Plan and dates, and only a yes moves the end', { skip }, async () => {
  const page = await open('owner', 'clients');
  await api(page, 'POST', '/plans', { name: 'Care', items: [{ name: 'Blog', monthly: 2 }] });
  const { id } = await api(page, 'POST', '/clients', { name: 'Date Check', start_date: day(-2), renewal_date: day(10), end_date: day(10) });
  const saved = async () => (await api(page, 'GET', '/clients')).find((item) => item.id === id);
  const button = (name) => page.getByRole('button', { name, exact: true });
  await page.evaluate((id) => { location.hash = 'client/' + id; }, id);
  await title(page, 'Date Check');
  await edit(page);
  await page.getByLabel('Renewal date').fill(day(20));
  await button('Save').click();
  await button('Keep the end date').click();
  await page.locator('dialog').waitFor({ state: 'hidden' });
  assert.equal((await saved()).end_date, day(10));
  assert.equal((await saved()).renewal_date, day(20));
  await patch(page, 'clients', id, { renewal_date: day(10) });
  await page.evaluate(() => { location.hash = 'month'; });
  await button('Date Check').click();
  await button('Plan and dates').click();
  await page.getByLabel('Renewal date').fill(day(25));
  await button('Save').click();
  await button('Move the end date').waitFor();
  assert.equal((await saved()).end_date, day(10));
  await button('Move the end date').click();
  await page.locator('dialog').waitFor({ state: 'hidden' });
  assert.equal((await saved()).end_date, day(25));
  assert.equal((await saved()).renewal_date, day(25));
});

test('after a conflict, moving the end date needs a new yes for a different renewal', { skip }, async () => {
  const page = await open('staff', 'clients');
  const { id } = await api(page, 'POST', '/clients', { name: 'Renew Again', renewal_date: day(10), end_date: day(10) });
  await go(page, 'client/' + id);
  await title(page, 'Renew Again');
  await edit(page);
  const button = (name) => page.getByRole('button', { name, exact: true });
  await page.getByLabel('Renewal date').fill(day(20));
  await patch(page, 'clients', id, { business: 'Elsewhere' });
  await button('Save').click();
  await button('Move the end date').click();
  await button('Keep mine and save').waitFor();
  await page.getByLabel('Renewal date').fill(day(30));
  await button('Keep mine and save').click();
  await button('Move the end date').click();
  await page.locator('dialog').waitFor({ state: 'hidden' });
  const saved = (await api(page, 'GET', '/clients')).find((one) => one.id === id);
  assert.deepEqual([saved.renewal_date, saved.end_date, saved.business], [day(30), day(30), 'Elsewhere']);
  await page.close();
});

test('a win with no plan or person offers the existing Edit form at Plan without filling dates', { skip }, async () => {
  const owner = await open('owner');
  await api(owner, 'POST', '/plans', { name: 'Kickoff', items: [{ name: 'Call', monthly: 1 }] });
  const { id } = await won(owner, 'Fresh Win');
  const client = async () => (await api(owner, 'GET', '/clients')).find((item) => item.id === id);
  const before = await client();
  const staff = await open('staff', 'client/' + id);
  const choose = staff.getByRole('button', { name: 'Choose plan and person' });
  await choose.click();
  assert.equal(await staff.evaluate(() => document.activeElement.name), 'plan_id');
  assert.equal(await staff.getByLabel('Start date').inputValue(), before.start_date);
  await staff.locator('#field-plan_id').selectOption({ label: 'Kickoff' });
  await staff.locator('#field-looked_after_by').selectOption({ label: 'Sam Staff' });
  await staff.getByRole('button', { name: 'Save', exact: true }).click();
  await staff.locator('dialog').waitFor({ state: 'hidden' });
  await choose.waitFor({ state: 'detached' });
  const after = await client();
  assert.ok(after.plan_id && after.looked_after_by);
  for (const key of ['start_date', 'renewal_date', 'end_date']) assert.equal(after[key], before[key]);
});
