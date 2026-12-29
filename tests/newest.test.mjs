// The moment after our own save has ended, while the lists are still on their way: nobody else gets the blame for it.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { api, open, skip, startApp, stopApp } from './browser.mjs';
import { change, clientWithLead, drag, go, lead, save, title } from './slow.mjs';

before(() => startApp());
after(stopApp);

const WIDE = { viewport: { width: 1500, height: 900 } };
// Holds answers back until told to let go. Each is read first, so it says how things were when it was asked for.
async function late(page, url, { method = 'GET', times } = {}) {
  let letGo, got;
  const until = new Promise((done) => { letGo = done; });
  const taken = new Promise((done) => { got = done; });
  await page.route(url, async (route) => {
    if (route.request().method() !== method) { await route.fallback(); return; }
    const response = method === 'GET' ? await route.fetch() : null;
    got();
    await until;
    await (response ? route.fulfill({ response }) : route.continue()).catch(() => {}); // the page may have moved on
  }, { times });
  return { taken, letGo };
}
const lateLists = (page) => late(page, /\/api\/(leads|clients)$/);
const card = (page, name) => page.locator('.card', { hasText: name });
const row = (page, name) => page.locator('.row', { hasText: name });
const toast = (page) => page.locator('#toast').textContent();
const blamed = (page) => page.getByText(/someone else/i).count();

// Edits a lead through Find while the board is open, and stops where its save has ended and the board is still old.
async function editThroughFind(page, name, source) {
  await page.keyboard.press('/');
  await page.getByRole('combobox', { name: 'Find anyone' }).fill(name);
  await page.getByRole('option', { name: /Lead/ }).click();
  await page.getByLabel('Where they came from').fill(source);
  const lists = await lateLists(page);
  await save(page);
  await page.locator('dialog[open]').waitFor({ state: 'detached' });
  await lists.taken;
  return lists;
}

test('edit a lead through Find, then open its card at once: the new details, and it saves', { skip }, async () => {
  const page = await open('owner', 'leads', WIDE);
  const { id } = await clientWithLead(page, 'Gap Open');
  const lists = await editThroughFind(page, 'gap open', 'First');
  await card(page, 'Gap Open').locator('.open').click();
  assert.equal(await page.getByLabel('Where they came from').inputValue(), 'First');
  await page.getByLabel('Next step', { exact: true }).fill('Second');
  await save(page);
  await page.locator('dialog[open]').waitFor({ state: 'detached' });
  assert.equal(await blamed(page), 0);
  lists.letGo();
  const now = await lead(page, id);
  assert.deepEqual([now.source, now.next_step], ['First', 'Second']);
  assert.deepEqual(page.errors, []);
});

test('edit a lead through Find, then drag its card at once: it stays where it was put', { skip }, async () => {
  const page = await open('owner', 'leads', WIDE);
  const { id } = await clientWithLead(page, 'Gap Drag');
  const lists = await editThroughFind(page, 'gap drag', 'First');
  const answer = page.waitForResponse((response) => response.request().method() === 'PATCH');
  await drag(page, 'Gap Drag', 'Talking');
  assert.equal((await answer).status(), 200);
  lists.letGo();
  await page.waitForFunction(() => !document.querySelector('.card[aria-busy=true]'));
  assert.equal(await page.locator('.column[aria-label="Talking"] .card', { hasText: 'Gap Drag' }).count(), 1);
  assert.equal(await blamed(page), 0);
  const now = await lead(page, id);
  assert.deepEqual([now.source, now.stage_id], ['First', 'stage-talking']);
  assert.deepEqual(page.errors, []);
});

test("open a lead on its client's page the moment our own slow drag ends: as it is now, and it saves", { skip }, async () => {
  const page = await open('owner', 'leads', WIDE);
  const { id, client } = await clientWithLead(page, 'Gap Page');
  const slow = await late(page, `**/api/leads/${id}`, { method: 'PATCH', times: 1 });
  await drag(page, 'Gap Page', 'Talking');
  await slow.taken;
  await go(page, `client/${client}`);
  await title(page, 'Gap Page');
  const lists = await lateLists(page);
  slow.letGo();
  await lists.taken; // asked for only once the save has ended
  await page.locator('.their-leads button').click();
  assert.equal(await page.getByLabel('Stage').inputValue(), 'stage-talking');
  await page.getByLabel('Where they came from').fill('Typed');
  await save(page);
  await page.locator('dialog[open]').waitFor({ state: 'detached' });
  assert.equal(await blamed(page), 0);
  lists.letGo();
  const now = await lead(page, id);
  assert.deepEqual([now.stage_id, now.source], ['stage-talking', 'Typed']);
  assert.deepEqual(page.errors, []);
});

test('Done right after our own slow step change asks about the new step, and finishes it', { skip }, async () => {
  const page = await open('owner', 'leads', WIDE);
  page.on('dialog', (box) => box.accept());
  const { id, client } = await clientWithLead(page, 'Gap Done', { next_step: 'Old step' });
  await card(page, 'Gap Done').locator('.open').click();
  await page.getByLabel('Next step', { exact: true }).fill('New step');
  const slow = await late(page, `**/api/leads/${id}`, { method: 'PATCH', times: 1 });
  await save(page);
  await slow.taken;
  await page.keyboard.press('Escape');
  await go(page, `client/${client}`);
  await title(page, 'Gap Done');
  const lists = await lateLists(page);
  slow.letGo();
  await lists.taken;
  await page.getByRole('region', { name: "What's next" }).getByRole('button', { name: 'Done' }).click();
  await page.locator('dialog').getByText('"New step" comes off this page.').waitFor();
  await page.getByRole('button', { name: 'Mark as done' }).click();
  await page.getByText('Done.', { exact: true }).waitFor();
  lists.letGo();
  assert.equal((await lead(page, id)).next_step, '');
  assert.deepEqual(page.errors, []);
});

test('a lead we just moved to Trash, still on the board: opening or dragging it says so', { skip }, async () => {
  const page = await open('owner', 'leads', WIDE);
  await clientWithLead(page, 'Gap Binned');
  await card(page, 'Gap Binned').locator('.open').click();
  const lists = await lateLists(page);
  await page.getByRole('button', { name: 'Move to Trash' }).click();
  await lists.taken;
  await page.locator('dialog[open]').waitFor({ state: 'detached' });
  await card(page, 'Gap Binned').locator('.open').click();
  assert.equal(await page.locator('dialog[open]').count(), 0);
  await drag(page, 'Gap Binned', 'Talking');
  await page.waitForTimeout(300);
  assert.match(await toast(page), /^Gap Binned is in Trash/);
  lists.letGo();
  await card(page, 'Gap Binned').waitFor({ state: 'detached' });
  assert.deepEqual(page.errors, []);
});

test('a change by someone else, right after our own save, is still caught and shown', { skip }, async () => {
  const page = await open('owner', 'leads', WIDE);
  const other = await open('staff', 'leads', WIDE);
  const { id } = await clientWithLead(page, 'Gap Theirs');
  let lists = await editThroughFind(page, 'gap theirs', 'Ours');
  await change(other, id, { source: 'Theirs' });
  await card(page, 'Gap Theirs').locator('.open').click();
  await page.getByLabel('Where they came from').fill('Ours again');
  await save(page);
  const warning = page.locator('dialog .warning');
  await warning.getByText('Someone else changed this lead').waitFor();
  await warning.getByText('Where they came from: Theirs').waitFor();
  assert.equal((await lead(other, id)).source, 'Theirs', 'nothing was overwritten');
  await warning.getByRole('button', { name: 'Use the saved version' }).click();
  assert.equal(await page.getByLabel('Where they came from').inputValue(), 'Theirs');
  await page.locator('#dialog').getByRole('button', { name: 'Close' }).click();
  lists.letGo();
  await card(page, 'Gap Theirs').getByText('Theirs', { exact: true }).waitFor();
  await page.unrouteAll({ behavior: 'wait' });

  // The same with a drag: it goes back, and says why.
  lists = await editThroughFind(page, 'gap theirs', 'Ours');
  await change(other, id, { source: 'Theirs' });
  await drag(page, 'Gap Theirs', 'Talking');
  await page.getByText('Gap Theirs went back to New. Someone else changed this lead').waitFor();
  lists.letGo();
  const now = await lead(other, id);
  assert.deepEqual([now.source, now.stage_id], ['Theirs', 'stage-new']);
  assert.deepEqual(page.errors, []);
});

test('a save that got there but never answered: the warning shows, and nobody loses anything', { skip }, async () => {
  const page = await open('owner', 'leads', WIDE);
  const other = await open('staff', 'leads', WIDE);
  const { id } = await clientWithLead(page, 'Gap Lost');
  await page.route(`**/api/leads/${id}`, async (route) => { await route.fetch(); await route.abort(); }, { times: 1 });
  const lists = await lateLists(page);
  await drag(page, 'Gap Lost', 'Talking');
  await page.getByText('Gap Lost went back to New.').waitFor();
  await change(other, id, { next_step: 'Theirs' });
  await card(page, 'Gap Lost').locator('.open').click();
  await page.getByLabel('Where they came from').fill('Ours');
  await save(page);
  const warning = page.locator('dialog .warning');
  await warning.getByText('Stage: Talking').waitFor();
  await warning.getByText('Next step: Theirs').waitFor();
  await warning.getByRole('button', { name: 'Keep mine and save' }).click();
  await page.locator('dialog[open]').waitFor({ state: 'detached' });
  lists.letGo();
  const now = await lead(other, id);
  assert.deepEqual([now.stage_id, now.next_step, now.source], ['stage-talking', 'Theirs', 'Ours']);
  assert.deepEqual(page.errors, []);
});

test('open a lead right after winning it, then its new client: both save, and nobody is blamed', { skip }, async () => {
  const page = await open('owner', 'leads', WIDE);
  const { id } = await api(page, 'POST', '/leads', { name: 'Gap Won', email: 'gapwon@example.com' });
  await page.reload();
  await card(page, 'Gap Won').locator('.open').click();
  await page.getByLabel('Stage').selectOption({ label: 'Won' });
  const lists = await lateLists(page);
  await save(page);
  await page.getByText('Gap Won is now a client too.').waitFor();
  await card(page, 'Gap Won').locator('.open').click();
  assert.equal(await page.getByLabel('Stage').inputValue(), 'stage-won');
  await page.getByLabel('Where they came from').fill('After');
  await save(page);
  await page.locator('dialog[open]').waitFor({ state: 'detached' });
  lists.letGo();
  const now = await lead(page, id);
  assert.deepEqual([now.stage_id, now.source], ['stage-won', 'After']);
  await go(page, `client/${now.client_id}`);
  await title(page, 'Gap Won');
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByLabel('Phone').fill('555-0101');
  await save(page);
  await page.locator('dialog[open]').waitFor({ state: 'detached' });
  assert.equal(await blamed(page), 0);
  assert.equal((await api(page, 'GET', '/clients')).find((one) => one.id === now.client_id).phone, '555-0101');
  assert.deepEqual(page.errors, []);
});

test('Find was open while our own slow save ended: it opens what was saved', { skip }, async () => {
  const page = await open('owner', 'leads', WIDE);
  const { id } = await clientWithLead(page, 'Gap Find');
  const slow = await late(page, `**/api/leads/${id}`, { method: 'PATCH', times: 1 });
  await drag(page, 'Gap Find', 'Talking');
  await slow.taken;
  await page.keyboard.press('/');
  await page.getByRole('combobox', { name: 'Find anyone' }).fill('gap find');
  const found = page.getByRole('option', { name: /Lead/ });
  await found.waitFor(); // it stopped waiting for the save, so this list is from before it
  slow.letGo();
  await page.waitForFunction(() => !document.querySelector('.card[aria-busy=true]'));
  await found.click();
  assert.equal(await page.getByLabel('Stage').inputValue(), 'stage-talking');
  await page.getByLabel('Where they came from').fill('Found');
  await save(page);
  await page.locator('dialog[open]').waitFor({ state: 'detached' });
  assert.equal(await blamed(page), 0);
  assert.equal((await lead(page, id)).source, 'Found');
  assert.deepEqual(page.errors, []);
});

async function trashed(page, ...names) {
  const ids = [];
  for (const name of names) {
    const { id, version } = await api(page, 'POST', '/leads', { name });
    await api(page, 'POST', `/leads/${id}/trash`, { version });
    ids.push(id);
  }
  await go(page, 'trash');
  await row(page, names.at(-1)).waitFor();
  return ids;
}

test('restore two from Trash: the first refresh arriving last does not list the second again', { skip }, async () => {
  const page = await open('owner');
  await trashed(page, 'Bin One', 'Bin Two');
  const list = await late(page, '**/api/trash', { times: 1 });
  await row(page, 'Bin One').getByRole('button', { name: 'Restore' }).click();
  await list.taken;
  await row(page, 'Bin Two').getByRole('button', { name: 'Restore' }).click();
  await row(page, 'Bin Two').waitFor({ state: 'detached' });
  list.letGo();
  await page.waitForTimeout(500);
  assert.equal(await row(page, 'Bin Two').count(), 0);
  assert.deepEqual(page.errors, []);
});

// A slow Restore, with a visit to History before it ends.
async function slowRestore(page, name) {
  const [id] = await trashed(page, name);
  const slow = await late(page, `**/api/leads/${id}/restore`, { method: 'POST' });
  const restore = row(page, name).getByRole('button', { name: 'Restore' });
  await restore.click();
  await slow.taken;
  await go(page, 'history');
  await title(page, 'History');
  await go(page, 'trash');
  await restore.waitFor();
  return { id, restore, letGo: slow.letGo };
}

test('leave Trash during a slow Restore and come back: the list catches up when it ends', { skip }, async () => {
  const page = await open('owner');
  const { id, letGo } = await slowRestore(page, 'Bin Slow');
  letGo();
  await row(page, 'Bin Slow').waitFor({ state: 'detached' });
  assert.match(await toast(page), /^Bin Slow is back/);
  assert.ok(await lead(page, id));
  assert.deepEqual(page.errors, []);
});

test('pressing Restore again during our own slow one blames nobody', { skip }, async () => {
  const page = await open('owner');
  const { restore, letGo } = await slowRestore(page, 'Bin Twice');
  await restore.click();
  await page.getByText('Bin Twice is already on the way back.').waitFor();
  letGo();
  await row(page, 'Bin Twice').waitFor({ state: 'detached' });
  assert.equal(await blamed(page), 0);
  assert.deepEqual(page.errors, []);
});

test('trash a lead and restore it ourselves: it opens and saves like before', { skip }, async () => {
  const page = await open('owner', 'leads', WIDE);
  const { id } = await clientWithLead(page, 'Bin Back');
  await card(page, 'Bin Back').locator('.open').click();
  await page.getByRole('button', { name: 'Move to Trash' }).click();
  await card(page, 'Bin Back').waitFor({ state: 'detached' });
  await go(page, 'trash');
  await row(page, 'Bin Back').getByRole('button', { name: 'Restore' }).click();
  await row(page, 'Bin Back').waitFor({ state: 'detached' });
  await go(page, 'leads');
  await card(page, 'Bin Back').locator('.open').click();
  await page.getByLabel('Where they came from').fill('Back');
  await save(page);
  await page.locator('dialog[open]').waitFor({ state: 'detached' });
  assert.equal(await blamed(page), 0);
  assert.equal((await lead(page, id)).source, 'Back');
  assert.deepEqual(page.errors, []);
});

test('Trash: when only the list fails to load, it says the change is saved, and the next press puts the list right', { skip }, async () => {
  const page = await open('owner', 'leads');
  for (const name of ['Fail Back', 'Fail Gone', 'Fail Rest']) {
    const { id, version } = await api(page, 'POST', '/leads', { name });
    await api(page, 'POST', `/leads/${id}/trash`, { version });
  }
  await go(page, 'trash');
  const failOnce = () => page.route(/\/api\/trash$/, (route) => route.abort(), { times: 1 });
  const saved = () => page.locator('#toast', { hasText: /^It is saved, but/ }).waitFor({ timeout: 4000 });
  const restore = row(page, 'Fail Back').getByRole('button', { name: 'Restore' });
  await restore.waitFor(); // the first list has to arrive, or that is the one that fails

  await failOnce();
  await restore.click();
  await saved();
  await restore.click();
  await row(page, 'Fail Back').waitFor({ state: 'detached', timeout: 4000 });

  await failOnce();
  await row(page, 'Fail Gone').getByRole('button', { name: 'Delete forever' }).click();
  await page.locator('#dialog').getByRole('button', { name: 'Delete forever' }).click();
  await saved();
  await page.locator('dialog[open]').waitFor({ state: 'detached', timeout: 4000 });

  await failOnce();
  await page.getByRole('button', { name: 'Empty Trash' }).click();
  await page.locator('#dialog').getByRole('button', { name: 'Delete forever' }).click();
  await page.locator('#toast', { hasText: /^Deleted \d+ forever\. This screen couldn't update\./ }).waitFor({ timeout: 4000 });
  await page.locator('dialog[open]').waitFor({ state: 'detached', timeout: 4000 });
  assert.ok((await api(page, 'GET', '/leads')).some((one) => one.name === 'Fail Back'));
  assert.deepEqual((await api(page, 'GET', '/trash')).items.filter((one) => one.name.startsWith('Fail')), []);
});

test('Empty Trash: how many were deleted and how many stayed is still said when the list fails to load', { skip }, async () => {
  const page = await open('owner', 'leads');
  const bin = async (name) => {
    const { id, version } = await api(page, 'POST', '/leads', { name });
    return api(page, 'POST', `/leads/${id}/trash`, { version });
  };
  const restore = ({ id, version }) => api(page, 'POST', `/leads/${id}/restore`, { version });
  const said = page.locator('#toast');
  // Empties a Trash that was restored from after it was opened, with the list failing once.
  const empty = async (gone) => {
    await go(page, 'leads');
    await title(page, 'Leads');
    await go(page, 'trash');
    await row(page, gone[0].name).waitFor();
    for (const one of gone) await restore(one);
    await page.route(/\/api\/trash$/, (route) => route.abort(), { times: 1 });
    await page.getByRole('button', { name: 'Empty Trash' }).click();
    await page.locator('#dialog').getByRole('button', { name: 'Delete forever' }).click();
    await page.locator('dialog[open]').waitFor({ state: 'detached', timeout: 4000 });
  };
  for (const item of (await api(page, 'GET', '/trash')).items) await api(page, 'POST', `/${item.type}/${item.id}/erase`, { version: item.version });

  await empty([await bin('Count One'), await bin('Count Two')]);
  assert.equal(await said.textContent(), "Deleted 0 forever. 2 stayed, because someone changed or restored them after you looked. This screen couldn't update. Refresh the page to see it.");

  const back = await bin('Count Three');
  await bin('Count Four');
  await empty([back]);
  assert.equal(await said.textContent(), "Deleted 1 forever. 1 stayed, because someone changed or restored it after you looked. This screen couldn't update. Refresh the page to see it.");
  const leads = (await api(page, 'GET', '/leads')).map((one) => one.name);
  assert.deepEqual(['Count One', 'Count Two', 'Count Three', 'Count Four'].map((name) => leads.includes(name)), [true, true, true, false]);
});
