import assert from 'node:assert/strict';
import { after,before,test } from 'node:test';
import { open, PHONE, skip, startApp, stopApp } from './browser.mjs';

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
