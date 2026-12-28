// Starts the app and switches between screens.
import { el, toast } from './ui.js';
import { get } from './server.js';
import { boardScreen, reload as reloadBoard } from './board.js';
import { clientsScreen } from './clients.js';
import { trashScreen } from './trash.js';
import { historyScreen } from './history.js';
import { teamScreen } from './team.js';

const SCREENS = {
  leads: ['Leads', boardScreen], clients: ['Clients', clientsScreen], trash: ['Trash', trashScreen],
  history: ['History', historyScreen], team: ['Team', teamScreen, 'owner'],
};
const COPIES = { local: 'On this computer', practice: 'Practice copy' };
let me;

async function show() {
  const name = Object.hasOwn(SCREENS, location.hash.slice(1)) ? location.hash.slice(1) : 'leads';
  if (location.hash !== `#${name}`) { location.replace(`#${name}`); return; }
  document.getElementById('nav').replaceChildren(...Object.entries(SCREENS)
    .filter(([, [, , role]]) => !role || role === me.role)
    .map(([key, [label]]) => el('a', { href: `#${key}`, 'aria-current': key === name ? 'page' : null }, label)));
  // Each visit gets its own box, so a slow answer for the last screen can't land on this one.
  const box = el('div', { class: `screen ${name}` }, el('p', { class: 'quiet' }, 'Opening...'));
  document.getElementById('main').replaceChildren(box);
  try { await SCREENS[name][1](box, me); } catch (error) {
    box.replaceChildren(el('p', { class: 'empty' }, error.message), el('button', { type: 'button', onclick: show }, 'Try again'));
  }
}

async function start() {
  try { me = await get('/me'); } catch (error) {
    document.getElementById('main').replaceChildren(el('h1', {}, 'Not open'), el('p', {}, error.message));
    return;
  }
  document.getElementById('account').textContent = me.account;
  const copy = document.getElementById('copy');
  copy.textContent = COPIES[me.copy] ?? '';
  copy.hidden = !COPIES[me.copy];
  document.getElementById('me').replaceChildren(el('span', {}, me.name),
    el('a', { href: me.copy === 'local' ? '/made-up-login' : '/cdn-cgi/access/logout' }, me.copy === 'local' ? 'Switch person' : 'Sign out'));
  addEventListener('hashchange', show);
  // Coming back to this window picks up what others changed.
  addEventListener('focus', () => { if (location.hash === '#leads') reloadBoard().catch((error) => toast(error.message, true)); });
  await show();
}

start();
