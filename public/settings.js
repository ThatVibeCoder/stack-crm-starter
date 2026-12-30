// Settings: who you are, and for the owner, business details, lead stages, setup steps and connections.
// Staff don't get the owner's part from the server either: see lastFullCopy() in src/data.js.
import { servicePanel } from './content-service.js';
import { backups, contentSettings } from './content-settings.js';
import { button, el, moment, toast } from './ui.js';
import { get, patch } from './server.js';
import { exportDialog } from './clients.js';
import { pageOn } from './views.js';
import { icon } from './icons.js';
import { showBadge, showBusiness, signOutLabel } from './sidebar.js';
import { drawStages, stagesPart } from './stage-list.js';

const GUIDE = 'https://github.com/ThatVibeCoder/stack-crm-starter/blob/main/';
const guide = (page, label) => el('a', { href: GUIDE + page, target: '_blank', rel: 'noopener' }, label);
const COPIES = { local: 'On this computer, for made-up people', practice: 'Practice copy, online, for made-up people', real: 'Real copy, online, for real clients' };

// `on` is the word in the green label. `missing` is the link that sets it up, with `off` in the label. With neither there is no label.
const row = (name, value, { note, on, missing, off = 'Not connected' } = {}) => el('div', { class: 'row still' },
  el('div', { class: 'who' }, el('strong', {}, name), value && el('span', {}, value), note && el('span', { class: 'quiet' }, note), missing),
  (on || missing) && el('span', { class: on ? 'state good' : 'state' }, on ?? off));

function rows(found, view) {
  const online = found.copy !== 'local';
  const last = found.last_full_copy;
  if (view === 'agents') return [
    found.teams === null ? row('Agent teams folder', null, { note: 'The Agent teams page shows the examples.', missing: guide('docs/your-company-folder.md', 'Show your own teams: docs/your-company-folder.md') })
      : row('Agent teams folder', `${found.teams} team${found.teams === 1 ? '' : 's'} on the list`, { on: 'Connected', note: online ? "The list from the last publish. The app can't see the folder from here." : 'The list from the last npm start or npm run teams.' }),
    el('div', { class: 'row still' }, el('a', { href: '#agents' }, 'Open Agent teams')),
  ];
  if (view === 'backups') return [
    last ? row('Last full copy', `${moment(last.at)}, by ${last.by}`, { note: "The app can't tell where that file is now, or see backups made in the Terminal." })
      : row('Last full copy', null, { note: "The app can't see backups made in the Terminal.", off: 'None yet', missing: guide('SETUP.md#looking-after-it', 'How and when to make one: SETUP.md, Looking after it') }),
    row('Make a full copy', 'Choose Export, then Full copy. Database only. Save media separately.'),
    el('div', { class: 'row still' }, pageOn('clients') ? el('a', { href: '#clients' }, 'Open Clients') : button('Export', exportDialog)),
  ];
  if (view === 'developer') return [
    row('App version', found.version),
    row('This copy', COPIES[found.copy]),
    row('App API', 'The screens use your signed-in session. There is no separate API key to copy.'),
    row('npm start', 'Run the app on this computer with made-up people.'),
    row('npm test', 'Check the app before sharing a change.'),
    row('npm run crm', 'List the local task commands while the app is running.'),
    row('npm run crm -- drafts', 'See local social accounts and a sample draft. Pipe the JSON into npm run crm -- drafts --agent Helper to send it to Review.'),
    row('npm run teams', 'Refresh the list from your departments folder.'),
    el('div', { class: 'row still' }, guide('docs/how-its-built.md', 'How the app works'), guide('docs/changing-the-app.md', 'How to change it')),
  ];
  return [
    row('Database', found.database ?? 'A Postgres database', { on: 'Connected', note: found.database ? 'It answered just now.' : "It answered just now. The app doesn't know this company's name." }),
    found.login ? row('Login', found.login, { on: 'On' })
      : row('Login', null, { note: 'This copy has a made-up sign-in, and only opens on this computer.', missing: guide('SETUP.md#5-turn-on-cloudflares-login', 'Turn on the login: SETUP.md, step 5') }),
    online ? row('Web address', found.web_address, { on: 'Online' })
      : row('Web address', null, { note: `${found.web_address} only opens on this computer.`, missing: guide('SETUP.md#4-fill-the-practice-database-and-publish-it-closed', 'Put a practice copy online: SETUP.md, step 4') }),
  ];
}

const sections = {
  you: ['You', 'user', 'Your sign-in and access to this business.'],
  business: ['Business', 'team', 'Choose the name and color your team sees on this copy.'],
  brands: ['Workspace and brands', 'team', 'Each brand has its own social accounts and time zone.'],
  profiles: ['Connected accounts', 'user', 'Save a handle, then link it in Connections if you want automatic posting.'],
  times: ['Posting times', 'clock', 'Pick weekly openings. Changing these leaves scheduled posts in place.'],
  automations: ['Automations', 'agents', 'What happens after approval.'],
  stages: ['Lead stages', 'leads'],
  setup: ['New client setup', 'todo', 'When a win creates a new client, these steps go on the task list once. Leave this blank to turn them off. Existing tasks stay as they are.'],
  connections: ['Connections', 'route', 'Check how this copy stores data and who can open it.'],
  agents: ['Agent teams', 'agents', 'See where the team list comes from.'],
  backups: ['Backups', 'shield', 'Keep a private copy of your work.'],
  developer: ['Developer', 'terminal', 'Commands for your AI to use in the CRM folder on your computer.'],
};

function business(me) {
  let was = me.account;
  const name = el('input', { required: true, maxLength: 120, value: was.name });
  const colors = ['blue', 'teal', 'green', 'amber', 'red', 'purple', 'pink', 'gray'];
  const color = el('select', {}, colors.map((c) => el('option', { value: c, selected: c === was.color }, c[0].toUpperCase() + c.slice(1))));
  const sample = el('span', { class: 'business-dot', 'aria-hidden': 'true' });
  const badge = el('span', { class: 'letter', 'aria-hidden': 'true' });
  const label = el('strong');
  const preview = () => {
    sample.style.backgroundColor = 'var(--' + color.value + ')';
    label.textContent = name.value.trim();
    showBadge(badge, { name: name.value, color: color.value });
  };
  name.addEventListener('input', preview);
  color.addEventListener('change', preview);
  preview();
  const save = el('button', { class: 'main', type: 'submit' }, 'Save changes');
  const form = el('form', { class: 'list business-form', onsubmit: async (event) => {
    event.preventDefault();
    if (save.disabled) return;
    save.disabled = name.disabled = color.disabled = true;
    try {
      was = await patch('/business', { was, name: name.value, color: color.value });
      name.value = was.name;
      preview();
      me.account = was;
      showBusiness(me);
      toast('Business saved.');
    } catch (error) { toast(error.message, true); }
    finally { save.disabled = name.disabled = color.disabled = false; }
  } }, el('label', {}, 'Business name', name),
  el('label', {}, 'Business color', el('span', { class: 'actions' }, sample, color)), save);
  form.dirty = () => name.value !== was.name || color.value !== was.color;
  form.refresh = () => {
    if (save.disabled || form.dirty() || was === me.account) return;
    was = me.account;
    name.value = was.name;
    color.value = was.color;
    preview();
  };
  return el('div', { class: 'business-editor' }, form,
    el('div', { class: 'panel' }, el('h3', {}, 'Menu preview'),
      el('div', { class: me.copy === 'real' ? 'preview-name' : 'preview-name not-real' }, badge, label),
      el('p', { class: 'quiet' }, 'Your team will see the new name and color after you save.')));
}

function setupEditor(saved) {
  const steps = el('textarea', { rows: 8, value: saved.steps });
  const save = el('button', { type: 'submit', class: 'main' }, 'Save');
  const form = el('form', { class: 'list setup-form', onsubmit: async (event) => {
    event.preventDefault();
    if (save.disabled) return;
    steps.disabled = save.disabled = true;
    try {
      saved = await patch('/setup', { version: saved.version, steps: steps.value });
      steps.value = saved.steps;
      toast('Saved for new clients.');
    } catch (error) { toast(error.message, true); }
    finally { steps.disabled = save.disabled = false; }
  } }, el('label', {}, 'Setup steps (one per line)', steps), save);
  form.dirty = () => steps.value !== saved.steps;
  form.refresh = async () => {
    const latest = await get('/setup');
    if (!steps.disabled && !form.dirty() && latest.version > saved.version) {
      saved = latest;
      steps.value = saved.steps;
    }
  };
  return form;
}

export function reload() {
  const panel = document.querySelector('.settings-panel');
  return panel?.refresh ? panel.refresh() : drawStages();
}

export async function settingsScreen(main, me, view, back) {
  const owner = me.role === 'owner';
  const key = owner ? view || 'connections' : 'you';
  const [title, , description] = sections[key];
  const menu = el('aside', { class: 'settings-menu' },
    el('a', { class: 'back-link', href: back }, '← Back to CRM'),
    el('h1', {}, 'Settings'),
    el('strong', { class: 'settings-name' }, me.account.name),
    owner && el('nav', { 'aria-label': 'Settings sections' }, Object.entries({
      Account:['you'], Workspace:['business','brands','stages','setup'], Content:['profiles','times','automations'], App:['connections','agents','backups','developer'],
    }).flatMap(([group,ids]) => [el('span',{class:'cc-group'},group), ...ids.filter(id => id !== 'agents' || pageOn('agents')).map(id=>
      el('a', { href: '#settings/' + id, 'aria-current': key === id ? 'page' : null }, icon(sections[id][1]), sections[id][0]))])));
  const panel = el('section', { class: 'settings-panel' });
  main.replaceChildren(menu, panel);
  const active = menu.querySelector('[aria-current]');
  active?.scrollIntoView({ block: 'nearest', inline: 'center' });
  if (view && active) active.focus({ preventScroll: true });
  if (key === 'stages') { panel.append(...stagesPart(me)); return; }
  const header = el('div', { class: 'part' }, el('h2', {}, title));
  panel.append(header, el('p', { class: 'quiet' }, description));
  if (['brands','profiles','times','automations'].includes(key)) return contentSettings(panel,key,back);
  if (key === 'you') {
    panel.append(el('div', { class: 'list' }, row('Name', me.name), row('Email', me.email),
      row('Role', owner ? 'Owner' : 'Staff'), el('div', { class: 'row still' }, el('a', { href: me.sign_out }, signOutLabel(me)))));
    return;
  }
  if (key === 'setup') {
    const form = setupEditor(await get('/setup'));
    panel.append(form);
    panel.refresh = form.refresh;
    return;
  }
  if (key === 'business') {
    const fresh = await get('/me');
    if (!panel.isConnected) return;
    if (fresh.role !== 'owner') { location.reload(); return; }
    me.account = fresh.account;
    showBusiness(me);
    panel.append(business(me), el('a',{href:'#settings/brands'},'Workspace and brands'));
    panel.refresh = panel.querySelector('.business-form').refresh;
    return;
  }
  const list = el('div', { class: 'list', 'aria-live': 'polite' });
  let checks = 0;
  const refresh = async () => {
    const mine = ++checks;
    const found = await get('/connections');
    const setup = ['connections','backups'].includes(key) && await get('/content/setup');
    if (mine !== checks) return;
    list.replaceChildren(...rows(found, key));
    const service = el('div',{class:'cc-settings'});
    if (key === 'connections') list.append(service,
      row('File storage', setup.storage ? (found.copy === 'local' ? 'On this computer' : 'Private bucket') : 'Choose storage to save media. Text posts still work.',
        {note:(setup.bytes/1000000).toFixed(2)+' MB of 4 GB used on this business.', missing:!setup.storage && guide('docs/content.md#optional-online-storage','Set up private storage')}));
    if (key === 'connections') await servicePanel(service,false,guide('docs/content.md#connect-a-posting-service','Posting guide'));
    if (key === 'backups') list.append(backups(setup));
  };
  if (key === 'backups') panel.refresh = refresh;
  const check = async () => {
    list.replaceChildren(el('p', { class: 'empty' }, 'Checking...'));
    try { await refresh(); }
    catch (error) { list.replaceChildren(el('p', { class: 'empty' }, error.message)); }
  };
  const retry = button('Check again', check);
  header.append(retry);
  panel.append(list);
  retry.disabled = true;
  await check();
  retry.disabled = false;
}
