// Starts the app and switches between screens.
import { contentScreen, reload as reloadContent } from './content.js';
import { current, leaveDialog, el, keepKeyboard, toast } from './ui.js';
import { get } from './server.js';
import { dashboardScreen, reload as reloadDashboard } from './dashboard.js';
import { boardScreen, leaveBoard, reload as reloadBoard, stopAdding } from './board.js';
import { clearSearch, clientsScreen, reload as reloadClients } from './clients.js';
import { clientScreen, reload as reloadClient } from './client.js';
import { monthScreen, reload as reloadMonth } from './month.js';
import { reload as reloadTodo, todoScreen } from './todo.js';
import { meetingsScreen, reload as reloadMeetings } from './meetings.js';
import { trashScreen } from './trash.js';
import { historyScreen, reload as reloadHistory } from './history.js';
import { teamScreen, reload as reloadTeam } from './team.js';
import { agentsScreen } from './agent-directory.js';
import { reload as reloadSettings, settingsScreen } from './settings.js';
import { guardSettings } from './business-form.js';
import { openRecord } from './form.js';
import { openFind } from './find.js';
import { checkSession, watch } from './live.js';
import { showBusiness, buildSidebar, closeMenu, markPlace } from './sidebar.js';
import { address, canFind, readAddress } from './views.js';
import { setStages } from './stages.js';

const SCREENS = {
  dashboard: { label: 'Dashboard', open: dashboardScreen },
  leads: { label: 'Leads', open: boardScreen }, clients: { label: 'Clients', open: clientsScreen },
  client: { label: 'Client', open: clientScreen, under: 'clients' },
  month: { label: 'This month', open: monthScreen },
  todo: { label: 'Task list', open: todoScreen },
  meetings: { label: 'Meetings', open: meetingsScreen },
  content: { label: 'Content', open: contentScreen },
  agents: { label: 'Agent teams', open: agentsScreen },
  history: { label: 'History', open: historyScreen }, team: { label: 'Team', open: teamScreen, role: 'owner' },
  trash: { label: 'Trash', open: trashScreen },
  settings: { label: 'Settings', open: settingsScreen }, // from your name, at the bottom of the menu
};
let me;
let back = '#leads';
let leaveSettings;
let settingChoice = {};

async function show() {
  if (document.querySelector('.signed-out')) return;
  const { name, view } = readAddress(SCREENS);
  if (location.hash !== address(name, view)) { location.replace(address(name, view)); return; }
  if (name !== 'settings') { back = location.hash; settingChoice = {}; }
  else {
    // Keep the return link with this Settings visit, even across a reload.
    const previous = readAddress(SCREENS, history.state?.back ?? back);
    back = address(previous.name, previous.view);
    history.replaceState({ ...settingChoice, ...history.state, back }, '');
  }
  markPlace(name, view, SCREENS[name].under);
  document.title = `${SCREENS[name].label} - ${me.account.name}`;
  // Each visit gets its own box, so a slow answer for the last screen can't land on this one.
  const box = el('div', { class: `screen ${name}` }, el('p', { class: 'quiet' }, 'Opening...'));
  document.querySelector('.screen.content')?.dispose?.();
  document.getElementById('main').replaceChildren(box);
  try {
    await SCREENS[name].open(box, me, view, back);
    const form = box.querySelector('.business-form, .setup-form, .content-editor');
    if (box.isConnected && form && form.dirty) leaveSettings = guardSettings(form);
  } catch (error) {
    box.replaceChildren(el('p', { class: 'empty' }, error.message), el('button', { type: 'button', onclick: async () => { await show(); keepKeyboard(); } }, 'Try again'));
  }
}

// Whichever screen is open gets the latest, keeping its place.
const RELOAD = {
  agents: () => document.querySelector('.screen.agents')?.refreshRuns?.(),
  content: reloadContent, dashboard: reloadDashboard, leads: reloadBoard, clients: reloadClients, client: reloadClient, month: reloadMonth,
  todo: reloadTodo, meetings: reloadMeetings, history: reloadHistory, team: reloadTeam, trash: show, settings: reloadSettings,
};
// The owner can change the stages at any time, and every screen reads them from here.
let asked = 0, newest = 0; // so an earlier answer that arrives late can't replace a later one
async function freshStages() {
  const mine = ++asked;
  const now = await checkSession('/me', me);
  if (!now || mine < newest) return;
  const { account, stages } = now;
  newest = mine;
  if (me.account.name !== account.name || me.account.color !== account.color) {
    me.account = account;
    showBusiness(me);
  }
  me.stages = stages;
  setStages(stages);
  dispatchEvent(new Event('stages')); // an open form has choices to bring up to date
}
async function catchUp(live = false) {
  await freshStages();
  if (document.querySelector('.signed-out')) return;
  const { name } = readAddress(SCREENS);
  // Empty Trash must only delete what was on screen. Keep that list still, even while a dialog updates.
  await Promise.all([live && name === 'trash' ? null : RELOAD[name]?.(),
    document.querySelector('dialog[open] details[open] .history-list')?.refresh(),
    document.querySelector('dialog[open] .lead-meetings')?.refresh(), document.querySelector('dialog[open] .lead-tasks')?.refresh()]);
}
current.refresh = () => catchUp();
current.refreshLate = () => catchUp(true);
const openPerson = (table, record, stale) => openRecord(table, record, { stages: me.stages, onSaved: current.refresh, stale });
const find = () => openFind((table, record, stale) => { if (table === 'clients') location.hash = address('client', record.id); else openPerson(table, record, stale); });

async function start() {
  try { me = await get('/me'); } catch (error) {
    // Signing in again needs the whole page. Anything else only needs another try.
    const again = () => { if (error.status === 401) { location.reload(); return; } main.replaceChildren(el('p', { class: 'quiet' }, 'Opening...')); main.focus({ preventScroll: true }); start(); };
    const main = document.getElementById('main');
    main.replaceChildren(el('h1', {}, 'Not open'), el('p', {}, error.message), el('button', { type: 'button', onclick: again }, 'Try again'));
    return;
  }
  setStages(me.stages);
  document.getElementById('main').addEventListener('click', event => {
    if (event.target.closest('a[href^="#settings"]')) settingChoice = { brand:history.state?.brand, profile:history.state?.profile };
  });
  await buildSidebar(me, SCREENS, {
    onFind: find,
    onAdd: (table) => openPerson(table, {}),
    onSame: (name, already) => { if (name === 'clients') clearSearch(); if (already && stopAdding()) show(); },
  });
  addEventListener('hashchange', async () => {
    if (document.querySelector('.signed-out')) return;
    const form = document.querySelector('dialog[open] form');
    if (form?.leavePage && !form.leavePage()) return;
    if (form?.matches('.cc-form') && !leaveDialog()) {
      history.replaceState(history.state, '', form.dataset.here);
      return;
    }
    if (!leaveBoard() || (leaveSettings && !leaveSettings())) return;
    leaveSettings = null;
    closeMenu(null);
    const showing = show();
    const screen = document.getElementById('main');
    if (['dashboard', 'content', 'client', 'meetings', 'agents', 'settings'].includes(readAddress(SCREENS).name) && !document.querySelector('dialog[open]')) { scrollTo(0, 0); screen.focus({ preventScroll: true }); }
    await showing;
    if (history.state?.contentScroll && location.hash.startsWith('#content')) scrollTo(0,history.state.contentScroll);
    keepKeyboard(); // what they pressed is gone, so the keyboard starts on the new screen
  });
  addEventListener('keydown', (event) => {
    if (!canFind || event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey || document.body.classList.contains('dragging') || event.target.closest?.('input, textarea, select')) return;
    event.preventDefault();
    closeMenu();
    find();
  });
  // Coming back to this window picks up what others changed.
  addEventListener('focus', async () => {
    if (document.querySelector('.signed-out')) return;
    try { await current.refreshLate(); } catch (error) { toast(error.message, true); }
  });
  addEventListener('scroll', () => {
    if (location.hash.startsWith('#content/') && document.querySelector('.screen.content')?.dataset.here === location.hash)
      history.replaceState({ ...history.state, contentScroll: scrollY }, '');
  }, { passive:true });
  watch(() => current.refreshLate(), me);
  await show();
}

start();
