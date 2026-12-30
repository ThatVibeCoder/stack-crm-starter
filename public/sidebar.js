// The menu down the side. It closes all the way, and each group of links opens and closes. On a phone it slides in from the menu button, and the places used most are in a bar at the bottom.
import { el } from './ui.js';
import { get, getFresh } from './server.js';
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

const groups = [];
const remember = (key, value) => { try { if (key) localStorage.setItem(key, value); } catch { /* private window: just don't remember */ } };
const remembered = (key) => { try { return key && localStorage.getItem(key); } catch { return null; } };

export function showBadge(badge, { name, color }) {
  badge.textContent = [...name.trim()][0]?.toUpperCase() ?? '';
  badge.style.borderBottom = '4px solid var(--' + color + ')';
}

export function showBusiness(me) {
  const { name } = me.account;
  const badge = side.querySelector('.brand .letter');
  showBadge(badge, me.account);
  badge.title = COPIES[me.copy] ? name + '. ' + COPIES[me.copy] : name;
  for (const label of document.querySelectorAll('#account, #top strong, .settings-name')) label.textContent = name;
  if (!document.querySelector('.signed-out')) document.title = document.title.split(' - ')[0] + ' - ' + name;
}

export async function buildSidebar(me, screens, { onFind, onAdd, onSame }) {
  // Use the signed-in person without writing an email address in the browser's preferences.
  const digest = await crypto.subtle?.digest('SHA-256', new TextEncoder().encode(me.email));
  const person = digest && btoa(String.fromCharCode(...new Uint8Array(digest)));
  const key = (part) => person && `menu:${person}:${part}`;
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
  function group(name) {
    const label = screens[name].label;
    const place = link(name, '', label);
    if (!VIEWS[name]) return el('div', { class: 'group' }, place);
    const shortcuts = el('div', { id: `views-${name}`, class: 'shortcuts' },
      Object.entries(VIEWS[name]).map(([view, item]) => link(name, view, item.label)));
    // Until they choose, only the group they're in is open.
    let choice = remembered(key(name));
    const isOpen = () => (choice ? choice === 'open' : place.hasAttribute('aria-current'));
    const arrow = el('button', { type: 'button', class: 'disclose', 'aria-label': label + ' views', 'aria-controls': shortcuts.id, onclick: () => {
      choice = isOpen() ? 'closed' : 'open';
      remember(key(name), choice);
      update();
    } });
    function update() {
      const open = isOpen();
      shortcuts.hidden = !open;
      arrow.title = (open ? 'Hide ' : 'Show ') + label + ' views';
      arrow.setAttribute('aria-expanded', String(open));
    }
    groups.push(update);
    return el('div', { class: 'group' }, el('div', { class: 'group-head' }, place, arrow), shortcuts);
  }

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

  const fold = el('button', { type: 'button', class: 'fold', 'aria-label': 'Close the menu', title: 'Close the menu  [', onclick: () => (phone.matches ? closeMenu() : showMenu(false)) }, icon('fold'));
  const unfold = document.getElementById('show-menu');
  unfold.replaceChildren(icon('fold'));
  unfold.onclick = () => showMenu(true);
  function showMenu(open) {
    if (!open && choices.matches(':popover-open')) choices.hidePopover();
    document.body.classList.toggle('no-menu', !open);
    remember(key('width'), open ? 'open' : 'folded');
    (open ? fold : unfold).focus({ preventScroll: true });
  }

  side.replaceChildren(
    el('div', { class: copy ? 'brand not-real' : 'brand' },
      el('span', { class: 'letter', 'aria-hidden': 'true', title: copy ? `${me.account.name}. ${copy}` : me.account.name }, letter(me.account.name)),
      el('span', { class: 'names' }, el('strong', { id: 'account' }, me.account.name), copy && el('span', { class: 'copy' }, copy)), fold),
    el('div', { class: 'quick' },
      el('button', { type: 'button', class: 'find', title: 'Find anyone', onclick: () => { closeMenu(); onFind(); } }, icon('find'), el('span', {}, 'Find anyone'), el('kbd', { 'aria-hidden': 'true' }, '/')), add, choices),
    el('nav', { 'aria-label': 'Main' }, group('dashboard'), group('leads'), group('clients'), group('month'), group('todo'), group('meetings'), group('agents'),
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

  // A narrow window starts with the menu closed, so the board gets the room. After that it is their choice.
  document.body.classList.toggle('no-menu', (remembered(key('width')) ?? remembered('menu') ?? (innerWidth < 1100 ? 'folded' : 'open')) === 'folded');
  groups.forEach((update) => update());
  document.getElementById('shade').onclick = () => closeMenu();
  phone.addEventListener('change', () => { closeMenu(null); });
  side.addEventListener('scroll', () => { if (choices.matches(':popover-open')) place(); });
  addEventListener('keydown', (event) => { if (event.key === 'Escape' && document.body.classList.contains('menu-open') && !choices.matches(':popover-open')) closeMenu(); });
  addEventListener('keydown', (event) => {
    if (event.key !== '[' || event.repeat || event.ctrlKey || event.metaKey || event.altKey || phone.matches || document.body.classList.contains('dragging')) return;
    if (document.querySelector('dialog[open], .settings-menu') || event.target.closest?.('input, textarea, select')) return;
    event.preventDefault();
    showMenu(document.body.classList.contains('no-menu'));
  });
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
    // Inside a shortcut, its parent is marked too. When its group is closed, that is the only one showing.
    if (href === here) link.setAttribute('aria-current', 'page');
    else if (href === `#${parent}`) link.setAttribute('aria-current', 'true');
    else link.removeAttribute('aria-current');
  }
  groups.forEach((update) => update());
}

// The numbers beside each place. If they can't be fetched, the last ones stay.
export async function refreshCounts() {
  // Dashboard already asks for these lists on each visit and refresh.
  if (!location.hash || location.hash === '#dashboard') return;
  try { await menuLists(); } catch { /* keep the last counts */ }
}

export async function menuLists(...extra) {
  const mine = ++asked;
  const paths = ['/leads', '/clients', '/months', '/to_dos'];
  const lists = extra.length ? await getFresh(...paths, ...extra) : await Promise.all(paths.map(get));
  const [leads, clients, months, { items: todo }] = lists;
  if (months.to_open) months.clients = months.clients.map((client) => client.preview ? { ...client, ...client.preview } : client);
  if (mine === asked) {
    counts = { leads: leads.filter(inPlay).length, clients: clients.length, month: months.clients.filter((client) => client.state === 'behind').length || '', todo: todo.filter((task) => task.status !== 'Done').length };
    for (const [name, rows] of Object.entries({ leads, clients, todo })) {
      for (const [view, { has }] of Object.entries(VIEWS[name])) counts[`${name}/${view}`] = rows.filter(has).length;
    }
    for (const link of side.querySelectorAll('nav a')) link.querySelector('b').textContent = counts[link.dataset.count] ?? '';
  }
  return lists;
}
