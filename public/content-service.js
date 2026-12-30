import { el, button, toast } from './ui.js';
import { get, post } from './server.js';
import { PLATFORMS } from './content-rules.js';

const path='/content/service';
const link=(href,label)=>el('a',{href},label);
const name=p=>PLATFORMS[p.platform].name+' · @'+p.handle.replace(/^@/,'');
const earlier='Turning off or disconnecting stops new bookings. Earlier posts can still go out. Check the service to change or cancel them.';

export function deliveryLabel(p,now) {
  if (p.restored) return 'Restored · locked';
  if (!p.delivery) return '';
  if (p.state==='posted') return 'Posted';
  return p.delivery==='queued' && p.slot_at>now ? 'Booked' : 'Check this one';
}

export async function servicePanel(box,automations=false,guideLink) {
  let request=0;
  async function draw() {
    const mine=++request;
    const s=await get(path);
    if (mine!==request) return;
    const {guide,demo,connected,enabled,revision,linked,profiles}=s;
    const message=el('div',{role:'status'});
    const controls=el('div',{class:'actions'});
    const panel=el('section',{class:'cc-opening cc-service'},
      el('div',{class:'cc-between'},el('h3',{},automations?'Automatic posting':'Posting service'),
        el('span',{class:'state'+(enabled?' good':'')},enabled?'On':'Off')),
      el('p',{},connected?guide.label+' · '+linked.length+' linked':s.configured?'Disconnected. Check setup before linking accounts.':'Not connected. You post by hand.'),
      demo && el('p',{class:'quiet'},'Pretend only. Nothing will be sent.'),
      !automations && s.count>0 && el('p',{},s.count+' still to check. '+earlier));
    const action=(text,key,extra={},cls='')=>button(text,async()=>{
      message.textContent='';
      message.className='';
      try {
        const result=await post(path,{action:key,revision,...extra});
        if (result.challenge) {
          message.replaceChildren(el('strong',{},'Setup code · 10 minutes'),el('p',{},result.challenge),
            'Use it only at the Terminal prompt. Refresh here when you finish.');
          return;
        }
        if (result.accounts) {
          message.replaceChildren(el('p',{},result.accounts.length?'Accounts found':'No accounts yet. Connect one at the service first.'),
            ...result.accounts.map(p=>el('div',{},name(p))));
          return;
        }
        await draw();
        toast(key==='on'?'Automatic posting is on for new approvals.':'Saved. Automatic posting is off.');
      } catch(error) { message.className='cc-error'; message.textContent=error.message; }
    },cls);
    if (automations) {
      panel.append(el('p',{},enabled?'Choose automatic posting when you approve a post. Existing posts keep their original plan.':
        'Approval adds a post to the calendar. You publish it yourself.'),
        el('p',{},(s.count?s.count+' still to check. ':'')+earlier));
      if (enabled) controls.append(action('Turn off','off'));
      else if (connected && linked.length) controls.append(action('Turn on automatic posting','on',{},'main'));
      controls.append(link('#settings/connections',connected?'Manage connection':'Check connections'));
    } else {
      if (!demo) panel.append(el('strong',{},guide.label),el('p',{},guide.cost),el('p',{},guide.steps),
        el('div',{class:'actions'},guide.links.map(l=>el('a',{href:l.url,target:'_blank',rel:'noopener noreferrer'},l.label))),
        el('p',{},'In your own Terminal, run ',el('code',{},'npm run real:posting-key'),'. Only enter the key there. To remove it, use ',el('code',{},'npm run real:posting-off'),'.'),
        action('Get setup code','challenge'));
      if (!connected && demo) controls.append(action('Connect pretend service','connect',{},'main'));
      if (connected) {
        panel.append(el('p',{},'Link matching handles one at a time. Changing a link turns posting off.'),
          action('Check accounts','discover'),
          ...profiles.map(p=>el('div',{class:'cc-service-link'},el('strong',{},name(p)),
            action(linked.includes(p.id)?'Unlink':'Link account',linked.includes(p.id)?'unlink':'link',{profile:p.id}))));
        if (linked.length) controls.append(link('#settings/automations','Manage automatic posting →'));
        if (enabled) controls.append(action('Turn off','off'));
        controls.append(action('Disconnect','disconnect'));
        if (!demo) panel.append(el('p',{class:'quiet'},'Disconnect blocks new bookings here. Remove the key separately in Terminal.'));
      }
      controls.append(link('#settings/profiles','Add an account'),guideLink);
    }
    panel.append(controls,message);
    box.replaceChildren(panel);
  }
  await draw();
}
