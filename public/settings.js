// Settings: who you are, and for the owner, the lead stages and what this copy is connected to.
// Staff don't get the owner's part from the server either: see lastFullCopy() in src/data.js.
import { button, el, moment, toast } from './ui.js';
import { get, patch } from './server.js';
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
    row('Make a full copy', 'Choose Export, then Full copy. Save the file somewhere private.'),
    el('div', { class: 'row still' }, el('a', { href: '#clients' }, 'Open Clients')),
  ];
  if (view === 'developer') return [
    row('App version', found.version),
    row('This copy', COPIES[found.copy]),
    row('App API', 'The screens use your signed-in session. There is no separate API key to copy.'),
    row('npm start', 'Run the app on this computer with made-up people.'),
    row('npm test', 'Check the app before sharing a change.'),
    row('npm run crm', 'List the local task commands while the app is running.'),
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
  stages: ['Lead stages', 'leads'],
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
  return el('div', { class: 'business-editor' }, form,
    el('div', { class: 'panel' }, el('h3', {}, 'Menu preview'),
      el('div', { class: me.copy === 'real' ? 'preview-name' : 'preview-name not-real' }, badge, label),
      el('p', { class: 'quiet' }, 'Your team will see the new name and color after you save.')));
}

export const reload = drawStages;

export async function settingsScreen(main, me, view, back) {
  const owner = me.role === 'owner';
  const key = owner ? view || 'connections' : 'you';
  const [title, , description] = sections[key];
  const menu = el('aside', { class: 'settings-menu' },
    el('a', { class: 'back-link', href: back }, '← Back to CRM'),
    el('h1', {}, 'Settings'),
    el('strong', { class: 'settings-name' }, me.account.name),
    owner && el('nav', { 'aria-label': 'Settings sections' }, Object.entries(sections).map(([id, [label, symbol]]) =>
      el('a', { href: '#settings/' + id, 'aria-current': key === id ? 'page' : null }, icon(symbol), label))));
  const panel = el('section', { class: 'settings-panel' });
  main.replaceChildren(menu, panel);
  const active = menu.querySelector('[aria-current]');
  active?.scrollIntoView({ block: 'nearest', inline: 'center' });
  if (view && active) active.focus({ preventScroll: true });
  if (key === 'stages') { panel.append(...stagesPart(me)); return; }
  const header = el('div', { class: 'part' }, el('h2', {}, title));
  panel.append(header, el('p', { class: 'quiet' }, description));
  if (key === 'you') {
    panel.append(el('div', { class: 'list' }, row('Name', me.name), row('Email', me.email),
      row('Role', owner ? 'Owner' : 'Staff'), el('div', { class: 'row still' }, el('a', { href: me.sign_out }, signOutLabel(me)))));
    return;
  }
  if (key === 'business') {
    const fresh = await get('/me');
    if (!panel.isConnected) return;
    if (fresh.role !== 'owner') { location.reload(); return; }
    me.account = fresh.account;
    showBusiness(me);
    panel.append(business(me));
    return;
  }
  const list = el('div', { class: 'list', 'aria-live': 'polite' });
  const check = async () => {
    list.replaceChildren(el('p', { class: 'empty' }, 'Checking...'));
    try { list.replaceChildren(...rows(await get('/connections'), key)); }
    catch (error) { list.replaceChildren(el('p', { class: 'empty' }, error.message)); }
  };
  const retry = button('Check again', check);
  header.append(retry);
  panel.append(list);
  retry.disabled = true;
  await check();
  retry.disabled = false;
}
