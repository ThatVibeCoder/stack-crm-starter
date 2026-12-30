// One platform at a time. Keep the entire set of reservations when narrowing the visible list.
import { deliveryLabel } from './content-service.js';
import { calendar } from './content-calendar.js';
import { editor } from './content-editor.js';
import { PLATFORMS, clockLabel, dateLabel, zoneLabel, openings } from './content-rules.js';
import { button, el, handsOff, keepFocus, toast } from './ui.js';
import { getFresh } from './server.js';
import { icon } from './icons.js';
import { detail, postControls, movePost, moveForm } from './content-post.js';
import { markPlace } from './sidebar.js';

const link = (href, title, cls='') => el('a',{href,class:cls},title);
const titleOf = post => post.options.title || post.caption.trim().split('\n')[0] || (post.media.length?'Media post':'Untitled draft');
const quiet = text => el('span',{class:'quiet'},text);
const labels = { review:'Needs review', draft:'Drafts', rejected:'Rejected', attention:'Needs attention', scheduled:'Scheduled', posted:'Posted in 7 days' };
const count = (ctx,key) => ctx.posts.filter(p=>ctx.matches(p,key)).length;
const person = (ctx,p) => ctx.profiles.find(s=>s.id===p.profile_id);
const byTime = (a,b) => a.utc.localeCompare(b.utc);
const cover = post => post.options.coverId || post.media[post.options.coverIndex || 0];

function thumb(post,files) {
  const id = cover(post);
  const video = files.find(f=>f.id===post.media[0])?.mime==='video/mp4';
  const box = el('span',{class:'cc-thumb'});
  if (id && (!video || post.options.coverId)) box.append(el('img',{src:'/api/content/files/'+id,loading:'lazy',alt:'',onerror:()=>box.replaceChildren('File missing')}));
  else if (video) box.append(el('video',{muted:true,playsInline:true,preload:'metadata','aria-hidden':'true',
    src:'/api/content/files/'+id+'#t='+(post.options.frameMs || 1)/1000,onerror:()=>box.replaceChildren('File missing')}));
  else box.append(icon('form'));
  if (video || post.media.length>1) box.append(el('small',{},video?'▶':post.media.length+' photos'));
  return box;
}

function header(ctx) {
  const {href,platform,brand,brands,owner,tab,query,allProfiles,me} = ctx;
  const filter = (title,options,key) => el('select',{'aria-label':title,onchange:e=>{
    location.hash=href(['calendar','review'].includes(tab)?tab:'',{[key]:e.target.value,...(key==='brand' && {profile:''})});
  }},options.map(([value,text])=>el('option',{value,selected:value===(key==='brand'?brand?.id:query.get(key))},text)));
  const stats = count(ctx,'review');
  const locked = ctx.currentPost?.delivery || ctx.currentPost?.restored;
  const method = locked ? 'Do not post again' : ctx.currentPost?.hand_only?'Post by hand':ctx.automation.enabled?'Automatic posting available':'Post by hand';
  const note = locked ? 'Check this post at the service.' : ctx.automation.enabled?'Check the method on each post.':
    ctx.posts.some(p=>p.delivery)?'Check earlier bookings at the service.':'You publish each post yourself.';
  const tabs = [['','Overview'],['review','Review'],['calendar','Calendar']];
  const heading = el('div',{class:'cc-heading'},el('div',{class:'cc-identity'},icon(platform),el('div',{},
    el('h1',{},PLATFORMS[platform].name),quiet(brand?brand.name+' · '+zoneLabel(brand.zone):'Content'))),
    !ctx.editing && el('div',{class:'cc-tools'},
      brands.length>1 && filter('Brand',brands.map(b=>[b.id,b.name]),'brand'),
      allProfiles.length>0 && filter('Account',[['','All accounts'],...allProfiles.map(p=>[p.id,'@'+p.handle])],'profile'),
      tab!=='calendar' && allProfiles.length>0 && link(href('new'),'+ Create post','cc-primary')));
  return el('header',{},heading,el('div',{class:'cc-tabs'},tabs.map(([key,name])=>
    el('a',{href:href(key),'aria-current':tab===key?'page':null},name,key==='review' && el('span',{},String(stats)))),
    owner && link('#settings/times','Posting times','cc-times')),
  el('div',{class:'cc-method'},el('strong',{},method),
    me.copy!=='real' ? 'Pretend only. Nothing will be sent.' : note,
    owner && link('#settings/connections','Connections')));
}

function overview(ctx) {
  const {posts,profiles,href,brand,now,owner} = ctx;
  const totals = [['review','check'],['scheduled','month'],['posted','send'],['attention','clock']];
  const metrics = el('div',{class:'cc-metrics'},totals.map(([key,symbol])=>el('a',{
    class:'cc-metric '+key,href:href(key==='review'||key==='attention'?'review':'calendar',{filter:key})},
    el('span',{},labels[key]),el('strong',{},String(count(ctx,key))),icon(symbol))));
  const entries = posts.filter(p=>ctx.matches(p,'scheduled')).map(p=>({utc:p.slot_at,post:p,profile:person(ctx,p)}));
  for (const profile of profiles) {
    const busy = posts.filter(p=>p.profile_id===profile.id && p.slot_at).map(p=>p.slot_at);
    for (const utc of openings(profile.weekly,brand.zone,now,busy).slice(0,8)) entries.push({utc,profile});
  }
  const upcoming = el('section',{class:'cc-panel'},el('div',{class:'cc-between'},el('h2',{},'Up next'),link(href('calendar'),'View calendar →')));
  for (const {utc,post,profile} of entries.sort(byTime).slice(0,8)) {
    upcoming.append(el('a',{class:'cc-upcoming'+(post?'':' cc-open'), href:post?href('post/'+post.id):href('new',{profile:profile.id,at:utc})},
      el('time',{dateTime:utc},dateLabel(utc,brand.zone)),post ? ctx.thumb(post) : el('span',{class:'cc-thumb'},icon('add')),
      el('div',{},el('strong',{},post?titleOf(post):'Open time'),quiet('@'+profile.handle)),
      el('span',{class:'cc-tag'},post?(deliveryLabel(post,now)||'By hand'):'Create')));
  }
  if (!entries.length) upcoming.append(el('p',{class:'empty'},'Nothing planned yet. ',link(href('new'),'Create a post'),owner && ' or ',owner && link('#settings/times','add times'),'.'));
  // Show different covers when there are several posts about the same piece.
  const pending = posts.filter(p=>ctx.matches(p,'review'));
  const picks = [];
  for (const p of pending) {
    if (cover(p) && !picks.some(other=>cover(other)===cover(p))) picks.push(p);
    if (picks.length===3) break;
  }
  if (picks.length<3) picks.push(...pending.filter(p=>!picks.includes(p)).slice(0,3-picks.length));
  const side = el('aside',{class:'cc-side'},el('section',{class:'cc-panel'},el('div',{class:'cc-between'},el('h2',{},'Ready for review'),link(href('review'),'View all →')),
    picks.length ? el('div',{class:'cc-picks'},picks.map(p=>el('a',{href:href('post/'+p.id)},ctx.thumb(p),el('strong',{},titleOf(p))))) : quiet('All caught up.')),
    el('section',{class:'cc-panel'},el('h2',{},'Posting schedule'),profiles.map(p=>el('div',{class:'cc-schedule'},el('strong',{},'@'+p.handle),
      p.weekly.length ? el('div',{class:'actions'},p.weekly.map(([d,t])=>el('span',{class:'cc-tag'},['','Mon','Tue','Wed','Thu','Fri','Sat','Sun'][d]+' '+clockLabel(t)))) : quiet('Pick a date for each post.'))),
      owner && el('div',{class:'actions'},link('#settings/brands','Add brand'),link('#settings/profiles','Add account'))));
  return el('div',{},metrics,el('div',{class:'cc-overview'},upcoming,side));
}

function review(ctx) {
  const {posts,platform,href,query,brand} = ctx;
  const keys=['review','draft','rejected','attention','scheduled','posted'];
  const filter=keys.includes(query.get('filter'))?query.get('filter'):'review';
  const cards=posts.filter(p=>ctx.matches(p,filter));
  const style=['instagram','tiktok'].includes(platform)?'portrait':platform==='youtube'?'wide':'feed';
  const group = el('section',{class:'cc-review '+style});
  const tabs = el('div',{class:'cc-filters'},keys.slice(0,4).map(key=>el('a',{href:href('review',{filter:key}),'aria-current':key===filter?'page':null},labels[key]+' ('+count(ctx,key)+')')));
  const more = button('Show more',draw);
  let index=0;
  function draw() {
    for (const p of cards.slice(index,index+30)) {
      const path=href('post/'+p.id);
      const profile=person(ctx,p);
      group.append(el('article',{class:'cc-panel','data-id':p.id},
        el('a',{class:'cc-tile',href:path},(style!=='feed'||p.media.length>0) && ctx.thumb(p),
          el('strong',{},'@'+profile.handle),el('span',{class:'cc-copy'},style==='feed'?p.caption:titleOf(p))),
        quiet((p.slot_at||p.proposed_at?dateLabel(p.slot_at||p.proposed_at,brand.zone):'No time yet')+' · '+
          (deliveryLabel(p,ctx.now)||(p.state==='review' && !p.hand_only && ctx.automation.enabled && ctx.automation.linked.includes(p.profile_id)?'Automatic available':'By hand'))),
        p.reason && el('div',{class:'cc-error'},p.reason),
        !p.delivery && !p.restored && p.state==='scheduled' && p.slot_at<=ctx.now && el('div',{class:'cc-error'},'Missed'),
        postControls(ctx,p)));
    }
    index+=30;
    more.hidden=index>=cards.length;
  }
  draw();
  return el('div',{},tabs,!cards.length && el('div',{class:'cc-panel'},el('h2',{},filter==='review'?'All caught up':'No posts here'),
    el('div',{class:'actions'},link(href('review',{filter:'draft'}),'Drafts'),link(href('new'),'Create post'))),group,more);
}

function setup(ctx) {
  return el('section',{class:'cc-panel'},el('h2',{},ctx.brand?'Add an account to start planning':'Add your first brand'),
    ctx.owner ? el('div',{class:'actions'},link('#settings/brands','Workspace and brands'),ctx.brand && link('#settings/profiles','Add account →'))
      : el('p',{},'Ask the owner to set up this platform in Settings.'));
}

export function reload() { return document.querySelector('.screen.content')?.refresh?.(); }
export async function contentScreen(box,me,view) {
  const [path,search] = view.split('?');
  const personKey = crypto.subtle && await crypto.subtle.digest('SHA-256',new TextEncoder().encode(me.email));
  const [platform,tab='',id,edit] = path.split('/');
  let generation=0, ctx, timer;
  box.dispose=()=>{clearTimeout(timer);ctx?.dispose?.();generation++;};
  function refreshTime(now) {
    clearTimeout(timer);
    timer=setTimeout(()=>draw().catch(error=>toast(error.message,true)),61000-now%60000);
  }
  async function draw(force=false) {
    if (!box.isConnected || (!force && ctx?.editing)) return;
    if (!force && (ctx?.dragging || document.querySelector('dialog[open]') || [...box.querySelectorAll('video')].some(v=>!v.paused))) return refreshTime(Date.now());
    const request=++generation;
    const query=new URLSearchParams(location.hash.split('?')[1] || search);
    const [data,all]=await getFresh('/content/setup','/content/posts?platform='+platform);
    await handsOff();
    if (!box.isConnected || request!==generation) return;
    if (!force && (ctx?.dragging || document.querySelector('dialog[open]'))) return refreshTime(Date.now());
    const {now,files,storage}=data;
    const post=id && all.find(p=>p.id===id);
    const revision = id && JSON.stringify([post,post?.slot_at<=now,data.profiles,data.brands,data.automation]);
    if (id && !force && revision===ctx?.revision) return refreshTime(Date.parse(now));
    const target=post && data.profiles.find(p=>p.id===post.profile_id);
    if(target && query.get('profile') && target.id!==query.get('profile')) query.set('profile',target.id);
    const brands=data.brands.filter(b=>!b.archived || b.id===target?.brand_id);
    const brand=brands.find(b=>b.id===(target?.brand_id || query.get('brand'))) || brands[0];
    const allProfiles=data.profiles.filter(p=>p.brand_id===brand?.id && p.platform===platform && (!p.archived || p.id===target?.id));
    const profile=allProfiles.find(p=>p.id===query.get('profile'));
    if ((query.has('brand') && query.get('brand')!==brand?.id) || (query.has('profile') && !profile)) {
      query.delete('profile');query.delete('brand');
      toast('That filter is unavailable. Showing this brand instead.');
    }
    const profiles=profile && query.has('profile')?[profile]:allProfiles;
    const posts=all.filter(p=>profiles.some(s=>s.id===p.profile_id));
    const href=(page='',params={})=>{
      const q=new URLSearchParams({brand:brand?.id || '',profile:query.get('profile') || '',...params});
      for(const key of [...q.keys()]) if(!q.get(key)) q.delete(key);
      return '#content/'+platform+(page?'/'+page:'')+(q.size?'?'+q:'');
    };
    function matches(p,filter) {
      if (p.restored || p.delivery==='checking') return filter==='attention';
      if(filter==='scheduled') return p.state==='scheduled' && p.slot_at>now;
      if(filter==='posted') return p.state==='posted' && Date.parse(p.posted_at)>Date.parse(now)-7*86400000;
      if(filter==='attention') return p.state==='rejected' || (p.state==='scheduled' && p.slot_at<=now);
      return p.state===filter;
    }
    ctx?.dispose?.();
    ctx={me,revision,currentPost:post,automation:data.automation,service:data.service,person:personKey && btoa(String.fromCharCode(...new Uint8Array(personKey))),owner:me.role==='owner',brand,brands,platform,tab,query,profiles,allProfiles,now,posts,files,storage,href,matches,
      thumb:p=>thumb(p,files),refresh:()=>draw(true),openMove:p=>moveForm(ctx,p),move:(p,when,undo)=>movePost(ctx,p,when,undo)};
    ctx.editing=Boolean((tab==='new' || (edit && post && !post.restored && ['draft','review','rejected'].includes(post.state))) && brand && allProfiles.length && !brand.archived && !target?.archived);
    ctx.allPosts=all.filter(p=>allProfiles.some(s=>s.id===p.profile_id));
    const content = id && !post ? el('p',{class:'empty'},'Post unavailable') :
      !brand || !allProfiles.length ? setup(ctx) :
      ctx.editing ? editor(ctx,post || null) :
      tab==='post' ? detail(ctx,post,all.filter(p=>p.batch===post.batch)) :
      tab==='calendar' ? calendar(ctx) :
      tab==='review' ? review(ctx) : overview(ctx);
    if(ctx.editing) ctx.dispose=()=>content.dispose();
    keepFocus(box,()=>box.replaceChildren(...(content.matches('.editor-page')?[]:[header(ctx)]),content));
    if (brand && (query.get('brand')!==brand.id || search!==query.toString())) {
      query.set('brand',brand.id);
      history.replaceState({...history.state},'', '#content/'+path+'?'+query);
      markPlace('content',path);
    }
    box.dataset.here=location.hash;
    clearTimeout(timer);
    if(!ctx.editing) refreshTime(Date.parse(now));
  }
  box.refresh=()=>draw();
  await draw();
}
