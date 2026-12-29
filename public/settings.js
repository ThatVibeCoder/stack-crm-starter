// Settings: who you are, and for the owner, the lead stages and what this copy is connected to.
// Staff don't get the owner's part from the server either: see lastFullCopy() in src/data.js.
import { button, el, heading, moment } from './ui.js';
import { get } from './server.js';
import { signOutLabel } from './sidebar.js';
import { drawStages, stagesPart } from './stage-list.js';

const GUIDE = 'https://github.com/ThatVibeCoder/stack-crm-starter/blob/main/';
const guide = (page, label) => el('a', { href: GUIDE + page, target: '_blank', rel: 'noopener' }, label);
const COPIES = { local: 'On this computer, for made-up people', practice: 'Practice copy, online, for made-up people', real: 'Real copy, online, for real clients' };

// `on` is the word in the green label. `missing` is the link that sets it up, with `off` in the label. With neither there is no label.
const row = (name, value, { note, on, missing, off = 'Not connected' } = {}) => el('div', { class: 'row still' },
  el('div', { class: 'who' }, el('strong', {}, name), value && el('span', {}, value), note && el('span', { class: 'quiet' }, note), missing),
  (on || missing) && el('span', { class: on ? 'state good' : 'state' }, on ?? off));

function rows(found) {
  const online = found.copy !== 'local';
  const last = found.last_full_copy;
  return [
    row('This copy', COPIES[found.copy]),
    row('Database', found.database ?? 'A Postgres database', { on: 'Connected', note: found.database ? 'It answered just now.' : "It answered just now. The app doesn't know this company's name." }),
    found.login ? row('Login', found.login, { on: 'On' })
      : row('Login', null, { note: 'This copy has a made-up sign-in, and only opens on this computer.', missing: guide('SETUP.md#5-turn-on-cloudflares-login', 'Turn on the login: SETUP.md, step 5') }),
    online ? row('Web address', found.web_address, { on: 'Online' })
      : row('Web address', null, { note: `${found.web_address} only opens on this computer.`, missing: guide('SETUP.md#4-fill-the-practice-database-and-publish-it-closed', 'Put a practice copy online: SETUP.md, step 4') }),
    found.teams === null ? row('Agent teams folder', null, { note: 'The Agent teams page shows the examples.', missing: guide('docs/your-company-folder.md', 'Show your own teams: docs/your-company-folder.md') })
      : row('Agent teams folder', `${found.teams} team${found.teams === 1 ? '' : 's'} on the list`, { on: 'Connected', note: online ? "The list from the last publish. The app can't see the folder from here." : 'The list from the last npm start or npm run teams.' }),
    last ? row('Last full copy', `${moment(last.at)}, by ${last.by}`, { note: "The app can't tell where that file is now, or see backups made in the Terminal." })
      : row('Last full copy', null, { note: "The app can't see backups made in the Terminal.", off: 'None yet', missing: guide('SETUP.md#looking-after-it', 'How and when to make one: SETUP.md, Looking after it') }),
    row('App version', found.version),
  ];
}

export const reload = drawStages; // the rest of the page stays as it is

export async function settingsScreen(main, me) {
  main.replaceChildren(heading('Settings'), el('h2', { class: 'part' }, 'You'), el('div', { class: 'list' },
    row('Name', me.name), row('Email', me.email), row('Role', me.role === 'owner' ? 'Owner' : 'Staff'),
    el('div', { class: 'row still' }, el('a', { href: me.sign_out }, signOutLabel(me)))));
  if (me.role !== 'owner') return;
  const list = el('div', { class: 'list' });
  // If the database doesn't answer, the rest of the page still stands and the reason shows here.
  const check = async () => {
    list.replaceChildren(el('p', { class: 'empty' }, 'Checking...'));
    try { list.replaceChildren(...rows(await get('/connections'))); } catch (error) { list.replaceChildren(el('p', { class: 'empty' }, error.message)); }
  };
  main.append(...stagesPart(me), el('div', { class: 'part' }, el('h2', {}, 'Connections'), button('Check again', check)), list);
  await check();
}
