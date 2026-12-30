import assert from 'node:assert/strict';
import { test } from 'node:test';
import { installPostingKey, livePostingVersion } from '../scripts/posting-key.mjs';
import { openData } from '../src/data.js';
import { recommended } from '../src/posting.js';
import { newDatabase } from './helpers.mjs';

const app={name:'board',vars:{COPY:'real',TEAM_DOMAIN:'example',POLICY_AUD:'policy'}};
const site='board.example.workers.dev';

test('only a single live version with the right login and database can receive a secret',async()=>{
  const versions=[{version_id:'one',percentage:100}];
  const bindings=Object.entries(app.vars).map(([name,text])=>({name,type:'plain_text',text}));
  bindings.push({name:'DATABASE_URL',type:'secret_text'});
  const ask=async path=>({result:path.endsWith('/subdomain')?{subdomain:'example'}:path.endsWith('/deployments')?
    {deployments:[{versions}]}:{resources:{bindings}}});
  const inspect=()=>livePostingVersion(app,{},ask);
  assert.deepEqual(await inspect(),{version:'one',site,hasSecret:false});
  versions.push({...versions[0]});
  await assert.rejects(inspect(),/live app/);
  versions.pop();
  bindings[1].text='changed';
  await assert.rejects(inspect(),/live app/);
  bindings[1].text='example';
  bindings.pop();
  await assert.rejects(inspect(),/live app/);
  bindings.push({type:'hyperdrive',name:'HYPERDRIVE',id:'door'});
  await assert.rejects(livePostingVersion(app,{hyperdrive:'door'},ask,async()=>'unsafe'),/live app/);
});

test('one owner code, hidden input only, interrupted replacement stays off and stale completion fails',async t=>{
  const db=await newDatabase('real',true);
  t.after(db.close);
  const data=await openData(db.db,'olive@example.com','real');
  const staff=await openData(db.db,'sam@example.com','real');
  const code=async()=>(await data.configurePosting((await data.posting()).settings.revision,'challenge',{site})).challenge;
  await assert.rejects(staff.configurePosting('','challenge',{site}),/owner/);
  const key=crypto.randomUUID()+'==';
  let installed=false,seen,argv;
  const setup={data,service:recommended.id,app,code:await code(),hidden:async()=>key,
    inspect:async()=>({site,version:installed?'two':'one',hasSecret:installed}),
    run:(args,{input})=>{argv=args;seen=JSON.parse(input);installed=true;}};
  await installPostingKey(setup);
  assert.ok(seen.key===key && !argv.join(' ').includes(key));
  assert.ok(!JSON.stringify(await data.exportAll()).includes(key));
  assert.equal((await data.posting()).settings.enabled,false);
  await assert.rejects(installPostingKey(setup),/setup code/);
  await assert.rejects(installPostingKey({...setup,code:await code(),run:()=>{throw Error(key);}}),
    error=>!error.message.includes(key) && /did not confirm/.test(error.message));
  assert.equal((await data.posting()).settings.ready,false);
  await assert.rejects(installPostingKey({...setup,code:await code(),hidden:async()=>'postgresql://owner:word@db.example/app',run:()=>assert.fail()}),/not a posting key/);
  await data.configurePosting((await data.posting()).settings.revision,'challenge',{site});
  await assert.rejects(installPostingKey({...setup,code:'wrong',run:()=>assert.fail()}),/setup code/);
  const scope=await data.beginPostingKey(await code(),recommended.id,app.name);
  await data.configurePosting(scope.revision,'disconnect');
  await assert.rejects(data.finishPostingKey(scope,false),/changed/);
  await installPostingKey({...setup,code:await code(),remove:true,hidden:()=>assert.fail(),run:()=>{installed=false;}});
  assert.equal((await data.posting()).settings.generation,'');
});
