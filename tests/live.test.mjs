// What one person changes, everyone else sees without touching anything.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { api, open, skip, startApp, stopApp } from './browser.mjs';
import { OTHER_BUSINESS, openApp } from './helpers.mjs';

test('the mark moves with every change to this business, even one made straight in the database, and with nothing else', async () => {
  const app = await openApp();
  try {
    const mark = async () => (await app.staff.get('/latest')).body.mark;
    let was = await mark();
    const same = async (why) => assert.equal(await mark(), was, why);
    const moved = async (why) => { const now = await mark(); assert.notEqual(now, was, why); was = now; };
    assert.match(was, /^[0-9a-f]{32}$/);
    await same('looking changes nothing');
    const lead = (await app.owner.post('/leads', { name: 'Brand New' })).body;
    await moved('a save in the app');
    await app.db.query("UPDATE leads SET next_step = 'Call' WHERE id = $1", [lead.id]);
    await moved('a change straight in the database');
    await app.db.query('DELETE FROM leads WHERE id = $1', [lead.id]);
    await moved('a row that is gone');
    const older = (await app.owner.post('/leads', { name: 'Written First' })).body;
    await app.owner.post('/leads', { name: 'Written Last' });
    was = await mark();
    await app.db.query('UPDATE leads SET name = name WHERE id = $1', [older.id]);
    await moved('a row that is not the newest');
    await app.db.query("UPDATE team SET name = name WHERE role = 'owner'");
    await same('the team list, which staff may not see');
    await app.db.query(OTHER_BUSINESS);
    await same('another business');
    assert.equal((await app.raw('/api/latest')).status, 401, 'signed out');
  } finally { await app.close(); }
});

test("a teammate's change shows up by itself, and never in the middle of typing", { skip }, async (t) => {
  await startApp();
  t.after(stopApp);
  const owner = await open('owner', 'leads', { live: true });
  const staff = await open('staff', 'leads', { live: true });
  await api(owner, 'POST', '/leads', { name: 'Seen By All' });
  await staff.locator('.card', { hasText: 'Seen By All' }).waitFor({ timeout: 9000 });

  await staff.locator('.card .open', { hasText: 'Seen By All' }).click();
  await staff.getByLabel('Where they came from').fill('Half typed');
  await api(owner, 'POST', '/leads', { name: 'Came Later' });
  await staff.waitForTimeout(6500);
  assert.equal(await staff.getByLabel('Where they came from').inputValue(), 'Half typed');
  assert.deepEqual([...owner.errors, ...staff.errors], []);
});
