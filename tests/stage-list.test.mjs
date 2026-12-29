// The owner changes the lead stages on Settings: the server's rules, the screen, and a full copy made afterwards.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { ROOT } from '../scripts/lib.mjs';
import { PHONE, api, open, skip, startApp, stopApp } from './browser.mjs';
import { OTHER_BUSINESS, openApp } from './helpers.mjs';

before(startApp);
after(stopApp);

const stages = async (who) => (await who.get('/stages')).body;
const names = async (who) => (await stages(who)).map((stage) => stage.name);
const openIds = async (who) => (await stages(who)).filter((stage) => stage.kind === 'open').map((stage) => stage.id);
const refused = async (asking, status, words) => {
  const answer = await asking;
  assert.equal(answer.status, status, JSON.stringify(answer.body));
  assert.match(answer.body.error, words);
};

test('the owner adds, renames, moves and removes stages, and History says so', async () => {
  const app = await openApp();
  try {
    const { owner } = app;
    await owner.post('/stages', { name: ' Demo ' });
    assert.deepEqual(await names(owner), ['New', 'Talking', 'Proposal', 'Demo', 'Won', 'Lost']);
    const demo = (await stages(owner))[3];
    assert.deepEqual([demo.kind, demo.color], ['open', 'purple']);
    await owner.post(`/stages/${demo.id}/move`, { up: true, order: await openIds(owner) });
    assert.deepEqual(await names(owner), ['New', 'Talking', 'Demo', 'Proposal', 'Won', 'Lost']);
    await owner.patch('/stages/stage-won', { was: 'Won', name: 'Booked' });
    await owner.patch('/stages/stage-new', { was: 'New', name: 'NEW' });
    await owner.post(`/stages/${demo.id}/remove`, { was: 'Demo' });
    assert.deepEqual(await names(owner), ['NEW', 'Talking', 'Proposal', 'Booked', 'Lost']);
    assert.equal((await stages(owner))[3].kind, 'won');
    const lines = (await owner.get('/history')).body.items.filter((line) => line.record_type === 'stage').reverse();
    assert.deepEqual(lines.map((line) => [line.action, line.record_name, line.after?.name]),
      [['added', 'Demo', 'Demo'], ['moved up', 'Demo', undefined], ['changed', 'Won', 'Booked'], ['changed', 'New', 'NEW'], ['removed', 'Demo', undefined]]);
  } finally { await app.close(); }
});

test('what is refused, in plain words', async () => {
  const app = await openApp();
  try {
    const { owner } = app;
    await refused(owner.post('/stages', { name: 'tALKING' }), 409, /already has that name/);
    await refused(owner.patch('/stages/stage-new', { was: 'New', name: 'won' }), 409, /already has that name/);
    await owner.post('/stages', { name: 'Quote sent' });
    for (const name of ['Quote  sent', ' quote \t sent ', 'Quote\u00a0sent']) await refused(owner.post('/stages', { name }), 409, /already has that name/);
    await refused(owner.patch('/stages/stage-new', { was: 'New', name: 'Quote   sent' }), 409, /already has that name/);
    await owner.patch('/stages/stage-new', { was: 'New', name: 'First  \0 call' });
    assert.equal((await names(owner))[0], 'First call');
    await app.db.query("UPDATE stages SET name = 'Old  name' WHERE id = 'stage-talking'"); // saved some other way
    await refused(owner.post('/stages', { name: 'Old name' }), 409, /already has that name/);
    await app.db.query("UPDATE stages SET name = 'Old\u00a0name' WHERE id = 'stage-talking'");
    await refused(owner.post('/stages', { name: 'old name' }), 409, /already has that name/);
    await refused(owner.patch('/stages/stage-new', { was: 'First call', name: 'Old name' }), 409, /already has that name/);
    await app.db.query("UPDATE stages SET name = 'Talking' WHERE id = 'stage-talking'");
    await owner.patch('/stages/stage-new', { was: 'First call', name: 'New' });
    await owner.post(`/stages/${(await stages(owner)).find((stage) => stage.name === 'Quote sent').id}/remove`, { was: 'Quote sent' });
    await refused(owner.post('/stages', { name: '  ' }), 400, /Stage name can't be empty/);
    await refused(owner.patch('/stages/stage-new', { was: 'New' }), 400, /can't be empty/);
    await refused(owner.post('/stages', { name: 'x'.repeat(41) }), 400, /too long. The limit is 40/);
    await refused(owner.post('/stages', { name: 'A', kind: 'won' }), 400, /can't be set here/);
    for (const id of ['stage-won', 'stage-lost']) {
      await refused(owner.post(`/stages/${id}/remove`, { was: id === 'stage-won' ? 'Won' : 'Lost' }), 400, /can't be removed/);
      await refused(owner.post(`/stages/${id}/move`, { up: true, order: await openIds(owner) }), 400, /stay last/);
    }
    await refused(owner.post('/stages/stage-new/move', { up: true, order: await openIds(owner) }), 400, /can't move any further/);

    // A lead in Trash still counts, and the message says how many and what to do.
    await app.staff.post('/leads', { name: 'Second', stage_id: 'stage-proposal' });
    await app.staff.post('/leads/lead-5/trash', { version: 1 });
    await refused(owner.post('/stages/stage-proposal/remove', { was: 'Proposal' }), 409,
      /^2 leads are still in Proposal, 1 of them in Trash\. Move them to another stage first\. For one in Trash, restore it/);

    // The last open one stays.
    await app.db.query("UPDATE leads SET stage_id = 'stage-new' WHERE stage_id IN ('stage-talking', 'stage-proposal')");
    await owner.post('/stages/stage-talking/remove', { was: 'Talking' });
    await owner.post('/stages/stage-proposal/remove', { was: 'Proposal' });
    await refused(owner.post('/stages/stage-new/remove', { was: 'New' }), 400, /at least one stage/);
  } finally { await app.close(); }
});

test('staff, signed-out people and another business cannot change them', async () => {
  const app = await openApp();
  try {
    await app.db.query(OTHER_BUSINESS);
    const { owner, staff } = app;
    const was = await stages(owner);
    const tries = (who, id) => [who.patch(`/stages/${id}`, { was: 'New', name: 'Mine' }),
      who.post(`/stages/${id}/move`, { up: false, order: ['stage-new', 'stage-talking', 'stage-proposal'] }), who.post(`/stages/${id}/remove`, { was: 'New' })];
    for (const answer of await Promise.all([staff.post('/stages', { name: 'Mine' }), ...tries(staff, 'stage-new')])) assert.equal(answer.status, 403);
    for (const answer of await Promise.all(tries(owner, 'other-new'))) assert.equal(answer.status, 404);
    for (const [method, path] of [['POST', ''], ['PATCH', '/stage-new'], ['POST', '/stage-new/move'], ['POST', '/stage-new/remove']]) {
      const answer = await app.raw(`/api/stages${path}`, { method, headers: { 'x-client-board': '1' }, body: '{"name":"Mine"}' });
      assert.equal(answer.status, 401, path);
    }
    assert.deepEqual(await stages(owner), was);
    const zed = await app.as('zed@example.com');
    assert.deepEqual(await names(zed), ['Other New', 'Other Won', 'Other Lost']);
    await zed.post('/stages', { name: 'New' }); // the same name in another business is fine
    assert.deepEqual(await stages(owner), was);
  } finally { await app.close(); }
});

test('two owners at once: the second is told, and nothing is overwritten', async () => {
  const app = await openApp();
  try {
    const { owner } = app;
    const order = await openIds(owner);
    await owner.patch('/stages/stage-new', { was: 'New', name: 'First' });
    const late = await owner.patch('/stages/stage-new', { was: 'New', name: 'Second' });
    assert.deepEqual([late.status, late.body.current.name], [409, 'First']);
    await refused(owner.post('/stages/stage-new/remove', { was: 'New' }), 409, /renamed/);
    await owner.post('/stages/stage-talking/move', { up: true, order });
    await refused(owner.post('/stages/stage-proposal/move', { up: true, order }), 409, /Someone else changed the stages/);
    assert.deepEqual(await names(owner), ['Talking', 'First', 'Proposal', 'Won', 'Lost']);
    // Both at the same moment: one gets the name.
    const both = await Promise.all([owner.post('/stages', { name: 'Twin' }), owner.post('/stages', { name: 'twin' })]);
    assert.deepEqual(both.map((answer) => answer.status).sort(), [200, 409]);
  } finally { await app.close(); }
});

test('a full copy made after renaming, adding and removing passes restore-check', async () => {
  const app = await openApp();
  try {
    const { owner } = app;
    await owner.patch('/stages/stage-new', { was: 'New', name: 'Called' });
    await owner.patch('/stages/stage-won', { was: 'Won', name: 'Booked' });
    await owner.post('/stages', { name: 'Demo' });
    await owner.post('/stages/stage-talking/move', { up: true, order: await openIds(owner) });
    await app.db.query("UPDATE leads SET stage_id = 'stage-new' WHERE stage_id = 'stage-proposal'");
    await owner.post('/stages/stage-proposal/remove', { was: 'Proposal' });
    const copy = (await owner.post('/export', {})).body;
    const folder = mkdtempSync(join(tmpdir(), 'client-board-'));
    try {
      writeFileSync(join(folder, 'copy.json'), JSON.stringify(copy));
      const run = spawnSync(process.execPath, ['scripts/restore-check.mjs', join(folder, 'copy.json')], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, CLIENT_BOARD_BACKUPS: folder } });
      assert.equal(run.status, 0, run.stderr);
      assert.match(run.stdout, /stages: 5 in the file, 5 restored/);
    } finally { rmSync(folder, { recursive: true }); }
  } finally { await app.close(); }
});

test('on Settings by keyboard, and the other screens follow by themselves', { skip }, async () => {
  const board = await open('staff', 'leads', { live: true });
  const page = await open('owner', 'settings/stages');
  const list = page.locator('.stage-list');
  const shown = () => list.locator('strong').allTextContents();
  const press = async (name) => { await page.getByRole('button', { name, exact: true }).focus(); await page.keyboard.press('Enter'); };
  const columns = (names) => board.waitForFunction((wanted) => [...document.querySelectorAll('.column h2 strong')].map((one) => one.textContent).join() === wanted, names.join());

  await press('Rename Proposal');
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('Quote sent');
  await page.keyboard.press('Enter');
  await list.getByText('Quote sent').waitFor();
  await columns(['New', 'Talking', 'Quote sent', 'Won', 'Lost']);

  await press('Add stage');
  await page.keyboard.type('talking');
  await page.keyboard.press('Enter');
  await page.getByText('Another stage already has that name.').waitFor();
  assert.equal(await page.getByLabel('Stage name').inputValue(), 'talking', 'what was typed stays');
  await page.getByLabel('Stage name').fill('Demo');
  await page.keyboard.press('Enter');
  await list.getByText('Demo').waitFor();

  await press('Move Demo up');
  await list.locator('.row').nth(2).getByText('Demo').waitFor();
  await page.waitForFunction(() => document.activeElement.getAttribute('aria-label') === 'Move Demo up');
  await page.keyboard.press('Enter');
  await list.locator('.row').nth(1).getByText('Demo').waitFor();
  assert.deepEqual(await shown(), ['New', 'Demo', 'Talking', 'Quote sent', 'Won', 'Lost']);
  await columns(['New', 'Demo', 'Talking', 'Quote sent', 'Won', 'Lost']);

  await press('Remove New');
  await page.getByRole('button', { name: 'Remove stage' }).click();
  await page.getByText(/still in New\. Move .* to another stage first/).waitFor();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await press('Remove Demo');
  await page.getByRole('button', { name: 'Remove stage' }).click();
  await columns(['New', 'Talking', 'Quote sent', 'Won', 'Lost']);
  for (const name of ['Remove Won', 'Remove Lost', 'Move Won up']) assert.equal(await page.getByRole('button', { name, exact: true }).count(), 0);
  assert.ok(await page.getByRole('button', { name: 'Move New up', exact: true }).isDisabled());

  // Another owner's change shows on an open Settings screen, and in the lead form.
  const other = await open('owner', 'settings/stages', { live: true });
  await other.locator('.stage-list strong').first().waitFor();
  await api(page, 'POST', '/stages', { name: 'From elsewhere' });
  await other.locator('.stage-list').getByText('From elsewhere').waitFor();
  await board.getByRole('button', { name: 'Add lead' }).click();
  assert.ok((await board.getByLabel('Stage').locator('option').allTextContents()).includes('From elsewhere'));
  assert.deepEqual([...page.errors, ...board.errors, ...other.errors], []);
});

test('an open lead form follows the stages, keeps what was typed, and never picks one for them', { skip }, async () => {
  const owner = await open('owner', 'settings');
  const add = async (name) => (await api(owner, 'POST', '/stages', { name })).find((stage) => stage.name === name);
  const remove = (stage) => api(owner, 'POST', `/stages/${stage.id}/remove`, { was: stage.name });
  // Without the live refresh, the refused save is what brings the choices up to date. With it, they follow by themselves.
  for (const live of [false, true]) {
    const first = await add(`Empty ${live}`);
    const page = await open('staff', 'leads', { live });
    await page.getByRole('button', { name: 'Add lead' }).click();
    const stage = page.getByLabel('Stage');
    await page.getByLabel('Name').fill(`Typed ${live}`);
    await stage.selectOption(first.id);
    await remove(first);
    const second = await add(`Other ${live}`);
    if (!live) await page.getByRole('button', { name: 'Add lead' }).last().click();
    await stage.locator('option', { hasText: second.name }).waitFor({ state: 'attached' });
    assert.equal(await stage.inputValue(), '', 'nothing is picked for them');
    assert.equal(await page.getByLabel('Name').inputValue(), `Typed ${live}`);
    await page.getByRole('button', { name: 'Add lead' }).last().click();
    assert.equal(await page.locator('dialog[open]').count(), 1, 'it waits for them to pick');
    await stage.selectOption(second.id);
    await page.getByRole('button', { name: 'Add lead' }).last().click();
    await page.locator('dialog[open]').waitFor({ state: 'detached' });
    assert.equal((await api(page, 'GET', '/leads')).find((lead) => lead.name === `Typed ${live}`).stage_id, second.id);
    assert.deepEqual(page.errors, []);
  }
});

test('a late stage is not an edit, and closing the form stops it listening', { skip }, async () => {
  const page = await open('staff');
  const session = await page.context().newCDPSession(page);
  const listeners = async () => (await session.send('Runtime.evaluate', {
    expression: 'getEventListeners(window).stages?.length ?? 0', includeCommandLineAPI: true,
  })).result.value;
  const before = await listeners();
  const lead = (await api(page, 'GET', '/leads'))[0];
  await page.evaluate(async (lead) => {
    const { openRecord } = await import('/form.js');
    const { stageList } = await import('/stages.js');
    openRecord('leads', lead, { stages: stageList().filter((stage) => stage.id !== lead.stage_id) });
  }, lead);
  const stage = page.locator('#field-stage_id');
  assert.equal(await stage.inputValue(), '');
  assert.equal(await listeners(), before + 1);
  await page.evaluate(() => dispatchEvent(new Event('stages')));
  assert.equal(await stage.inputValue(), lead.stage_id);
  await page.evaluate(() => document.querySelector('dialog[open]').addEventListener('close', () => { window.formClosed = true; }, { once: true }));
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => window.formClosed);
  assert.equal(await listeners(), before);
  await page.close();
});

test('on a phone it fits, and the buttons are big enough to press', { skip }, async () => {
  const phone = await open('owner', 'settings/stages', PHONE);
  await phone.locator('.stage-list .row').first().waitFor();
  assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const heights = await phone.locator('.stage-list button').evaluateAll((all) => all.map((one) => one.getBoundingClientRect().height));
  assert.ok(heights.every((height) => height >= 44), String(heights));
  const staff = await open('staff', 'settings', PHONE);
  await staff.getByText('sam@example.com').waitFor();
  assert.equal(await staff.getByRole('heading', { name: 'Lead stages' }).count(), 0);
});
