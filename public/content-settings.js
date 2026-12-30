import { servicePanel } from './content-service.js';
import { button, closeDialog, el, handsOff, keepFocus, openDialog, toast } from './ui.js';
import { getFresh, patch, post } from './server.js';
import { PLATFORMS, dateLabel, zoneLabel, clockLabel, local, openings, validateZone } from './content-rules.js';
import { pageOn } from './views.js';
import { icon } from './icons.js';

const weekdays = ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
const label = (title, field) => el('label', {}, title, field);
const option = (value, title, selected) => el('option', { value, selected }, title);
const hint = text => el('span', { class:'quiet' }, text);
const next = (key, text) => el('a', { href:'#settings/' + key }, text);
const timeAt = (iso, zone) => dateLabel(iso,zone,true) + ' (' + local(iso,zone).offset + ')';
const remember = values => history.replaceState({ ...history.state, ...values }, '');

export function contentForm(title, fields, save, done, submit = 'Save') {
  const error = el('div', { class:'cc-error', role:'alert' });
  const action = el('button', { class:'main', type:'submit' }, submit);
  let dirty = false;
  const form = el('form', { class:'cc-form', oninput:()=>{ dirty = true; }, onsubmit:async e=>{
    e.preventDefault();
    if (action.disabled) return;
    action.disabled = true;
    try {
      const result = await save();
      if (!form.isConnected || !form.closest('dialog[open]')) return;
      dirty = false;
      closeDialog();
      await done(result);
    } catch (err) {
      error.textContent = err.message;
      if (err.checkOnly) { action.dataset.locked='yes'; dirty=false; }
    }
    finally { if (!action.dataset.locked) action.disabled = false; }
  } }, fields, error, action);
  form.dataset.here = location.hash;
  // An unclear answer may still have saved something, so show the card as it is now.
  openDialog(title, form, () => dirty, () => {
    if (action.dataset.locked) document.querySelector('.screen.content')?.refresh?.()?.catch(err => toast(err.message, true));
  });
}

export async function contentSettings(panel, key, back) {
  if (key === 'automations') {
    const service=el('div',{class:'cc-settings'});
    panel.append(service);
    if (pageOn('agents')) panel.append(el('a',{href:'#agents/_automations'},'View team automations'));
    return servicePanel(service,true);
  }
  const box = el('div',{class:'cc-settings'});
  panel.append(box);
  const platform = back.split(/[/?]/)[1];
  const from = new URLSearchParams(back.split('?')[1]);
  let mine = 0;
  async function refresh() {
    const request = ++mine;
    const [{ brands, profiles, now, automation }, busy] = await getFresh('/content/setup','/content/busy');
    await handsOff();
    if (request !== mine || !panel.isConnected || document.querySelector('dialog[open] .cc-form')) return;
    const active = brands.filter(b => !b.archived);
    const brand = active.find(b=>b.id===(history.state?.brand || from.get('brand'))) ?? active[0];
    const accounts = profiles.filter(p=>p.brand_id===brand?.id);
    const live = accounts.filter(p=>!p.archived);
    const selected = live.find(p=>p.id===(history.state?.profile || from.get('profile'))) ?? live.find(p=>p.platform===platform) ?? live[0];
    const done = async row => {
      if (row?.brand_id) remember({brand:row.brand_id,profile:row.id});
      else if (row?.id) remember({brand:row.id,profile:null});
      toast('Saved.');
      await refresh();
    };
    function editBrand(b) {
      const name = el('input',{required:true,maxLength:80,value:b?.name || ''});
      const zone = el('input',{required:true,list:'cc-zones',value:b?.zone || Intl.DateTimeFormat().resolvedOptions().timeZone});
      const zones = el('datalist',{id:'cc-zones'},['UTC',...Intl.supportedValuesOf('timeZone')].map(z=>option(z,z)));
      contentForm(b?'Edit brand':'Add brand',[label('Brand name',name),label('Time zone',zone),zones,
        hint('Check this time zone. Everyone plans posts here in the same local time.')],async()=>{
        const body = { name:name.value, zone:validateZone(zone.value) };
        if (!b) return post('/content/brands',body);
        if (b.zone!==body.zone) {
          const times = busy.filter(t=>profiles.some(p=>p.brand_id===b.id && p.id===t.profile_id)).map(t=>t.slot_at).sort();
          const examples = times.filter(t=>t>now).slice(0,3);
          if (!examples.length) examples.push(now);
          const changes = examples.map(t=>timeAt(t,b.zone)+' → '+timeAt(t,body.zone));
          if (!confirm('Saved dates keep the same instant. Weekly openings follow the new zone.\n'+changes.join('\n')+'\nChange time zone?')) throw Error('Time zone unchanged.');
          body.confirmZone = true;
        }
        return patch('/content/brands/'+b.id,{...body,version:b.version});
      },done,b?'Save changes':'Add brand');
    }
    function editProfile(p) {
      const network = el('select',{},Object.entries(PLATFORMS).map(([k,v])=>option(k,v.name,k===(Object.hasOwn(PLATFORMS,platform) ? platform : 'instagram'))));
      const handle = el('input',{required:true,placeholder:'@handle',maxLength:101});
      const display = el('input',{maxLength:80,value:p?.display_name || '',placeholder:'Use the handle'});
      contentForm(p?'Edit @'+p.handle:'Add account',[el('strong',{},brand.name),!p && label('Platform',network),
        !p && label('Handle',handle),label('Display name',display),hint('Post by hand. This saves the account name without signing in.')],()=>{
        const display_name = display.value.trim();
        return p ? patch('/content/profiles/'+p.id,{version:p.version,display_name})
          : post('/content/profiles',{brand_id:brand.id,platform:network.value,handle:handle.value,display_name});
      },done,p?'Save changes':'Add account');
    }
    const archive = (kind,item) => button(item.archived?'Restore':'Archive',async()=>{
      if (!item.archived && !confirm('Archive this '+(kind==='brands'?'brand and its accounts':'account')+'? Saved posts stay here.')) return;
      await done(await patch('/content/'+kind+'/'+item.id,{version:item.version,archived:!item.archived}));
    });
    const row = (title,subtitle,...actions)=>el('article',{class:'cc-setting'},el('div',{},el('strong',{},title),hint(subtitle)),el('div',{class:'actions'},actions));
    const nodes=[];
    if (key==='brands') {
      nodes.push(el('div',{class:'actions'},button('Add brand',()=>editBrand(),'main'),brand && next('profiles','Next, add an account →')));
      for(const b of brands) nodes.push(row(b.name,zoneLabel(b.zone)+(b.archived?' · Archived':''),
        !b.archived && el('a',{href:'#settings/profiles',onclick:()=>remember({brand:b.id,profile:null})},'Accounts'),
        button('Edit',()=>editBrand(b)),archive('brands',b)));
    } else if (!brand) nodes.push(next('brands','Add your first brand →'));
    else {
      const pick = el('select',{onchange:()=>{remember({brand:pick.value,profile:null});refresh();}},active.map(b=>option(b.id,b.name,b.id===brand.id)));
      nodes.push(label('Brand',pick));
      if (key==='profiles') {
        nodes.push(el('div',{class:'actions'},button('Add account',()=>editProfile(),'main'),live.length>0 && next('times','Next, set posting times →'),next('connections','Posting service')));
        for(const p of accounts) nodes.push(row(el('span',{class:'actions'},icon(p.platform),PLATFORMS[p.platform].name+' · @'+p.handle),
          p.display_name+(p.archived?' · Archived':automation.enabled && automation.linked.includes(p.id)?' · Automatic available':' · By hand'),!p.archived && el('a',{href:'#settings/times',onclick:()=>remember({profile:p.id})},'Set times'),
          button('Edit',()=>editProfile(p)),archive('profiles',p)));
      } else if (!selected) nodes.push(next('profiles','Add an account →'));
      else {
        const choose = el('select',{onchange:()=>{remember({profile:choose.value});refresh();}},live.map(p=>option(p.id,PLATFORMS[p.platform].name+' · @'+p.handle,p.id===selected.id)));
        nodes.push(el('div',{class:'cc-time-select'},nodes.pop(),label('Account',choose)));
        const p = selected;
        const save = weekly => patch('/content/profiles/'+p.id+'/times',{version:p.version,weekly});
        const add = ()=>{
          const checks = weekdays.map(()=>el('input',{type:'checkbox'}));
          const time = el('input',{type:'time',required:true,value:'09:00'});
          contentForm('Add posting time',[el('strong',{},zoneLabel(brand.zone)),el('div',{class:'cc-days'},checks.map((c,i)=>label(weekdays[i],c))),label('Time',time)],()=>{
            const more = checks.flatMap((c,i)=>c.checked?[[i+1,time.value]]:[]);
            if (!more.length) throw Error('Pick at least one day.');
            return save([...p.weekly,...more]);
          },done,'Add time');
        };
        const upcoming = openings(p.weekly,brand.zone,now,busy.filter(t=>t.profile_id===p.id).map(t=>t.slot_at)).slice(0,3);
        const weekly = el('section',{class:'cc-opening'},el('div',{class:'cc-setting'},
          el('h3',{},'Every week'),button('Add time',add,'main')));
        if(!p.weekly.length) weekly.append(hint('Choose the days and times you usually post.'));
        for(const [d,time] of p.weekly) weekly.append(el('div',{class:'cc-setting'},
          el('strong',{},weekdays[d-1]+' at '+clockLabel(time)),
          button('Remove',async()=>done(await save(p.weekly.filter(([a,b])=>a!==d||b!==time))))));
        const future = el('section',{class:'cc-opening'},el('h3',{},'Next openings'),
          upcoming.length ? upcoming.map(t=>el('div',{class:'cc-setting'},
            el('time',{dateTime:t},dateLabel(t,brand.zone)),
            pageOn('content') && el('a',{href:'#content/'+p.platform+'/new?'+new URLSearchParams({brand:brand.id,profile:p.id,at:t})},'Create post')))
          : hint('No openings yet. You can still pick a date when you write a post.'));
        nodes.push(hint(zoneLabel(brand.zone)+' · '+local(now,brand.zone).offset+' now'),
          el('div',{class:'cc-time-panels'},weekly,future));
      }
    }
    if(back.startsWith('#content/') && PLATFORMS[platform] && brand) {
      const hash = '#content/'+platform+'?brand='+brand.id;
      nodes.push(el('a',{href:hash},'Back to '+PLATFORMS[platform].name));
    }
    keepFocus(box,()=>box.replaceChildren(...nodes));
  }
  panel.refresh = refresh;
  await refresh();
}

export function backups(setup) {
  const box = el('details',{class:'cc-opening'},el('summary',{},'Save media separately ('+setup.files.length+' files)'));
  box.append(el('p',{},'A full copy lists the files. Keep these originals with it. Restore only missing files with the same name and contents.'));
  for (const file of setup.files) {
    const url = '/api/content/files/'+file.id;
    const pick = el('input',{type:'file',accept:file.mime,hidden:true,onchange:async()=>{
      if(!pick.files.length) return;
      try {
        const r = await fetch(url+'/restore',{method:'POST',headers:{'x-client-board':'1'},body:pick.files[0],redirect:'error'});
        if(!r.ok) throw Error((await r.json()).error);
        toast('Original restored.');
      } catch(e){toast(e.message,true);}
      pick.value='';
    }});
    box.append(el('div',{class:'cc-setting'},el('a',{href:url+'?download=1',download:''},file.id+' · '+file.mime),pick,button('Restore file',()=>pick.click())));
  }
  return box;
}
