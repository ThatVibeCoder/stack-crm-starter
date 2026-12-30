import assert from 'node:assert/strict';
import { test } from 'node:test';
import { afterRestore, openData } from '../src/data.js';
import { newDatabase } from './helpers.mjs';
import { restoreCheck } from './app-copy.mjs';
import { ROOT } from '../scripts/lib.mjs';

async function fixture(t, copy='practice') {
  const database = await newDatabase(copy,true);
  t.after(database.close);
  const data = await openData(database.db,'olive@example.com',copy);
  const brand = await data.saveBrand(null,{name:'Origami',zone:'UTC'});
  const profile = await data.saveProfile(null,{brand_id:brand.id, platform:'x',handle:'folds'});
  const draft = async () => (await data.createPosts({brand:brand.id,platform:'x', choices:[{profile:profile.id}],
    caption:'Fold once.', batch:crypto.randomUUID(), intent:'review'}))[0];
  const connect = async () => {
    let c = await data.configurePosting((await data.posting()).settings.revision,'connect');
    c = await data.configurePosting(c.revision,'link',{ ...profile,profile:profile.id,destination:profile.id });
    return data.configurePosting(c.revision,'on');
  };
  return {data,db:database.db,profile,draft,connect};
}
const approval = (c, time='13:00') => ({version:1,brandVersion:1,profileVersion:1,revision:c.revision,confirmed:true,
  when:{day:'2090-01-05',time,offset:'UTC+00:00',source:'custom',utc:'2090-01-05T'+time+':00.000Z'}});

test('full copy keeps claims and receipts, load turns Off and retires even an earlier Review card',async t=>{
  const {data,db,profile,draft,connect}=await fixture(t);
  const c=await connect();
  const card=await draft();
  const earlier=await draft();
  await data.claimDelivery(card.id,approval(c),profile.id);
  await data.finishDelivery(card.id,2,{submissionId:'example',state:'queued'});
  const copy=await data.exportAll();
  assert.equal(copy.tables.content_receipts[0].submission,'example');
  const check=restoreCheck(ROOT,copy);
  assert.equal(check.status,0,check.output);
  const target=await newDatabase('practice');
  t.after(target.close);
  await target.db.transaction(async tx=>{await tx.query(check.sql);await afterRestore(tx);});
  const restored=await openData(target.db,'olive@example.com','practice');
  const {settings}=await restored.posting();
  assert.equal(settings.enabled,false);
  assert.equal(settings.ready,false);
  assert.deepEqual(settings.links,{});
  assert.equal((await restored.getContent(card.id)).restored,true);
  await assert.rejects(restored.claimDelivery(earlier.id,approval(settings,'14:00'),profile.id),/Check this one/);
  const security=await db.query("SELECT relrowsecurity FROM pg_class WHERE relname IN ('content_connections','content_receipts')");
  assert.deepEqual(security.rows.map(r=>r.relrowsecurity),[true,true]);
});
