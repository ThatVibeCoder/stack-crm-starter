// Uses the app the way a person does: `npm start` with a fresh database, in the real Chrome or Edge on this computer.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { ROOT } from '../scripts/lib.mjs';
import { PHONE, api, base, newWindow, open, otherPort, skip, startApp, stopApp } from './browser.mjs';

before(() => startApp({ portTaken: true })); // ours must move over and open itself
after(stopApp);

const cardIn = (page, stage, name) => page.locator(`.column[aria-label="${stage}"] .card`, { hasText: name });
const settled = (page) => page.waitForFunction(() => !document.querySelector('.card[aria-busy=true]'));
async function drag(page, name, stage) {
  const from = await page.locator('.card', { hasText: name }).boundingBox();
  const to = await page.locator(`.column[aria-label="${stage}"]`).boundingBox();
  await page.mouse.move(from.x + 40, from.y + 20);
  await page.mouse.down();
  await page.mouse.move(from.x + 60, from.y + 30, { steps: 3 });
  await page.mouse.move(to.x + to.width / 2, to.y + 400, { steps: 8 });
  await page.mouse.up();
}

test('nobody gets in without signing in', { skip }, async () => {
  for (const path of ['/', '/app.js', '/index.html', '/example-clients.csv', '/api/clients']) assert.equal((await fetch(base + path)).status, 401, path);
  const page = await newWindow();
  await page.goto(base);
  await page.getByText('Nico Not-On-The-Team').click();
  await page.getByText('is not on this team').waitFor();
});

test('npm start moves over when another app has the port', { skip }, async () => {
  assert.equal(await (await fetch(`http://127.0.0.1:${otherPort}`)).text(), 'another app');
  assert.notEqual(new URL(base).port, String(otherPort));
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
  for (const page of [one, two]) {
    await page.locator('.row', { hasText: 'Ada Lark' }).click();
    await page.getByRole('button', { name: 'Edit' }).click();
  }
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
  await one.getByRole('button', { name: 'Edit' }).click();
  await one.getByLabel('Phone').fill('555-7777');
  await one.getByRole('button', { name: 'Save' }).click();
  await one.locator('dialog[open]').waitFor({ state: 'detached' });
  await two.getByLabel('Service').fill('Kept on purpose');
  await two.getByRole('button', { name: 'Save', exact: true }).click();
  await two.getByRole('button', { name: 'Keep mine and save' }).click();
  await two.getByText('Saved.').waitFor();
  await two.getByRole('button', { name: 'Edit' }).click();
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
  await page.getByRole('button', { name: 'Edit' }).click();
  await page.getByRole('button', { name: 'Move to Trash' }).click();
  await page.getByText('is in Trash').waitFor();
  await page.goto(`${base}/#trash`);
  const row = page.locator('.row', { hasText: name });
  await row.getByText('Moved here by Olive Owner').waitFor();
  await row.getByRole('button', { name: 'Restore' }).click();
  await page.getByText('Trash is empty').waitFor();
  await page.goto(`${base}/#clients`);
  await page.locator('.row', { hasText: name }).click();
  await page.getByRole('button', { name: 'Edit' }).click();
  assert.equal(await page.getByRole('textbox', { name: 'Staff notes' }).inputValue(), 'Keep this note');
  assert.deepEqual(page.errors, []);
});

test('import shows a preview, then adds, and the full copy downloads', { skip }, async () => {
  const page = await open('owner', 'clients');
  const csv = readFileSync(`${ROOT}public/example-clients.csv`);
  for (const expected of ['2 to add', '0 to add']) {
    await page.getByRole('button', { name: 'Import' }).click();
    await page.getByLabel('CSV file').setInputFiles({ name: 'people.csv', mimeType: 'text/csv', buffer: csv });
    await page.getByText(expected).waitFor();
    if (expected === '2 to add') { await page.getByRole('button', { name: 'Add 2 clients' }).click(); await page.getByText('Added 2 clients.').waitFor(); } else await page.getByRole('button', { name: 'Close', exact: true }).click();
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

test('a very full Trash is emptied in groups, leads first, and says how far it got if it stops', { skip }, async () => {
  const page = await open('owner');
  const items = Array.from({ length: 2_100 }, (_, i) => ({ type: i % 2 ? 'leads' : 'clients', id: crypto.randomUUID(), version: 2, name: `Gone ${i}`, stage_id: 'stage-new', deleted_by: 'Sam Staff', deleted_at: '2026-12-01T15:00:00.000Z' }));
  let sent = [];
  let stopAt = 1;
  await page.route('**/api/trash', (route) => route.fulfill({ json: { items } }));
  await page.route('**/api/trash/empty', (route) => {
    if (sent.length === stopAt) return route.abort();
    const body = route.request().postData();
    assert.ok(JSON.parse(body).items.length <= 2000 && body.length < 1_500_000, 'the server refuses anything too big');
    sent.push(JSON.parse(body).items);
    return route.fulfill({ json: { erased: sent.at(-1).length - 1, left: 1 } });
  });
  await page.goto(`${base}/#trash`);
  await page.getByRole('button', { name: 'Empty Trash' }).click();
  const yes = page.locator('dialog').getByRole('button', { name: 'Delete forever' });
  await yes.click();
  await page.getByText(/Deleted 1999 forever, then it stopped\. Couldn't reach the app.*Try again to delete the rest/).waitFor();
  sent = [];
  stopAt = -1;
  await yes.click();
  await page.getByText(/^Deleted \d+ forever\. \d+ stayed/).waitFor();
  const all = sent.flat();
  assert.deepEqual(all.map((item) => item.id).sort(), items.map((item) => item.id).sort());
  // Erasing a client changes the leads linked to it, so those leads have to be gone by then.
  assert.ok(all.findLastIndex((item) => item.type === 'leads') < all.findIndex((item) => item.type === 'clients'));
});

test('Delete forever says that records in the owner\'s own tables go along, only when they do', { skip }, async () => {
  const page = await open('owner');
  const items = [['clients', 'Cleo Client'], ['leads', 'Lee Lead']].map(([type, name]) => ({ type, id: name, version: 2, name, stage_id: 'stage-new', deleted_by: 'Sam Staff', deleted_at: '2026-12-01T15:00:00.000Z' }));
  const warning = /This also deletes their records in tables you added\./;
  let takesAlong;
  await page.route('**/api/trash', (route) => route.fulfill({ json: { items, takesAlong } }));
  for (const [along, expected] of [[[], [false, false, false]], [['clients'], [true, false, true]], [['clients', 'leads'], [true, true, true]]]) {
    takesAlong = along;
    await page.goto(`${base}/#history`);
    await page.goto(`${base}/#trash`);
    const says = async (button) => {
      await button.click();
      const text = await page.locator('dialog[open]').textContent();
      assert.match(text, /can't be undone/);
      await page.locator('dialog[open]').getByRole('button', { name: 'Cancel' }).click();
      return warning.test(text);
    };
    const one = (name) => page.locator('.row', { hasText: name }).getByRole('button', { name: 'Delete forever' });
    assert.deepEqual([await says(one('Cleo Client')), await says(one('Lee Lead')), await says(page.getByRole('button', { name: 'Empty Trash' }))], expected, along.join());
  }
});

test('a second lead waits for Restore and link, from the board or the form', { skip }, async () => {
  for (const who of ['owner', 'staff']) {
    const page = await open(who, 'leads', who === 'staff' ? PHONE : { viewport: { width: 1440, height: 850 } });
    const email = `repeat-${who}@example.com`;
    const client = await api(page, 'POST', '/clients', { name: 'First visit', email });
    await api(page, 'POST', `/clients/${client.id}/trash`, { version: 1 });
    const lead = await api(page, 'POST', '/leads', { name: `Return ${who}`, email, stage_id: 'stage-proposal' });
    await page.reload();
    const card = cardIn(page, 'Proposal', lead.name);
    await card.waitFor();
    const button = (name) => page.getByRole('button', { name, exact: true });
    if (who === 'owner') await drag(page, lead.name, 'Won');
    else {
      await card.locator('.open').press('Enter');
      await page.getByLabel('Stage').selectOption('Won');
      await page.getByLabel('Where they came from').fill('Repeat call');
      await button('Save').press('Enter');
      await button('Keep editing').press('Enter');
      assert.equal(await page.getByLabel('Where they came from').inputValue(), 'Repeat call');
      await button('Save').press('Enter');
    }
    await page.getByText(/First visit.*in Trash/).waitFor();
    if (who === 'staff') { // the question goes away once the lead isn't being won
      await page.getByLabel('Stage').selectOption('Lost');
      await button('Restore and link').waitFor({ state: 'hidden' });
      await page.getByLabel('Stage').selectOption('Won');
      await button('Save').press('Enter');
      await button('Restore and link').waitFor();
    } else { // someone restored that client and trashed them again: the next press uses how they are now
      const back = await api(page, 'POST', `/clients/${client.id}/restore`, { version: 2 });
      await api(page, 'POST', `/clients/${client.id}/trash`, { version: back.version });
      await button('Restore and link').press('Enter');
      await page.locator('#toast', { hasText: 'First visit has this email' }).waitFor();
    }
    const saved = async () => (await api(page, 'GET', '/leads')).find((row) => row.id === lead.id);
    assert.equal((await saved()).version, 1);
    await button('Restore and link').press('Enter');
    await cardIn(page, 'Won', lead.name).waitFor();
    assert.equal((await saved()).client_id, client.id);
    assert.deepEqual(page.errors, []);
    await page.close();
  }
});

test('back to Won with the client in Trash: it offers to restore them', { skip }, async () => {
  const page = await open('owner');
  const lead = await api(page, 'POST', '/leads', { name: 'Pia Trashed', email: 'pia@example.com', stage_id: 'stage-lost' });
  const won = await api(page, 'PATCH', `/leads/${lead.id}`, { version: 1, changes: { stage_id: 'stage-won' } });
  await api(page, 'POST', `/clients/${won.client_id}/trash`, { version: 1 });
  await api(page, 'PATCH', `/leads/${lead.id}`, { version: 2, changes: { stage_id: 'stage-lost' } });
  await page.reload();
  await cardIn(page, 'Lost', 'Pia Trashed').waitFor();
  await drag(page, 'Pia Trashed', 'Won');
  await page.getByText('client record for Pia Trashed is in Trash').waitFor();
  await page.getByRole('button', { name: 'Restore client' }).click();
  await page.getByText('is back on the client list').waitFor();
  assert.ok((await api(page, 'GET', '/clients')).some((c) => c.name === 'Pia Trashed'));
});

test('staff do not see owner buttons', { skip }, async () => {
  const page = await open('staff', 'clients');
  await page.locator('.row').first().waitFor();
  for (const name of ['Import', 'Export']) assert.equal(await page.getByRole('button', { name }).count(), 0);
  assert.equal(await page.locator('nav a[href="#team"]').count(), 0);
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
  await page.waitForFunction(() => document.querySelector('.column.over')?.ariaLabel === 'Proposal');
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
  await page.getByRole('button', { name: 'Edit' }).click();
  await page.waitForTimeout(300);
  const save = await page.getByRole('button', { name: 'Save', exact: true }).boundingBox();
  assert.ok(save.y + save.height <= 844, 'Save is on screen without scrolling');
});

test('a name typed at the end of a column becomes a lead there, and survives a refresh and a failed save', { skip }, async () => {
  const page = await open('owner', 'leads');
  const name = page.getByRole('textbox', { name: 'Name of the new lead in Talking' });
  await page.getByRole('button', { name: 'Add a lead to Talking' }).click();
  await page.keyboard.type('Quick Quinn');
  await page.evaluate(() => { dispatchEvent(new Event('focus')); }); // coming back to the window refreshes the page
  await page.waitForLoadState('networkidle');
  assert.equal(await name.inputValue(), 'Quick Quinn');
  await page.route('**/api/leads', (route) => route.abort());
  await page.keyboard.press('Enter');
  await page.locator('#toast', { hasText: "Couldn't reach the app" }).waitFor();
  assert.equal(await name.inputValue(), 'Quick Quinn', 'nothing typed is lost');
  await page.unroute('**/api/leads');
  await page.keyboard.press('Enter');
  await cardIn(page, 'Talking', 'Quick Quinn').waitFor();
  await page.waitForFunction(() => document.activeElement.matches('.new-card input') && document.activeElement.value === '' && !document.activeElement.readOnly);
  await page.keyboard.type('Next Nell'); // the box is ready for the next one
  await page.getByRole('button', { name: 'More details' }).click();
  assert.deepEqual([await page.locator('#field-name').inputValue(), await page.locator('#field-stage_id').inputValue()], ['Next Nell', 'stage-talking']);
  assert.equal(await page.evaluate(() => !dispatchEvent(new Event('beforeunload', { cancelable: true }))), true);
  page.once('dialog', prompt => prompt.dismiss());
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('dialog[open] #field-name').count(), 1);
  page.once('dialog', prompt => prompt.accept());
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Add a lead to Talking' }).press('Enter');
  await name.press('Escape');
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Add a lead to Talking');
  assert.equal(await page.getByRole('button', { name: /^Add a lead to (Won|Lost)$/ }).count(), 0);
  await page.goto(`${base}/#leads/due`);
  await page.getByRole('heading', { name: 'Due soon', level: 1 }).waitFor();
  assert.equal(await page.getByRole('button', { name: /^Add a lead to/ }).count(), 0, 'it could vanish from a shortcut as it is added');
  await page.reload();
  await page.goto(`${base}/#leads`);
  await cardIn(page, 'Talking', 'Quick Quinn').waitFor();
  assert.deepEqual(page.errors, []);
});

test('opening the app asks for the page once, and for no more data than it shows', { skip }, async () => {
  const page = await open('owner', 'leads');
  const asks = []; // everything but the app's own files, because each of these asks the database about the person
  page.on('request', (request) => { const { pathname } = new URL(request.url()); if (!/^\/([\w-]+\.(js|css)|icon\.svg)$/.test(pathname)) asks.push(pathname); });
  await page.reload();
  await page.locator('.card').first().waitFor();
  await page.waitForLoadState('networkidle');
  // Latest: the mark that says whether anyone has changed anything.
  assert.deepEqual(asks.sort(), ['/', '/api/latest', '/api/leads', '/api/me']);
});
