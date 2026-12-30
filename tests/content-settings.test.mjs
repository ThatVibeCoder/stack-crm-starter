import assert from 'node:assert/strict';
import { after,before,test } from 'node:test';
import { api, open, PHONE, skip, startApp, stopApp } from './browser.mjs';

before(startApp);
after(stopApp);
test('a new brand, account and posting times stay together on a phone', { skip }, async () => {
  const page = await open('owner','settings/brands',PHONE);
  const dialog = page.locator('dialog[open]');
  const click = text => page.getByText(text,{exact:true}).first().click();
  await click('Add brand');
  await dialog.getByLabel('Brand name').fill('Kite Cutouts');
  await dialog.getByLabel('Time zone').fill('Asia/Kathmandu');
  await dialog.getByRole('button',{name:'Add brand'}).click();
  await click('Next, add an account →');
  await click('Add account');
  await dialog.getByLabel('Handle').fill('kitefolds');
  await dialog.getByRole('button',{name:'Add account'}).click();
  await click('Set times');
  await click('Add time');
  await dialog.getByText('Fri').click();
  await dialog.getByRole('button',{name:'Add time'}).click();
  await page.getByText('Fri at 9:00 AM').waitFor();
  await page.reload();
  await page.getByText(/UTC\+05:45/).first().waitFor();
  await click('Remove');
  await page.getByText(/No openings yet/).waitFor();
  assert.deepEqual(page.errors,[]);
});

test('blank display name fits when adding or editing a 100-character handle', { skip }, async () => {
  const page = await open('owner', 'settings/brands', PHONE);
  const dialog = page.locator('dialog[open]');
  const handle = 'z'.repeat(100);
  await page.getByRole('button', { name: 'Add brand' }).click();
  await dialog.getByLabel('Brand name').fill('Long account');
  await dialog.locator('[type=submit]').click();
  await page.getByText('Next, add an account →').click();
  await page.getByRole('button', { name: 'Add account' }).click();
  await dialog.getByLabel('Handle').fill('@' + handle);
  for (const method of ['POST', 'PATCH']) {
    if (method === 'PATCH') {
      await page.locator('.cc-setting').filter({ hasText: handle }).getByText('Edit').click();
      await dialog.getByLabel('Display name').fill('');
    }
    const saved = page.waitForResponse(r => r.request().method() === method && r.url().includes('/content/profiles'));
    await dialog.locator('[type=submit]').click();
    const row = await (await saved).json();
    assert.deepEqual([row.handle, row.display_name], [handle, handle.slice(0, 80)], row.error);
  }
  const setup = await api(page, 'GET', '/content/setup');
  const account = setup.profiles.find(p => p.handle === handle);
  assert.equal(account.display_name.length, 80);
  const prefix = 'z'.repeat(79);
  const other = await api(page, 'POST', '/content/profiles', {
    brand_id: account.brand_id, platform: 'x', handle: prefix + '🌊',
  });
  assert.equal(other.display_name, prefix, 'do not split a character at the limit');
  const invalid = await api(page, 'PATCH', '/content/profiles/' + account.id, {
    version: account.version, display_name: 'z'.repeat(81),
  });
  assert.match(invalid.error, /80/, 'still reject an explicit overlong name');
});
