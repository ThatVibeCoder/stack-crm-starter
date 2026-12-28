// Starts the app and switches between screens.
import { el, toast } from './ui.js';
import { get } from './server.js';
import { boardScreen, reload as reloadBoard } from './board.js';
import { clearSearch, clientsScreen } from './clients.js';
import { trashScreen } from './trash.js';
import { historyScreen } from './history.js';
import { teamScreen } from './team.js';
import { openRecord } from './form.js';
import { openFind } from './find.js';
import { buildSidebar, closeMenu, markPlace, refreshCounts } from './sidebar.js';
import { address, readAddress } from './views.js';

const SCREENS = {
  leads: { label: 'Leads', open: boardScreen }, clients: { label: 'Clients', open: clientsScreen },
  history: { label: 'History', open: historyScreen }, team: { label: 'Team', open: teamScreen, role: 'owner' },
  trash: { label: 'Trash', open: trashScreen },
};
let me;

async function show() {
  const { name, view } = readAddress(SCREENS);
  if (location.hash !== address(name, view)) { location.replace(address(name, view)); return; }
  markPlace(name, view);
  document.title = `${SCREENS[name].label} - ${me.account}`;
  // Each visit gets its own box, so a slow answer for the last screen can't land on this one.
  const box = el('div', { class: `screen ${name}` }, el('p', { class: 'quiet' }, 'Opening...'));
  document.getElementById('main').replaceChildren(box);
  try { await SCREENS[name].open(box, me, view); } catch (error) {
    box.replaceChildren(el('p', { class: 'empty' }, error.message), el('button', { type: 'button', onclick: show }, 'Try again'));
  }
}

// After a save that started in the menu or in Find, whichever screen is open catches up.
const catchUp = () => (readAddress(SCREENS).name === 'leads' ? reloadBoard() : show());
const openPerson = (table, record) => openRecord(table, record, { stages: me.stages, onSaved: catchUp });
const find = () => openFind(openPerson);

async function start() {
  try { me = await get('/me'); } catch (error) {
    document.getElementById('main').replaceChildren(el('h1', {}, 'Not open'), el('p', {}, error.message));
    return;
  }
  buildSidebar(me, SCREENS, {
    onFind: find,
    onAdd: (table) => openPerson(table, {}),
    onSame: (name, already) => { if (name === 'clients') clearSearch(); if (already) show(); },
  });
  addEventListener('hashchange', () => { closeMenu(false); show(); });
  addEventListener('keydown', (event) => {
    if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey || document.body.classList.contains('dragging') || event.target.closest?.('input, textarea, select')) return;
    event.preventDefault();
    closeMenu(false);
    find();
  });
  // Coming back to this window picks up what others changed.
  addEventListener('focus', () => {
    refreshCounts();
    if (readAddress(SCREENS).name === 'leads') reloadBoard().catch((error) => toast(error.message, true));
  });
  refreshCounts();
  await show();
}

start();
