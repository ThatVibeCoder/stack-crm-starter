import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { api, base, open, PHONE, skip, startApp, stopApp } from './browser.mjs';

before(startApp);
after(stopApp);

for (const options of [{viewport:{width:1440,height:900}},PHONE]) {
  const width=options.viewport.width;
  test('connect, allow, book, switch off and inspect a locked post at '+width,{skip},async()=>{
    const page=await open('owner','settings/connections',options);
    const click=label=>page.getByRole('button',{name:label,exact:true}).click();
    async function shot(label) {
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      mkdirSync('.tmp/shots',{recursive:true});
      if (label==='linked') await page.locator('.cc-service').scrollIntoViewIfNeeded();
      await page.screenshot({path:'.tmp/shots/posting-'+label+'-'+width+'.png'});
    }
    const brand=await api(page,'POST','/content/brands',{name:'Shapes '+width,zone:'UTC'});
    const p=await api(page,'POST','/content/profiles',{brand_id:brand.id,platform:'x',handle:'fold'+width});
    const when={source:'custom',day:'2090-02-02',time:'11:30',offset:'UTC+00:00',utc:'2090-02-02T11:30:00.000Z'};
    const [card]=await api(page,'POST','/content/posts',{batch:crypto.randomUUID(),brand:brand.id,platform:'x',
      caption:'Fold a paper square.',intent:'review',choices:[{profile:p.id,when}]});
    await page.reload();
    await click('Connect pretend service');
    const row=page.locator('.cc-service-link').filter({hasText:p.handle});
    await row.getByText('Link account').click();
    await row.getByText('Unlink').waitFor();
    await shot('linked');
    await page.getByText('Manage automatic posting →').click();
    await click('Turn on automatic posting');
    await page.getByText('On',{exact:true}).waitFor();
    await shot('on');
    const path=base+'/#content/x/post/'+card.id;
    await page.goto(path);
    await click('Approve automatic post');
    const dialog=page.locator('dialog[open]');
    await dialog.getByRole('checkbox').check();
    await shot('approve');
    await dialog.locator('[type=submit]').click();
    await page.locator('.cc-tag',{hasText:'Booked'}).waitFor();
    await page.reload();
    await click('Check status');
    await page.getByText('Status checked.').waitFor();
    await page.getByText('approved this post for automatic posting').waitFor();
    await shot('booked');
    assert.equal(await page.getByText(/^(Move|Mark posted|Return to Review|Copy caption|Edit)$/).count(),0);
    await page.goto(base+'/#settings/automations');
    await click('Turn off');
    await page.getByText('Off',{exact:true}).waitFor();
    await shot('off');
    await page.goto(base+'/#settings/connections');
    await click('Disconnect');
    await page.getByText('Connect pretend service',{exact:true}).waitFor();
    await page.goto(path);
    await click('Check status');
    await page.getByText(/Check this one.*Do not post again/).first().waitFor();
    await page.getByText('Do not post again',{exact:true}).waitFor();
    await shot('check');
    assert.deepEqual(page.errors,[]);
    await page.close();
  });
}

test('a booking whose answer was lost no longer offers to post by hand',{skip},async()=>{
  const page=await open('owner');
  const brand=await api(page,'POST','/content/brands',{name:'Lost letters',zone:'UTC'});
  const p=await api(page,'POST','/content/profiles',{brand_id:brand.id,platform:'x',handle:'lostletters'});
  const when={source:'custom',day:'2090-02-03',time:'11:30',offset:'UTC+00:00',utc:'2090-02-03T11:30:00.000Z'};
  const [card]=await api(page,'POST','/content/posts',{batch:crypto.randomUUID(),brand:brand.id,platform:'x',
    caption:'A letter in a bottle.',intent:'review',choices:[{profile:p.id,when}]});
  await page.goto(base+'/#settings/connections');
  await page.getByRole('button',{name:'Connect pretend service',exact:true}).click();
  await page.locator('.cc-service-link').filter({hasText:p.handle}).getByText('Link account').click();
  await page.locator('.cc-service-link').filter({hasText:p.handle}).getByText('Unlink').waitFor();
  await page.goto(base+'/#settings/automations');
  await page.getByRole('button',{name:'Turn on automatic posting'}).click();
  await page.getByText('On',{exact:true}).waitFor();
  await page.goto(base+'/#content/x/post/'+card.id);
  await page.getByRole('button',{name:'Approve automatic post'}).click();
  await page.route('**/approve',async route=>{await route.fetch();await route.abort();});
  const dialog=page.locator('dialog[open]');
  await dialog.getByRole('checkbox').check();
  await dialog.locator('[type=submit]').click();
  await dialog.getByText(/Check this one/).waitFor();
  await dialog.getByRole('button',{name:'Close'}).click();
  await page.getByRole('button',{name:'Check status'}).waitFor();
  assert.equal(await page.getByRole('button',{name:/Approve automatic post|Post by hand/}).count(),0);
});
