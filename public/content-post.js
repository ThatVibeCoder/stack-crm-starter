import { deliveryLabel } from './content-service.js';
import { preview } from './content-preview.js';
import { button, el, toast } from './ui.js';
import { post } from './server.js';
import { OPTION_NAMES, dateLabel, zoneLabel, local, instants, isOpening, openings, PLATFORMS } from './content-rules.js';
import { contentForm } from './content-settings.js';
import { historyList } from './history.js';

const account = (ctx,p) => ctx.allProfiles.find(s=>s.id===p.profile_id);
const identity = (ctx,p) => ctx.brand.name+' · '+PLATFORMS[ctx.platform].name+' · @'+account(ctx,p).handle;
const action = (p,key,body={}) => post('/content/posts/'+p.id+'/'+key,{version:p.version,...body});
const saved = ctx => async()=>{toast('Saved.');await ctx.refresh();};
const timing = (ctx,p,when) => ({when,brandVersion:ctx.brand.version,profileVersion:account(ctx,p).version});
export async function movePost(ctx,p,when,undo=false) {
  const updated = await action(p,'move',{...timing(ctx,p,when),undo});
  if (!undo) ctx.rememberMove?.(p,updated);
  return updated;
}

export function moveForm(ctx,p,approve=false,automatic=false) {
  const {brand:{zone},now}=ctx;
  const profile=account(ctx,p);
  const busy=ctx.posts.filter(r=>r.profile_id===profile.id && r.slot_at).map(r=>r.slot_at);
  const free=openings(profile.weekly,zone,now,busy);
  // Someone else's post may have taken the time this one asked for.
  const initial=p.slot_at || (p.proposed_at>now && !busy.includes(p.proposed_at)?p.proposed_at:free[0]);
  const first=local(initial || now,zone);
  const day=el('input',{type:'date',required:true,value:first.day,min:local(now,zone).day});
  const time=el('input',{type:'time',required:true,value:initial?first.time:''});
  const offset=el('select',{'aria-label':'UTC offset'});
  const note=el('div',{class:'cc-error',role:'status'});
  function check() {
    const complete=day.value && time.value;
    const times=complete ? instants(day.value,time.value,zone) : [];
    offset.hidden=times.length<2;
    offset.required=!offset.hidden;
    const skipped=complete && !times.length?'Choose a time that exists on this day.':'';
    time.setCustomValidity(skipped);
    note.textContent=times.length===2?'This hour repeats. Choose the first or second time.':skipped;
    offset.replaceChildren(...times.map((utc,i)=>el('option',{value:utc},(times.length===2?(i?'Second · ':'First · '):'')+local(utc,zone).offset)));
    if(times.length>1) offset.selectedIndex=-1;
  }
  day.oninput=time.oninput=check;
  check();
  const attested=el('input',{type:'checkbox',required:true});
  const media=approve && p.media.length>0;
  const confirmService=el('input',{type:'checkbox',required:true});
  const submit=automatic?'Approve and book':approve?'Approve':'Move post';
  contentForm(submit,[el('strong',{},identity(ctx,p)),el('span',{},zoneLabel(zone)),
    free[0] && button('Next open time',()=>{const next=local(free[0],zone);day.value=next.day;time.value=next.time;check();}),
    el('label',{},'Date',day),el('label',{},'Time',time),offset,note,
    media && el('label',{class:'cc-attest'},attested,'I checked all the media in this version.'),
    automatic ? el('div',{},el('p',{},ctx.service.label+' will get this post now. Choose at least two minutes ahead. Changes and cancellations happen at the service.'),
      media && el('p',{},ctx.service.mediaNotice),
      el('label',{class:'cc-attest'},confirmService,ctx.me.copy==='real'?'I approve sending this post and its files.':'Simulate this booking. Nothing will be sent.'))
      : el('span',{class:'quiet'},'This only sets a time. You publish it yourself.')],async()=>{
      const utc=offset.value;
      if(!utc) throw Error('Pick a time and UTC offset.');
      if(!approve && utc===p.slot_at) throw Error('Choose a different date or time to move this post.');
      const weekly=isOpening(profile.weekly,zone,now,busy,utc);
      const when={...local(utc,zone),utc,source:weekly?'weekly':'custom',ruleVersion:profile.rule_version};
      if(automatic) {
        try {
          const booked=await action(p,'approve',{...timing(ctx,p,when),revision:ctx.automation.revision,confirmed:confirmService.checked,previewed:attested.checked});
          if(!booked?.delivery) throw Error();
          return booked;
        } catch(error) {
          if(error.status===400 || error.status===403) throw error;
          const detail=[404,409,503].includes(error.status) && !error.message.includes('Check this one') && !error.message.includes('Nothing was saved')?error.message:'';
          throw Object.assign(Error(detail || 'Check this one. Close this window, open the post and check the service. Do not post again.'),{checkOnly:true});
        }
      }
      return approve?action(p,'hand',{...timing(ctx,p,when),previewed:attested.checked}):movePost(ctx,p,when);
    },automatic?async booked=>{
      toast(booked.delivery==='queued'?'Booked.':'Check this one at the service. Do not post again.',booked.delivery!=='queued');
      if(ctx.tab==='post') await ctx.refresh();
      else location.hash=ctx.href('post/'+p.id);
    }:saved(ctx),submit);
}

export function postControls(ctx,p,full=false,canApprove=()=>true) {
  const controls=el('div',{class:'actions cc-controls'});
  if(ctx.brand.archived || account(ctx,p).archived) return el('p',{},'Archived. Restore in Settings to make changes.');
  const add=(title,run,cls)=>controls.append(button(title,run,cls));
  if(!full && !(ctx.owner && p.state==='review' && p.media.length)) controls.append(el('a',{href:ctx.href('post/'+p.id)},'Open'));
  if(p.restored || p.delivery) {
    if(full && ctx.owner && p.restored && !p.delivery) add('Reopen for hand posting',async()=>{
      if (!confirm('Have you checked the social account and all service bookings? Only reopen if this post was never sent or booked. It will stay manual.')) return;
      await action(p,'recover',{checked:true});
      await saved(ctx)();
    });
    if(full && ctx.owner && !p.restored && p.state==='scheduled') add('Check status',async()=>{
      const result=await post('/content/posts/'+p.id+'/check');
      toast(result.delivery==='checking'?'Check this one at the service. Do not post again.':'Status checked.');
      await ctx.refresh();
    });
    return controls;
  }
  if(['draft','review','rejected'].includes(p.state)) controls.append(el('a',{class:'cc-button',href:ctx.href('post/'+p.id+'/edit')},'Edit'));
  if(!ctx.owner) return controls;
  if(p.state==='review') {
    add('Reject',()=>{
      const reason=el('input',{required:true,maxLength:500});
      contentForm('Reject post',[identity(ctx,p),el('label',{},'Reason',reason)],()=>action(p,'reject',{reason:reason.value}),saved(ctx),'Reject');
    });
    const automatic=!p.hand_only && ctx.automation.enabled && ctx.automation.linked.includes(p.profile_id);
    if(automatic && full) add('Post by hand',()=>{
      if(!canApprove()) throw Error('Check all photos and play the video first.');
      moveForm(ctx,p,true);
    });
    add((p.media.length || automatic) && !full?'Review post':automatic?'Approve automatic post':'Approve',()=>{
      if((p.media.length || automatic) && !full) { location.hash=ctx.href('post/'+p.id);return; }
      if(!canApprove()) throw Error('Check all photos and play the video first.');
      moveForm(ctx,p,true,automatic);
    },'main');
  }
  if(p.state==='scheduled') {
    add('Move',()=>moveForm(ctx,p));
    if(full) {
      add('Return to Review',async()=>{
        if(confirm('Release this time and remove approval?')) {await action(p,'release');await saved(ctx)();}
      });
      add('Mark posted',()=>{
        const url=el('input',{type:'url',placeholder:'https://'});
        contentForm('Mark posted',[el('strong',{},identity(ctx,p)),'Check the account first. Only mark a post you already published.',
          el('label',{},'Post link (optional)',url)],()=>action(p,'posted',{live_url:url.value.trim()}),saved(ctx),'Posted');
      },'main');
    }
  }
  return controls;
}

export function detail(ctx,p,siblings) {
  const {brand:{zone},files}=ctx;
  const at=p.slot_at || p.proposed_at;
  const when=at && local(at,zone);
  const screen=el('div',{class:'cc-detail'});
  let checked = !p.media.length;
  const media = preview(ctx.platform,account(ctx,p),p,files,ready=>{checked=ready;});
  ctx.dispose=()=>media.dispose();
  const ids=[...p.media,...(p.options.coverId?[p.options.coverId]:[])];
  const missed=p.state==='scheduled' && at<=ctx.now;
  const ready=()=>checked;
  const info=el('div',{class:'cc-side'},el('section',{class:'cc-panel'},
    el('div',{class:'cc-between'},el('h2',{},identity(ctx,p)),el('span',{class:'state'+(missed?' late':'')},deliveryLabel(p,ctx.now) || (missed?'Missed':p.state==='review'?'Needs review':p.state))),
    el('p',{},when?[dateLabel(at,zone,true),zoneLabel(zone),when.offset].join(' · '):'No time yet'),
    p.caption && el('p',{class:'cc-caption'},p.caption),
    Object.keys(p.options).length>0 && el('div',{class:'cc-options'},Object.entries(p.options).map(([key,value])=>{
      const name=OPTION_NAMES[key]??key;
      const shown=key==='coverId'?'Separate JPEG':key==='coverIndex'?'Photo '+(value+1):key==='frameMs'?'The video at '+value/1000+' seconds':typeof value==='boolean'?(value?'Yes':'No'):value;
      return el('span',{class:'cc-tag'},name+' · '+shown);
    })),
    p.reason && el('p',{class:'cc-error'},p.reason),
    p.agent && el('p',{},'Filed by '+p.agent),
    p.posted_at && el('p',{},(p.delivery?'Verified posted ':'Marked posted ')+dateLabel(p.posted_at,zone,true)),
    p.live_url && el('a',{href:p.live_url,rel:'noopener noreferrer',target:'_blank'},'Open published post'),
    p.restored && el('p',{class:'cc-error'},p.delivery?
      'Restored with a send attempt. Check the service. Do not post again.':
      'Restored from a backup. Check the account and service for later activity before reopening.'),
    !p.restored && p.hand_only && el('p',{},'Restored post. You can only publish it by hand.'),
    p.delivery && !p.restored && p.state==='scheduled' && el('p',{},deliveryLabel(p,ctx.now)==='Booked'?
      'Booked with the service. Turning posting off will not cancel it. Make changes there.':
      'Check this one. The service may already have it. Check status or open the service. Do not post again.'),
    !p.delivery && !p.restored && p.state==='scheduled' && el('p',{},'Check this account first. Copy the caption, save the files in order and post once. Then mark it posted.'),
    !p.delivery && !p.restored && el('div',{class:'actions'},button('Copy caption',async()=>{await navigator.clipboard.writeText(p.caption);toast('Caption copied.');}),
      ids.map((id,i)=>el('a',{href:'/api/content/files/'+id+'?download=1',download:''},i===p.media.length?'Save cover':'Save file '+(i+1)))),
    postControls(ctx,p,true,ready)),
    siblings.length>1 && el('div',{class:'cc-panel'},el('h2',{},'Other accounts'),siblings.filter(r=>r.id!==p.id).map(r=>
      el('a',{href:ctx.href('post/'+r.id,{profile:''})},'@'+(account(ctx,r)?.handle || 'Archived')+' · '+r.state))),
    el('section',{class:'cc-panel'},el('h2',{},'History'),historyList([{type:'content-post',id:p.id}])));
  screen.append(media,info);
  return screen;
}
