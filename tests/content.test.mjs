import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openData } from '../src/data.js';
import { newDatabase, openApp, OTHER_BUSINESS } from './helpers.mjs';
import { restoreCheck } from './app-copy.mjs';
import { ROOT } from '../scripts/lib.mjs';

test('separate cards, one save, review cycles, moves, ownership and restore', async t => {
  const app = await openApp();
  t.after(app.close);
  const { owner, staff } = app;
  await app.db.query(OTHER_BUSINESS);
  const other = await app.as('zed@example.com');
  const brand = { name:'Paper Wheels', zone:'UTC' };
  assert.equal((await staff.post('/content/brands', brand)).status, 403);
  const b = (await owner.post('/content/brands', brand)).body;
  assert.ok(b.id, JSON.stringify(b));
  const account = handle => ({ brand_id:b.id, handle, platform:'x' });
  assert.equal((await other.post('/content/profiles', account('two'))).status, 404);
  const profiles = [];
  for (const name of ['one','two']) profiles.push((await owner.post('/content/profiles', account(name))).body);
  assert.equal((await owner.post('/content/profiles', account('@ONE'))).status, 409);
  const body = { brand:b.id, platform:'x', choices:profiles.map(p=>({profile:p.id})), caption:'Test', intent:'review', batch:crypto.randomUUID() };
  assert.equal((await staff.post('/content/posts', { ...body, role:'owner' })).status, 400);
  assert.equal((await staff.post('/content/intake', body)).status, 403);
  const rows = (await staff.post('/content/posts', body)).body;
  assert.equal(rows.length,2,JSON.stringify(rows));
  const ids = rows.map(r=>r.id).sort();
  assert.deepEqual((await staff.post('/content/posts',body)).body.map(r=>r.id).sort(),ids);
  const path = '/content/posts/' + rows[0].id;
  assert.equal((await other.get(path)).status,404);
  assert.equal((await staff.post(path+'/reject',{version:1,reason:'fix'})).status,403);
  for (const version of [1,3]) {
    assert.equal((await owner.post(path+'/reject',{version,reason:'fix '+version})).body.state,'rejected');
    assert.equal((await staff.patch(path,{version:version+1,intent:'review',caption:'new'})).body.reason,'');
  }
  const history = (await staff.get('/history?type=content-post&id='+rows[0].id)).body;
  assert.deepEqual(history.items.filter(r=>r.action==='rejected').map(r=>r.after.reason),['fix 3','fix 1']);
  const when = time => ({ day:'2090-01-05', time, utc:'2090-01-05T'+time+':00.000Z', offset:'UTC+00:00', source:'custom' });
  const decision = { version:5, brandVersion:1, profileVersion:1, when:when('13:00') };
  assert.equal((await staff.post(path+'/hand',decision)).status,403);
  assert.equal((await owner.post(path+'/hand',decision)).body.state,'scheduled');
  assert.equal((await owner.post(path+'/hand',decision)).status,409);
  const second = (await staff.post('/content/posts',{...body,batch:crypto.randomUUID()})).body;
  assert.equal((await owner.post('/content/posts/'+second[0].id+'/hand',{...decision,version:1})).status,409);
  assert.equal((await owner.patch('/content/brands/'+b.id,{version:1,archived:true})).status,409);
  assert.equal((await owner.patch('/content/profiles/'+profiles[0].id,{version:1,archived:true})).status,409);
  assert.equal((await owner.post(path+'/trash',{version:6})).status,404);
  assert.equal((await owner.post(path+'/reject',{version:6,reason:'Wait'})).status,409);
  assert.equal((await owner.post(path+'/move',{...decision,version:6,when:when('12:00')})).body.slot_at,when('12:00').utc);
  assert.deepEqual((await owner.get('/content/busy')).body,[{profile_id:profiles[0].id,slot_at:when('12:00').utc}]);
  const another = '/content/posts/'+second[0].id;
  assert.equal((await owner.post(another+'/hand',{...decision,version:1})).body.state,'scheduled');
  assert.equal((await owner.post(another+'/release',{version:2})).body.slot_at,null);
  assert.equal((await owner.post(another+'/reject',{version:3,reason:'Wait'})).body.slot_at,null);
  assert.equal((await owner.post(path+'/posted',{version:7,live_url:'javascript:alert(1)'})).status,400);
  assert.equal((await owner.post(path+'/posted',{version:7})).body.state,'posted');
  assert.deepEqual((await owner.get('/content/busy')).body,[]);
  assert.equal((await owner.post(path+'/release',{version:8})).status,409);
  assert.equal((await staff.get('/content/posts?platform=x')).body.length,4);
  assert.deepEqual((await other.get('/content/busy')).body,[]);
  const copy = (await owner.post('/export',{})).body;
  assert.equal(copy.tables.content_posts.length,4);
  const check = restoreCheck(ROOT,copy);
  assert.equal(check.status,0,check.output);
});

test('only scheduled examples reserve a time, and removing the account or brand removes its bookings', async t => {
  const local = await newDatabase('local', true);
  t.after(local.close);
  const data = await openData(local.db, 'olive@example.com', 'local');
  const brand = await data.saveBrand(null, { name:'Shapes', zone:'UTC' });
  const profile = await data.saveProfile(null, { brand_id:brand.id, platform:'x', handle:'shapes' });
  const sample = { profile_id:profile.id, caption:'Test', media:[], options:{}, proposed_at:'2026-01-01T09:00:00.000Z' };
  await data.seedPosts([{ ...sample, batch:crypto.randomUUID(), state:'posted', posted_at:sample.proposed_at }]);
  assert.deepEqual(await data.busyTimes(), []);
  for (const table of ['content_posts', 'content_profiles', 'content_brands']) {
    await data.seedPosts([{ ...sample, batch:crypto.randomUUID(), state:'scheduled', posted_at:null }]);
    assert.equal((await data.busyTimes()).length, 1);
    await local.db.query("DELETE FROM " + table + " WHERE account_id = 'acct-demo'");
    assert.deepEqual(await data.busyTimes(), []);
    if (table === 'content_profiles') {
      const next = await data.saveProfile(null, { brand_id:brand.id, platform:'x', handle:'newshapes' });
      sample.profile_id = next.id;
    }
  }
});
