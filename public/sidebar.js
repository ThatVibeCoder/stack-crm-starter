// The menu down the side. On a phone it slides in from the menu button, and the places used most are in a bar at the bottom.
import { el } from './ui.js';
import { get } from './server.js';
import { icon } from './icons.js';
import { VIEWS, address, inPlay } from './views.js';

export const signOutLabel = (me) => (me.copy === 'local' ? 'Switch person' : 'Sign out');
const COPIES = { local: 'On this computer', practice: 'Practice copy' };
const phone = matchMedia('(max-width: 760px)');
const side = document.getElementById('side');
const topBar = document.getElementById('top');
const bar = document.getElementById('bar');
const main = document.getElementById('main');
let counts = {};
let asked = 0;

const remember = (value) => { try { localStorage.setItem('menu', value); } catch { /* private window: just don't remember */ } };
const remembered = () => { try { return localStorage.getItem('menu'); } catch { return null; } };

export function showBusiness(me) {
  const { name, color } = me.account;
  const badge = side.querySelector('.brand .letter');
  badge.textContent = [...name.trim()][0]?.toUpperCase() ?? '';
  badge.style.borderBottom = '4px solid var(--' + color + ')';
  badge.title = COPIES[me.copy] ? name + '. ' + COPIES[me.copy] : name;
  for (const label of document.querySelectorAll('#account, #top strong, .settings-name')) label.textContent = name;
  document.title = document.title.split(' - ')[0] + ' - ' + name;
}

export function buildSidebar(me, screens, { onFind, onAdd, onSame }) {
  const copy = COPIES[me.copy];
  const letter = (name) => [...name.trim()][0]?.toUpperCase() ?? '';
  const link = (name, view, label) => el('a', {
    href: address(name, view), class: view ? 'short' : 'place', title: view ? null : label, 'data-count': view ? `${name}/${view}` : name,
    onclick: (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey) return; // opening another tab leaves this one alone
      onSame(name, address(name, view) === location.hash);
      closeMenu(main);
    },
  }, !view && icon(name), el('span', {}, label), el('b', {}));
  const quick = (name) => el('a', { href: address(name, ''), onclick: (event) => { if (!event.metaKey && !event.ctrlKey && !event.shiftKey) onSame(name, address(name, '') === location.hash); } }, icon(name), el('span', {}, screens[name].label));
  const allowed = (name) => screens[name] && (!screens[name].role || screens[name].role === me.role);
  const group = (name) => el('div', { class: 'group' }, link(name, '', screens[name].label), Object.entries(VIEWS[name] ?? {}).map(([view, { label }]) => link(name, view, label)));

  const choices = el('div', { id: 'add-menu', popover: 'auto', class: 'choices' },
    [['leads', 'New lead'], ['clients', 'New client']].map(([table, label]) => el('button', { type: 'button', onclick: () => { choices.hidePopover(); closeMenu(); onAdd(table); } }, label)));
  const add = el('button', { type: 'button', class: 'add', 'aria-label': 'Add someone', title: 'Add someone', popoverTargetElement: choices }, icon('add'));
  // Beside the button, also when the menu scrolls a little under it, as a short phone does while it opens.
  const place = () => {
    const box = add.getBoundingClientRect();
    choices.style.left = `${Math.min(box.left, innerWidth - choices.offsetWidth - 12)}px`;
    choices.style.top = `${box.bottom + 6}px`;
    if (box.bottom < 0) choices.hidePopover();
  };
  choices.addEventListener('toggle', (event) => { if (event.newState === 'open') place(); });

  const fold = el('button', { type: 'button', class: 'fold', onclick: () => {
    if (phone.matches) { closeMenu(); return; }
    setFolded(!document.body.classList.contains('folded'));
    remember(document.body.classList.contains('folded') ? 'folded' : 'open');
  } }, icon('fold'));
  function setFolded(folded) {
    document.body.classList.toggle('folded', folded);
    name();
  }
  function name() {
    const label = phone.matches ? 'Close the menu' : document.body.classList.contains('folded') ? 'Open the menu' : 'Fold the menu';
    fold.setAttribute('aria-label', label);
    fold.title = label;
  }

  side.replaceChildren(
    el('div', { class: copy ? 'brand not-real' : 'brand' },
      el('span', { class: 'letter', 'aria-hidden': 'true', title: copy ? `${me.account.name}. ${copy}` : me.account.name }, letter(me.account.name)),
      el('span', { class: 'names' }, el('strong', { id: 'account' }, me.account.name), copy && el('span', { class: 'copy' }, copy)), fold),
    el('div', { class: 'quick' },
      el('button', { type: 'button', class: 'find', title: 'Find anyone', onclick: () => { closeMenu(); onFind(); } }, icon('find'), el('span', {}, 'Find anyone'), el('kbd', { 'aria-hidden': 'true' }, '/')), add, choices),
    el('nav', { 'aria-label': 'Main' }, group('leads'), group('clients'), group('month'), group('todo'), group('agents'),
      el('div', { class: 'group last' }, ['history', 'team', 'trash'].filter(allowed).map((key) => link(key, '', screens[key].label)))),
    el('div', { class: 'person' },
      el('a', { class: 'you', href: address('settings', ''), title: 'Settings', 'aria-label': `${me.name}, Settings`, onclick: (event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey) return;
        onSame('settings', address('settings', '') === location.hash);
        closeMenu(main);
      } }, el('span', { class: 'letter', 'aria-hidden': 'true' }, letter(me.name)),
      el('span', { class: 'names' }, el('strong', {}, me.name), el('span', {}, me.role === 'owner' ? 'Owner' : 'Staff'))),
      el('a', { class: 'out', href: me.sign_out, 'aria-label': signOutLabel(me), title: signOutLabel(me) }, icon('out'))));

  topBar.replaceChildren(
    el('button', { type: 'button', id: 'open-menu', 'aria-label': 'Open the menu', 'aria-expanded': 'false', 'aria-controls': 'side', onclick: openMenu }, icon('menu')),
    el('span', { class: 'names' }, el('strong', {}, me.account.name), copy && el('span', { class: 'copy' }, copy)));
  showBusiness(me);
  bar.replaceChildren(quick('leads'), quick('clients'), quick('month'), el('button', { type: 'button', onclick: onFind }, icon('find'), el('span', {}, 'Find')));

  // A narrow window starts folded, so the board gets the room. After that it is their choice.
  setFolded((remembered() ?? (innerWidth < 1100 ? 'folded' : 'open')) === 'folded');
  document.getElementById('shade').onclick = () => closeMenu();
  phone.addEventListener('change', () => { closeMenu(null); name(); });
  side.addEventListener('scroll', () => { if (choices.matches(':popover-open')) place(); });
  addEventListener('keydown', (event) => { if (event.key === 'Escape' && document.body.classList.contains('menu-open') && !choices.matches(':popover-open')) closeMenu(); });
  addEventListener('saved', refreshCounts);
  document.body.classList.add('ready');
}

function openMenu() {
  document.body.classList.add('menu-open');
  for (const behind of [main, topBar, bar]) behind.inert = true;
  document.getElementById('open-menu').setAttribute('aria-expanded', 'true');
  side.querySelector('.find').focus();
}
// Focus has to land somewhere you can see: the menu button, or the screen that was just picked.
export function closeMenu(focusOn = document.getElementById('open-menu')) {
  if (!document.body.classList.contains('menu-open')) return;
  document.body.classList.remove('menu-open');
  for (const behind of [main, topBar, bar]) behind.inert = false;
  document.getElementById('open-menu').setAttribute('aria-expanded', 'false');
  focusOn?.focus({ preventScroll: true });
}

export function markPlace(name, view, parent = name) {
  const here = address(name, view);
  for (const link of [...side.querySelectorAll('nav a, .you'), ...bar.querySelectorAll('a')]) {
    const href = link.getAttribute('href');
    // Inside a shortcut, its parent is marked too. When the menu is folded, that is the only one showing.
    if (href === here) link.setAttribute('aria-current', 'page');
    else if (href === `#${parent}`) link.setAttribute('aria-current', 'true');
    else link.removeAttribute('aria-current');
  }
}

// The numbers beside each place. If they can't be fetched, the last ones stay.
export async function refreshCounts() {
  const mine = ++asked;
  try {
    const [leads, clients, months, { items: todo }] = await Promise.all([get('/leads'), get('/clients'), get('/months'), get('/to_dos')]);
    if (mine !== asked) return;
    counts = { leads: leads.filter(inPlay).length, clients: clients.length, month: months.clients.filter((client) => client.state === 'behind').length || '', todo: todo.filter((task) => task.status !== 'Done').length || '' };
    for (const [name, rows] of Object.entries({ leads, clients, todo })) {
      for (const [view, { has }] of Object.entries(VIEWS[name])) counts[`${name}/${view}`] = rows.filter(has).length;
    }
  } catch { return; }
  for (const link of side.querySelectorAll('nav a')) link.querySelector('b').textContent = counts[link.dataset.count] ?? '';
}
