import { Refusal } from './refusal.js';
import { verify, originalStream } from './content-files.js';

const uncertain = () => new Refusal(409,'Check this one. Open the post and check the service. Do not post again.');
const stale = () => new Refusal(409,'The account or settings changed. Refresh and review them again.');
const noMatch = () => new Refusal(409,'No single matching account. Check the handle and platform in Connections and at the service.');

// Race the whole operation, including the body read. An adapter that ignores
// cancellation still cannot continue the caller or trigger another schedule.
async function bounded(work, ms) {
  let timer;
  const controller = new AbortController();
  try {
    return await Promise.race([work(controller.signal),new Promise((_,reject)=>{
      timer=setTimeout(()=>{ controller.abort(); reject(new Refusal(503,'The service did not answer. Check the connection.')); },ms);
    })]);
  } finally { clearTimeout(timer); }
}

async function discover(runtime,c,profiles) {
  try {
    return await bounded(signal=>runtime.open(c,profiles,signal).profiles(),4000);
  } catch {
    throw new Refusal(503,'Could not read accounts. Check the service key and connected accounts in Settings → Connections.');
  }
}
function match(remote,p) {
  const matches = remote.filter(r=>r.platform === p.platform && r.handle.replace(/^@/,'').normalize().toLowerCase() === p.handle);
  if (matches.length !== 1 || !matches[0].id) throw noMatch();
  return matches[0].id;
}

export async function serviceSettings(data,runtime,body) {
  const {settings:c,count}=await data.posting();
  const {profiles}=await data.contentSetup();
  const connected=runtime.available(c);
  const {demo,guide}=runtime;
  const summary={demo,guide,connected,count,revision:c.revision,enabled:connected && c.enabled,linked:Object.keys(c.links),
    configured:Boolean(c.generation), profiles:profiles.filter(p=>!p.archived || c.links[p.id])};
  if (!body) return summary;
  const {action,revision,profile}=body;
  if (Object.keys(body).some(k=>!['action','revision','profile'].includes(k))) throw stale();
  if (action==='off' || action==='disconnect' || action==='unlink' || (demo && action==='connect')) {
    await data.configurePosting(revision,action,{profile});
  } else if (action==='challenge' && runtime.site) {
    const {challenge}=await data.configurePosting(revision,action,{site:runtime.site});
    return {challenge};
  } else {
    if (!connected || c.revision!==revision || !['link','on','discover'].includes(action)) throw stale();
    const remote=await discover(runtime,c,profiles);
    if (action==='discover') return { accounts:remote.map(({handle,platform})=>({handle,platform})) };
    if (action==='link') {
      const p=profiles.find(x=>x.id===profile && !x.archived);
      if (!p) throw noMatch();
      await data.configurePosting(revision,action,{...p,profile,destination:match(remote,p)});
    } else {
      for (const p of profiles.filter(p=>c.links[p.id])) {
        if (p.archived || match(remote,p)!==c.links[p.id]) throw noMatch();
      }
      await data.configurePosting(revision,action);
    }
  }
  return {saved:true};
}

export async function approve(data,runtime,bucket,id,body,timeout=90_000) {
  const {settings:c}=await data.posting();
  const post=await data.getContent(id);
  if (post.delivery || post.restored || post.hand_only) throw uncertain();
  const {profiles}=await data.contentSetup();
  const p=profiles.find(x=>x.id===post.profile_id);
  if (!p || !runtime.available(c) || !c.enabled || !c.links[p.id] || c.revision!==body.revision ||
      post.state!=='review' || post.version!==body.version) throw stale();
  const media=[];
  for (const file of post.media) media.push(await data.getFile(file));
  const cover=post.options.coverId && await data.getFile(post.options.coverId);
  const files=cover ? [...media,cover] : media;
  const utc=body.when?.utc;
  const destination=c.links[p.id];
  const metadata = ({id,mime,bytes}) => ({id,mime,bytes});
  const snapshot={platform:p.platform,destination,media:media.map(metadata),cover:cover && metadata(cover),
    options:post.options,caption:post.caption,utc};
  runtime.open(c,profiles).validate(snapshot);
  for (const file of files) await verify(bucket,file);
  if (match(await discover(runtime,c,profiles),p)!==destination) throw noMatch();

  let claimed;
  try {
    claimed=await data.claimDelivery(id,body,destination);
  } catch (error) {
    if (error instanceof Refusal && error.status<500) throw error;
    throw uncertain(); // includes a lost COMMIT reply
  }
  try {
    const deadline=Date.now()+timeout;
    const refs=[];
    const authorized = async () => {
      const {settings}=await data.posting();
      if (settings.revision!==c.revision || !settings.enabled || Date.now()>=deadline || Date.parse(utc)<=Date.now()) throw uncertain();
      return settings;
    };
    for (const file of files) {
      const stream=await originalStream(bucket,file);
      await authorized();
      refs.push(await bounded(signal=>runtime.open(c,profiles,signal).upload({ mime:file.mime,bytes:file.bytes,body:stream }),deadline-Date.now()));
    }
    // Off or a role change during transfer stops the booking. A booking
    // already dispatched cannot be recalled by changing local settings.
    const current=await authorized();
    const receipt=await bounded(signal=>{
      const client=runtime.open(current,profiles,signal);
      return client.schedule(client.prepare(snapshot,refs),utc);
    },deadline-Date.now());
    if (typeof receipt?.submissionId!=='string' || !receipt.submissionId || receipt.submissionId.length>300) throw uncertain();
    const state=receipt.utc===utc?'queued':'checking';
    return await data.finishDelivery(id,claimed.version,{submissionId:receipt.submissionId,state});
  } catch { throw uncertain(); }
}

export async function checkDelivery(data,runtime,id) {
  const {settings:c}=await data.posting();
  if (!runtime.available(c)) throw uncertain();
  const receipt=await data.checkReceipt(id,c.revision);
  try {
    const result=await bounded(signal=>runtime.open(c,[],signal).status(receipt),6000);
    return await data.finishDelivery(id,receipt.version,{state:result.state,url:result.url});
  } catch { throw uncertain(); }
}
