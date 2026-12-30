import assert from 'node:assert/strict';
import { test } from 'node:test';
import { afterRestore, openData } from '../src/data.js';
import { newDatabase, openApp, OTHER_BUSINESS } from './helpers.mjs';
import { approve, checkDelivery, serviceSettings } from '../src/content-delivery.js';
import { recommended, postingFor } from '../src/posting.js';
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
  await target.db.transaction(async tx=>{await tx.query(check.sql);});
  assert.equal((await target.db.query('SELECT enabled FROM content_connections')).rows[0].enabled,false);
  await db.transaction(afterRestore);
  assert.equal((await data.posting()).settings.enabled,false);
  const restored=await openData(target.db,'olive@example.com','practice');
  const {settings}=await restored.posting();
  assert.equal(settings.enabled,false);
  assert.equal(settings.ready,false);
  assert.deepEqual(settings.links,{});
  assert.equal((await restored.getContent(card.id)).restored,true);
  await assert.rejects(restored.claimDelivery(earlier.id,approval(settings,'14:00'),profile.id),/Check this one/);
  const staff=await openData(target.db,'sam@example.com','practice');
  const recover={version:1,checked:true};
  await assert.rejects(staff.postAction(earlier.id,'recover',recover),{status:403});
  await assert.rejects(restored.postAction(earlier.id,'recover',{version:1}),{status:400});
  await assert.rejects(restored.postAction(card.id,'recover',{...recover,version:3}),/locked/);
  const manual=await restored.postAction(earlier.id,'recover',recover);
  assert.equal(manual.hand_only,true);
  let fresh=await restored.configurePosting(settings.revision,'connect');
  fresh=await restored.configurePosting(fresh.revision,'link',{...profile,profile:profile.id,destination:profile.id});
  fresh=await restored.configurePosting(fresh.revision,'on');
  const decision={...approval(fresh,'14:00'),version:manual.version};
  await assert.rejects(restored.claimDelivery(earlier.id,decision,profile.id),/Check this one/);
  const {when,version,profileVersion,brandVersion}=decision;
  const hand=await restored.postAction(earlier.id,'hand',{version,profileVersion,brandVersion,when});
  assert.equal(hand.state,'scheduled');
  assert.equal((await restored.postAction(hand.id,'release',{version:hand.version})).slot_at,null);
  const security=await db.query("SELECT relrowsecurity FROM pg_class WHERE relname IN ('content_connections','content_receipts')");
  assert.deepEqual(security.rows.map(r=>r.relrowsecurity),[true,true]);
});


const demo = postingFor({COPY:'practice'},new Request('https://app.example'));
function unreliable(overrides) {
  return {...demo,open:(...args)=>({...demo.open(...args),...overrides})};
}

test('timeout, malformed reply, crash during send or after acceptance never dispatch twice', async t=>{
  const {data,draft,connect}=await fixture(t);
  const c=await connect();
  let sends=0;
  const stuck=Promise.withResolvers();
  for (const [index,mode] of ['timeout','malformed','during','after','commit'].entries()) {
    const card=await draft();
    const args=approval(c,'14:0'+index);
    const runtime=unreliable({schedule:async (_,utc)=>{
      sends++;
      if (mode==='timeout') await stuck.promise;
      if (mode==='malformed') return {};
      if (mode==='during') throw Error('connection dropped');
      return {submissionId:crypto.randomUUID(),utc};
    }});
    const lost=async()=>{throw Error('reply lost');};
    const caller={...data};
    if(mode==='after') caller.finishDelivery=lost;
    if(mode==='commit') caller.claimDelivery=async(...args)=>{await data.claimDelivery(...args);await lost();};
    await assert.rejects(approve(caller,runtime,null,card.id,args,mode==='timeout'?1500:90_000),/Check this one/);
    await assert.rejects(approve(data,runtime,null,card.id,args),/Check this one/);
    await assert.rejects(checkDelivery(data,runtime,card.id),/Check this one/);
    assert.equal((await data.getContent(card.id)).delivery,'checking');
  }
  stuck.resolve();
  await new Promise(resolve=>setTimeout(resolve,20));
  assert.equal(sends,4);
});

test('a slow send locks editing, hand actions, removal and a second worker, even across disconnect',async t=>{
  const {data,draft,connect,profile}=await fixture(t);
  const c=await connect();
  const card=await draft();
  const args=approval(c);
  let sends=0;
  const start=Promise.withResolvers(), finish=Promise.withResolvers();
  const runtime=unreliable({schedule:async (_,utc)=>{
    sends++;start.resolve();await finish.promise;return {submissionId:'once',utc};
  }});
  const waiting=approve(data,runtime,null,card.id,args);
  await start.promise;
  for (const action of ['edit','release','move','posted','hand','reject']) {
    await assert.rejects(data.postAction(card.id,action,{...args,version:2}),/locked/);
  }
  await assert.rejects(data.saveProfile(profile.id,{version:1,archived:true}),/scheduled/);
  await assert.rejects(approve(data,runtime,null,card.id,args),/Check this one/);
  await serviceSettings(data,runtime,{action:'disconnect',revision:c.revision});
  finish.resolve();
  assert.equal((await waiting).delivery,'queued');
  await assert.rejects(checkDelivery(data,runtime,card.id),/Check this one/);
  assert.equal(sends,1);
});

test('read back the original receipt only, never dispatch for Check or stale edits',async t=>{
  const {data,draft,connect}=await fixture(t);
  const c=await connect();
  let sends=0,reads=0;
  const runtime=unreliable({
    schedule:async()=>{sends++;return {submissionId:'receipt'};},
    status:async({submissionId,utc})=>{
      assert.equal(submissionId,'receipt');assert.equal(utc,approval(c).when.utc);
      reads++;return {state:'posted'};
    },
  });
  const card=await draft();
  const stale=await draft();
  await data.postAction(stale.id,'edit',{version:1,caption:'Changed',intent:'review'});
  await assert.rejects(approve(data,runtime,null,stale.id,approval(c)),/changed/);
  await assert.rejects(approve(data,unreliable({profiles:async()=>[]}),null,card.id,approval(c)),/matching/);
  assert.equal((await approve(data,runtime,null,card.id,approval(c))).delivery,'checking');
  assert.equal((await checkDelivery(data,runtime,card.id)).state,'posted');
  await assert.rejects(checkDelivery(data,runtime,card.id),/Check this one/);
  assert.deepEqual([sends,reads],[1,1]);
});

test('owner routes reject staff, strangers, another business, forged destinations and delete',async t=>{
  const app=await openApp();
  t.after(app.close);
  const {owner,staff}=app;
  await app.db.query(OTHER_BUSINESS);
  const other=await app.as('zed@example.com');
  const service='/content/service';
  const {body:brand}=await owner.post('/content/brands',{name:'Shapes',zone:'UTC'});
  const {body:p}=await owner.post('/content/profiles',{brand_id:brand.id,platform:'x',handle:'folds'});
  const {body:[card]}=await staff.post('/content/posts',{brand:brand.id,platform:'x',choices:[{profile:p.id}],
    caption:'Paper',batch:crypto.randomUUID(),intent:'review'});
  const path='/content/posts/'+card.id;
  assert.equal((await app.raw('/api'+service)).status,401);
  assert.equal((await (await app.as('stranger@example.com')).get(service)).status,403);
  assert.equal((await staff.get(service)).status,403);
  for (const action of ['connect','on','off','challenge','discover','link','unlink','disconnect'])
    assert.equal((await staff.post(service,{action})).status,403);
  for(const action of ['approve','check']) assert.equal((await staff.post(path+'/'+action,{})).status,403);
  const config=async()=> (await owner.get(service)).body;
  const change=async(action,extra={})=>owner.post(service,{action,revision:(await config()).revision,...extra});
  assert.equal((await config()).enabled,false);
  assert.equal((await change('connect')).status,200);
  assert.equal((await change('link',{profile:p.id,destination:'other'})).status,409);
  assert.equal((await change('link',{profile:p.id})).status,200);
  assert.equal((await config()).enabled,false);
  await change('on');
  const args=approval(await config());
  assert.equal((await other.post(path+'/approve',args)).status,404);
  assert.equal((await owner.post(path+'/approve',args)).body.delivery,'queued');
  assert.equal((await owner.post(path+'/trash',{version:3})).status,404);
  assert.equal((await owner.post(path+'/approve',args)).status,409);
  await change('off');
  assert.equal((await owner.post(path+'/check',{})).body.delivery,'queued');
});

test('no transport on local, practice, mismatched Worker, business or generation',()=>{
  const site='board.example.workers.dev';
  const secret={site,account:'one',service:recommended.id,generation:'first',key:crypto.randomUUID()};
  const c={account_id:'one',ready:true,service:secret.service,generation:'first'};
  for(const copy of ['local','practice','real']) {
    const req=new Request('https://'+site);
    const env={COPY:copy,POSTING_CONNECTION:JSON.stringify(secret)};
    const runtime=postingFor(env,req,()=>assert.fail('network'));
    assert.equal(runtime.available(c),copy==='real');
    for(const field of ['account_id','generation','service']) assert.equal(runtime.available({...c,[field]:'different'}),false);
    assert.equal(postingFor(env,req).available(c),false);
    assert.equal(postingFor(env,new Request('https://other.example.workers.dev'),()=>{}).available(c),false);
    assert.throws(()=>runtime.open({...c,generation:"old"},[]),/off/);
    assert.equal(JSON.stringify(runtime).includes(secret.key),false);
  }
});

test('disconnect during a file transfer stops later files and the booking',async t=>{
  const {data,profile,connect}=await fixture(t);
  const c=await connect();
  const media=[];
  const brand=profile.brand_id;
  const checksum='a'.repeat(32);
  for(let i=0;i<2;i++) {
    const id=crypto.randomUUID();
    await data.registerFile({id,brand_id:brand,bytes:3,mime:'image/jpeg',checksum});
    media.push(id);
  }
  const [card]=await data.createPosts({brand,platform:'x',choices:[{profile:profile.id}],media,
    caption:'Two folds.',batch:crypto.randomUUID(),intent:'review'});
  const object={size:3,etag:checksum,body:new ReadableStream()};
  const bucket={head:async()=>object,get:async()=>object};
  let transfers=0,sends=0;
  const runtime=unreliable({
    upload:async()=>{transfers++;await data.configurePosting(c.revision,'disconnect');return 'uploaded';},
    schedule:async()=>{sends++;},
  });
  await assert.rejects(approve(data,runtime,bucket,card.id,{...approval(c),previewed:true}),/Check this one/);
  assert.deepEqual([transfers,sends],[1,0]);
  assert.equal((await data.getContent(card.id)).delivery,'checking');
});

test('a closed app needs no timer, the pretend service reports posted when due', async()=>{
  const service=demo.open({ready:true,service:'pretend',generation:'demo'},[]);
  const utc='2000-01-01T00:00:00.000Z';
  const result=await service.status({submissionId:'original',utc});
  assert.equal(result.state,'posted');
});
