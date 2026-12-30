import { Refusal } from '../src/refusal.js';
import { neverShowWord } from './lib.mjs';

const blocked = () => new Refusal(409,'The live app, login or storage does not match this folder. Check the real deployment before setting up posting.');

// A set of database bindings alone cannot distinguish two versions in a split deployment.
export async function livePostingVersion(app,checked,ask,whyNotKeep) {
  if (!/^[a-z0-9-]+$/.test(app.name)) throw blocked();
  const path='/workers/scripts/'+app.name;
  const {subdomain}= (await ask('/workers/subdomain')).result;
  if (!/^[a-z0-9-]+$/.test(subdomain || '')) throw blocked();
  const live=(await ask(path+'/deployments')).result?.deployments?.[0]?.versions;
  if (live?.length!==1 || live[0].percentage!==100 || !live[0].version_id) throw blocked();
  const version=live[0].version_id;
  const bindings=(await ask(path+'/versions/'+version)).result?.resources?.bindings;
  if (!Array.isArray(bindings) || new Set(bindings.map(b=>b.name)).size!==bindings.length) throw blocked();
  const binding=name=>bindings.find(b=>b.name===name);
  for (const name of ['TEAM_DOMAIN','POLICY_AUD','COPY']) {
    if (!app.vars[name] || binding(name)?.type!=='plain_text' || binding(name).text!==app.vars[name]) throw blocked();
  }
  const files=app.r2_buckets?.find(b=>b.binding==='CONTENT_FILES');
  if (binding('CONTENT_FILES')?.bucket_name!==files?.bucket_name || app.vars.COPY!=='real') throw blocked();
  if (checked.hyperdrive) {
    const door=binding('HYPERDRIVE');
    if (door?.type!=='hyperdrive' || door.id!==checked.hyperdrive || await whyNotKeep('real',door.id)) throw blocked();
  } else if (binding('HYPERDRIVE') || binding('DATABASE_URL')?.type!=='secret_text') throw blocked();
  return {version,site:app.name+'.'+subdomain+'.workers.dev',hasSecret:binding('POSTING_CONNECTION')?.type==='secret_text'};
}

// No key in argv, files, SQL, application logs or errors. Cloudflare's reply
// can echo input, so no error from the secret command crosses this boundary.
export async function installPostingKey({data,service,app,code,remove,inspect,hidden,run}) {
  const before=await inspect();
  const scope=await data.beginPostingKey(code,service,app.name);
  if (scope.site!==before.site) throw blocked();
  const key=remove ? '' : await hidden('Paste the complete posting key');
  neverShowWord(key);
  // The database address was pasted a moment ago, so it's the easy mistake here.
  if (key.includes('://')) throw new Refusal(400,'That is an address, not a posting key. Nothing was sent. Get a new setup code and paste the posting key.');
  if (!remove && !/^[!-~]{1,4096}$/.test(key)) throw new Refusal(400,'The key is missing or contains spaces. Get a new setup code and paste the complete key.');
  const {settings}=await data.posting();
  if (settings.revision!==scope.revision || settings.generation!==scope.generation || settings.ready || (await inspect()).version!==before.version) throw blocked();
  try {
    if (!remove) {
      run(['secret','put','POSTING_CONNECTION','--env','real'],{input:JSON.stringify({...scope,key}),timeout:60000});
    } else if (before.hasSecret) {
      run(['secret','delete','POSTING_CONNECTION','--env','real'],{input:'y\n',timeout:60000});
    }
  } catch {
    throw new Refusal(503,'Cloudflare did not confirm the change. Check Connections before continuing. Revoke an unwanted key at the service.');
  }
  const after=await inspect();
  if (after.site!==before.site || after.hasSecret===remove || (!remove && after.version===before.version)) throw blocked();
  await data.finishPostingKey(scope,remove);
}
