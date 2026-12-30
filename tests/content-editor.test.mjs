import assert from 'node:assert/strict';
import {after,before,test} from 'node:test';
import {api,open,PHONE,skip,startApp,stopApp} from './browser.mjs';
before(startApp);
after(stopApp);
test('a staff draft survives Back and creates two separate review cards', {skip}, async()=>{
  const owner=await open('owner');
  const brand=await api(owner,'POST','/content/brands',{name:'Paper Fleet',zone:'UTC'});
  for (const handle of ['paperfold','paperboat']) await api(owner,'POST','/content/profiles',{brand_id:brand.id,platform:'x',handle});
  const p=await open('staff','content/x',PHONE);
  await p.getByText('+ Create post').click();
  await p.locator('.editor-check input').nth(1).waitFor();
  for (const check of await p.locator('.editor-check input').all()) await check.check();
  const caption=p.getByLabel('Caption');
  await caption.fill('New boats in the window.');
  p.once('dialog',d=>d.dismiss());
  await p.goBack();
  await p.waitForURL(/content\/x\/new/);
  assert.equal(await caption.inputValue(),'New boats in the window.');
  await p.getByRole('button',{name:'Send to Review'}).click();
  await p.locator('.cc-review article').nth(1).waitFor();
  assert.equal(await p.getByText('Approve').count(),0);
  const rows=await api(owner,'GET','/content/posts?platform=x');
  assert.equal(rows.length,2);
  assert.equal(rows[0].batch,rows[1].batch);
  assert.notEqual(rows[0].profile_id,rows[1].profile_id);
  assert.deepEqual(p.errors,[]);
});

test('writing a post takes the whole window, and a phone can switch to the preview', {skip}, async()=>{
  const owner=await open('owner');
  const brand=await api(owner,'POST','/content/brands',{name:'Tin Kite',zone:'UTC'});
  await api(owner,'POST','/content/profiles',{brand_id:brand.id,platform:'tiktok',handle:'tinkite'});
  const p=await open('owner','content/tiktok/new?brand='+brand.id,PHONE);
  const preview=p.locator('.editor-preview');
  await p.getByLabel('Caption').fill('A kite made of tin.');
  assert.equal(await preview.isVisible(),false);
  assert.equal(await p.locator('#bar').isVisible(),false);
  await p.getByRole('button',{name:'Preview',exact:true}).click();
  await preview.getByText('A kite made of tin.').first().waitFor();
  assert.equal(await p.getByLabel('Caption').isVisible(),false);
  await p.getByRole('button',{name:'Desktop'}).click();
  assert.equal(await p.getByRole('button',{name:'Desktop'}).getAttribute('aria-pressed'),'true');
  await p.getByRole('button',{name:'Write',exact:true}).click();

  // Sending without the choices TikTok needs opens the part that is missing.
  assert.match(await p.locator('.editor-left').innerText(),/to choose/);
  await p.locator('.editor-when summary').click();
  await p.locator('.editor-posting-time').waitFor();
  await p.keyboard.press('Escape');
  assert.equal(await p.locator('.editor-posting-time').isVisible(),false);
  await p.getByRole('button',{name:'Send to Review'}).click();
  await p.locator('.editor-error').waitFor();
  assert.equal(await p.locator('.editor-options').isVisible(),true);

  // Close asks before it throws the words away.
  p.once('dialog',d=>d.dismiss());
  await p.getByRole('link',{name:'Close'}).click();
  await p.waitForURL(/content\/tiktok\/new/);
  assert.equal(await p.getByLabel('Caption').inputValue(),'A kite made of tin.');
  p.once('dialog',d=>d.accept());
  await p.getByRole('link',{name:'Close'}).click();
  await p.locator('.cc-metrics').waitFor();
  assert.equal(await p.locator('#bar').isVisible(),true);
  assert.deepEqual(p.errors,[]);
});
