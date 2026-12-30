import { instants } from '../public/content-rules.js';
import assert from 'node:assert/strict';
import {after,before,test} from 'node:test';
import {api,base,open,PHONE,skip,startApp,stopApp} from './browser.mjs';
before(startApp);
after(stopApp);

test('all future posts, month drag, Undo and a phone move', {skip}, async()=>{
  const page=await open('owner');
  const b=await api(page,'POST','/content/brands',{name:'Paper Cranes',zone:'UTC'});
  const p=await api(page,'POST','/content/profiles',{brand_id:b.id,platform:'x',handle:'papertests'});
  const [card]=await api(page,'POST','/content/posts',{batch:crypto.randomUUID(),brand:b.id,platform:'x',caption:'First flight',intent:'review',choices:[{profile:p.id}]});
  const when={source:'custom',day:'2090-02-02',time:'11:30',offset:'UTC+00:00',utc:'2090-02-02T11:30:00.000Z'};
  await api(page,'POST','/content/posts/'+card.id+'/hand',{version:1,profileVersion:1,brandVersion:1,when});
  await page.evaluate(()=>{location.hash='#content/x';});
  await page.locator('.cc-metric.scheduled').click();
  await page.getByText('First flight').waitFor();
  await page.evaluate(()=>{location.hash='#content/x/calendar?month=2090-02';});
  const day=i=>page.locator('.cc-calendar-day:not(.cc-calendar-outside)').nth(i-1);
  await day(2).locator('.cc-calendar-post').dragTo(day(4),{targetPosition:{x:10,y:10}});
  await day(4).getByText('First flight').waitFor();
  await page.getByText('Undo',{exact:true}).click();
  await day(2).getByText('First flight').waitFor();
  await page.setViewportSize({width:390,height:844});
  await page.getByText('List',{exact:true}).click();
  await page.getByText('Move',{exact:true}).click();
  await page.locator('dialog[open] input[type=date]').fill('2090-02-10');
  await page.locator('dialog[open] button[type=submit]').click();
  await page.locator('.cc-calendar-group time[datetime="2090-02-10T11:30:00.000Z"]').waitFor();
  await page.getByText('Move',{exact:true}).click();
  await page.locator('dialog[open] button[type=submit]').click();
  await page.getByText('Choose a different date or time to move this post.').waitFor();
  await page.keyboard.press('Escape');
  assert.equal((await api(page,'GET','/content/posts/'+card.id)).version,5);
  await page.getByRole('button',{name:'Undo'}).press('Enter');
  await page.locator('.cc-calendar-group time[datetime="2090-02-02T11:30:00.000Z"]').waitFor();
  assert.equal((await api(page,'GET','/content/posts/'+card.id)).version,6);
  assert.deepEqual(page.errors,[]);
});

const dayCell = (page, day) => page.locator('.cc-calendar-day').filter({
  has: page.locator('.cc-calendar-day-number[href*="day=' + day + '"]'),
});

for (const [width, height, zone] of [[390, 844, 'Pacific/Kiritimati'], [1440, 768, 'Pacific/Pago_Pago'], [2000, 1100, 'Pacific/Kiritimati']]) {
  test('whole weeks show bookings and openings across months at ' + width, { skip }, async () => {
    const page = await open('owner', 'leads', { ...(width === 390 ? PHONE : { viewport: { width, height } }),
      timezoneId: zone === 'Pacific/Kiritimati' ? 'Pacific/Pago_Pago' : 'Pacific/Kiritimati' });
    const brand = await api(page, 'POST', '/content/brands', { name: 'Weeks ' + width, zone });
    const profile = await api(page, 'POST', '/content/profiles', { brand_id: brand.id, platform: 'x', handle: crypto.randomUUID() });
    const weekly = Array.from({ length: 7 }, (_, i) => [i + 1, '10:00']);
    await api(page, 'PATCH', '/content/profiles/' + profile.id + '/times', { version: 1, weekly });
    const dates = ['2091-11-30', '2091-12-01', '2091-12-31', '2092-01-01', '2092-01-31', '2092-02-01', '2092-02-29', '2092-03-01'];
    const posts = dates.map(day => ({ profile_id: profile.id, id: day, state: 'scheduled', caption: day,
      options: {}, media: [], slot_at: instants(day, '00:15', zone)[0] }));
    const setup = await api(page, 'GET', '/content/setup');
    setup.now = instants('2091-12-31', '00:01', zone)[0];
    await page.route('**/api/content/setup', route => route.fulfill({ json: setup }));
    await page.route('**/api/content/posts?platform=x', route => route.fulfill({ json: posts }));
    const calendar = base + '/#content/x/calendar?brand=' + brand.id + '&mode=month';
    for (const [month, start, end] of [['', 0, 4], ['2091-12', 0, 4], ['2092-01', 2, 6], ['2092-02', 4, 8]]) {
      await page.goto(calendar + (month ? '&month=' + month : ''));
      await page.locator('.content[data-here="' + new URL(page.url()).hash + '"] .cc-calendar-grid').waitFor();
      const grid = page.locator('.cc-calendar-grid');
      assert.deepEqual(await grid.locator('.cc-calendar-post').evaluateAll(cards => cards.map(c => c.dataset.id)), dates.slice(start, end));
      const missing = await grid.locator('.cc-calendar-day').evaluateAll(cells => cells.filter(cell => {
        const day = new URLSearchParams(cell.querySelector('.cc-calendar-day-number').hash.split('?')[1]).get('day');
        return day >= '2091-12-31' && !cell.querySelector('.cc-calendar-opening');
      }).map(cell => cell.ariaLabel));
      assert.deepEqual(missing, []);
    }
    const outside = dayCell(page, '2092-03-01');
    if (width === 390) {
      assert.equal(await outside.locator('.cc-calendar-count').innerText(), '2');
      await outside.tap();
    } else await outside.locator('.cc-calendar-day-number').click();
    await page.locator('.cc-calendar-group [data-id="2092-03-01"]').waitFor();
    assert.deepEqual(page.errors, []);
  });
}

test('dragging across New Year keeps the saved card in the same grid and Undo restores it', { skip }, async () => {
  const page = await open('owner');
  const brand = await api(page, 'POST', '/content/brands', { name: 'Year turn', zone: 'UTC' });
  const profile = await api(page, 'POST', '/content/profiles', { brand_id: brand.id, platform: 'x', handle: crypto.randomUUID() });
  const rule = await api(page, 'PATCH', '/content/profiles/' + profile.id + '/times', {
    version: 1, weekly: [[1, '11:30'], [2, '07:00'], [2, '08:00'], [2, '09:00']],
  });
  const [card] = await api(page, 'POST', '/content/posts', { batch: crypto.randomUUID(), brand: brand.id, platform: 'x',
    caption: 'Year turn', intent: 'review', choices: [{ profile: profile.id }] });
  const when = { source: 'weekly', ruleVersion: rule.rule_version, day: '2091-12-31', time: '11:30', offset: 'UTC+00:00', utc: '2091-12-31T11:30:00.000Z' };
  await api(page, 'POST', '/content/posts/' + card.id + '/hand', { version: 1, profileVersion: rule.version, brandVersion: 1, when });
  await page.goto(base + '/#content/x/calendar?brand=' + brand.id + '&month=2091-12');
  const before = dayCell(page, when.day).locator('.cc-calendar-post');
  const after = dayCell(page, '2092-01-01');
  await before.dragTo(after, { targetPosition: { x: 10, y: 10 } });
  const undo = page.getByRole('button', { name: 'Undo' });
  await undo.waitFor();
  assert.equal(await after.locator('.cc-calendar-post').count(), 1);
  await undo.click();
  await before.waitFor();
  const restored = await api(page, 'GET', '/content/posts/' + card.id);
  assert.deepEqual([restored.slot_at, restored.time_source], [when.utc, 'weekly']);
});

test('the list of this month starts at today, also after a look at another month', {skip}, async()=>{
  const page=await open('owner');
  const b=await api(page,'POST','/content/brands',{name:'Paper Boats',zone:'UTC'});
  await api(page,'POST','/content/profiles',{brand_id:b.id,platform:'x',handle:'paperboats'});
  await page.evaluate(id=>{location.hash='#content/x/calendar?brand='+id;},b.id);
  const nav=page.locator('.cc-calendar-nav');
  await nav.getByText('List',{exact:true}).click();
  await page.waitForFunction(()=>location.hash.includes('mode=list'));
  const start=await page.evaluate(()=>location.hash);
  assert.ok(!start.includes('month='));
  await nav.getByLabel('Previous month').click();
  await page.waitForFunction(()=>location.hash.includes('month='));
  await nav.getByLabel('Next month').click();
  await page.waitForFunction(()=>!location.hash.includes('month='));
  assert.equal(await page.evaluate(()=>location.hash),start);
  assert.deepEqual(page.errors,[]);
});
