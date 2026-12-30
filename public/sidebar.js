// The menu down the side. Click a place and its links open under it. Closed, it's a strip of icons that opens over the page for the mouse or the keyboard. On a phone it slides in from the menu button, and the places used most are in a bar at the bottom.
import { PLATFORMS } from './content-rules.js';
import { el } from './ui.js';
import { icon } from './icons.js';
import { VIEWS, address, canFind, pageOn } from './views.js';

export const signOutLabel = (me) => (me.copy === 'local' ? 'Switch person' : 'Sign out');
const COPIES = { local: 'On this computer', practice: 'Practice copy' };
const phone = matchMedia('(max-width: 760px)');
const side = document.getElementById('side');
const topBar = document.getElementById('top');
const bar = document.getElementById('bar');
const main = document.getElementById('main');

const groups = [];
const remember = (key, value) => { try { if (key) localStorage.setItem(key, value); } catch { /* private window: just don't remember */ } };
const remembered = (key) => { try { return key && localStorage.getItem(key); } catch { return null; } };

export function showBadge(badge, { name, color }) {
  badge.textContent = [...name.trim()][0]?.toUpperCase() ?? '';
  badge.style.backgroundColor = `color-mix(in srgb, var(--${color}) 72%, black)`; // dark enough for a white letter
}

export function showBusiness(me) {
  const { name } = me.account;
  const badge = side.querySelector('.brand .letter');
  showBadge(badge, me.account);
  badge.title = COPIES[me.copy] ? name + '. ' + COPIES[me.copy] : name;
  for (const label of document.querySelectorAll('#account, #top strong, .business-name, .settings-name')) label.textContent = name;
  if (!document.querySelector('.signed-out')) document.title = document.title.split(' - ')[0] + ' - ' + name;
}

export async function buildSidebar(me, screens, { onFind, onAdd, onSame }) {
  // Use the signed-in person without writing an email address in the browser's preferences.
  const digest = await crypto.subtle?.digest('SHA-256', new TextEncoder().encode(me.email));
  const person = digest && btoa(String.fromCharCode(...new Uint8Array(digest)));
  me.key = person; // other screens remember a person's choices the same way
  const key = (part) => person && `menu:${person}:${part}`;
  const copy = COPIES[me.copy];
  // In the strip opened by hovering, a place's links open only when it's clicked, so no icon moves from under the mouse.
  let picked = '';
  const draws = [];
  const peeking = () => document.body.classList.contains('peek');
  const pick = (name) => { picked = peeking() ? name : ''; draws.forEach((draw) => draw()); };
  const letter = (name) => [...name.trim()][0]?.toUpperCase() ?? '';
  const link = (name, view, label, again) => el('a', {
    href: address(name, view), class: view ? 'short' : 'place',
    onclick: (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey) return; // opening another tab leaves this one alone
      const already = address(name, view) === location.hash;
      if (already && again && !phone.matches) { event.preventDefault(); again(); return; } // only the links open or close
      if (strip()) pick(name);
      onSame(name, already);
      closeMenu(main);
    },
  }, !view && icon(name), el('span', {}, label));
  const quick = (name) => el('a', { href: address(name, ''), onclick: (event) => { if (!event.metaKey && !event.ctrlKey && !event.shiftKey) onSame(name, address(name, '') === location.hash); } }, icon(name), el('span', {}, screens[name].label));
  const allowed = (name) => pageOn(name) && screens[name] && (!screens[name].role || screens[name].role === me.role);
  function group(name) {
    const label = screens[name].label;
    if (!VIEWS[name]) return el('div', { class: 'group' }, link(name, '', label));
    // Its links are open while you're there. Click the place you're on to close them, and again to open them.
    let shut = false;
    const place = link(name, '', label, () => {
      // A tap on the closed strip has no hover to open it first.
      if (strip() && !peeking()) { shut = false; showMenu(true); } else if (strip() && picked !== name) { shut = false; pick(name); } else { shut = !shut; update(); }
    });
    const links = el('div', { id: `views-${name}`, class: 'shortcuts' }, el('div', {}, Object.entries(VIEWS[name]).map(([view, item]) => link(name, view, item.label))));
    place.setAttribute('aria-controls', links.id);
    function update() {
      const here = place.getAttribute('aria-current');
      if (here !== 'page') shut = false;
      const open = phone.matches || (Boolean(here) && !shut && (!strip() || picked === name)); // the phone's menu closes on each tap, so there everything shows
      if (!open && links.contains(document.activeElement)) place.focus({ preventScroll: true });
      links.classList.toggle('open', open);
      place.setAttribute('aria-expanded', String(open));
    }
    groups.push(update);
    draws.push(update);
    return el('div', { class: 'group' }, place, links);
  }

  function contentGroup() {
    const toggle = el('button',{type:'button',class:'place cc-disclosure','aria-controls':'views-content'},icon('content'),'Content');
    const links = el('div',{id:'views-content',class:'shortcuts'},el('div',{},Object.entries(PLATFORMS).map(([key,p])=>
      el('a',{class:'short',href:'#content/'+key,'data-platform':key,onclick:()=>closeMenu(main)},icon(key),p.name))));
    let wanted = false;
    function expand(want) {
      wanted = want;
      const open = want && (!strip() || picked === 'content');
      if (!open && links.contains(document.activeElement)) toggle.focus();
      toggle.setAttribute('aria-expanded', String(open));
      links.classList.toggle('open',open);
    }
    toggle.onclick = () => {
      // A tap on the closed strip has no hover to open it first.
      if (strip() && !peeking()) { showMenu(true); expand(true); return; }
      const open = !links.classList.contains('open');
      if (strip()) pick('content');
      expand(open);
    };
    links.onkeydown = event => {
      if (event.key === 'Escape') { event.stopPropagation(); expand(false); }
    };
    groups.push(()=>{
      const active = location.hash.match(/^#content\/([a-z]+)/)?.[1];
      const brand = new URLSearchParams(location.hash.split('?')[1]).get('brand');
      if (active) expand(true);
      toggle.classList.toggle('here', Boolean(active));
      for (const link of links.querySelectorAll('a')) {
        const network = link.dataset.platform;
        link.href = '#content/'+network+(active && /^[a-f0-9-]{36}$/.test(brand)?'?brand='+brand:'');
        if (active===network) link.setAttribute('aria-current','page');
        else link.removeAttribute('aria-current');
      }
    });
    expand(phone.matches);
    draws.push(() => expand(wanted));
    return el('div',{class:'group'},toggle,links);
  }
  const choices = el('div', { id: 'add-menu', popover: 'auto', class: 'choices' },
    [['leads', 'New lead'], ['clients', 'New client']].filter(([name]) => allowed(name)).map(([table, label]) => el('button', { type: 'button', onclick: () => { choices.hidePopover(); closeMenu(); onAdd(table); } }, label)));
  const add = el('button', { type: 'button', class: 'add', 'aria-label': 'Add someone', title: 'Add someone', popoverTargetElement: choices }, icon('add'));
  // Beside the button, also when the menu scrolls a little under it, as a short phone does while it opens.
  const place = () => {
    const box = add.getBoundingClientRect();
    choices.style.left = `${Math.min(box.left, innerWidth - choices.offsetWidth - 12)}px`;
    choices.style.top = `${box.bottom + 6}px`;
    if (box.bottom < 0) choices.hidePopover();
  };
  choices.addEventListener('toggle', (event) => { if (event.newState === 'open') place(); });

  const fold = el('button', { type: 'button', class: 'fold', onclick: () => (phone.matches ? closeMenu() : showMenu(strip())) }, icon('fold'));
  const strip = () => !phone.matches && document.body.classList.contains('no-menu');
  // In the strip opened by the mouse, the same button keeps it open.
  function nameFold() {
    const label = strip() ? 'Keep the menu open' : 'Close the menu';
    fold.setAttribute('aria-label', label);
    fold.title = label + '  [';
  }
  const unfold = document.getElementById('show-menu');
  unfold.replaceChildren(icon('fold'));
  unfold.onclick = () => showMenu(true);
  // It sits on the business letter, so it scrolls away with it and never covers an icon.
  side.addEventListener('scroll', () => { unfold.style.translate = `0 ${-side.scrollTop}px`; });
  unfold.addEventListener('focus', () => { side.scrollTop = 0; });
  function showMenu(open) {
    hide();
    document.body.classList.add('smooth'); // only now, so the page doesn't slide as it first opens
    document.body.classList.toggle('no-menu', !open);
    remember(key('width'), open ? 'open' : 'folded');
    pick('');
    nameFold();
    side.scrollTop = 0; // both buttons are at the top, and focus has to land where you can see it
    (open ? fold : unfold).focus({ preventScroll: true });
  }

  // The strip opens over the page while the mouse or the keyboard is in it, and closes after.
  let soon, going = false;
  const near = [unfold, side];
  function peek(open) {
    // Someone using it keeps it: an open list, or the keyboard inside.
    if (!open && (choices.matches(':popover-open') || side.querySelector(':focus-visible'))) open = document.body.classList.contains('peek');
    going = open && strip();
    if (going) document.body.classList.add('smooth');
    document.body.classList.toggle('peek', going);
    if (!going) pick('');
  }
  function hide() {
    clearTimeout(soon);
    if (choices.matches(':popover-open')) choices.hidePopover();
    const inside = document.body.classList.contains('peek') && side.contains(document.activeElement);
    document.body.classList.remove('peek');
    if (inside) unfold.focus({ preventScroll: true });
    pick('');
    going = false;
  }
  const later = (open, wait) => {
    if (open === going) return;
    going = open;
    clearTimeout(soon);
    soon = setTimeout(peek, wait, open);
  };
  for (const spot of near) {
    // A real move, so closing the menu with the mouse resting here doesn't bring it straight back.
    spot.addEventListener('pointermove', (event) => { if (event.pointerType !== 'touch' && !event.buttons && strip()) later(true, 60); });
    // From one of these to another is still the menu. Out of the window gets longer, as it's easy to overshoot the edge.
    spot.addEventListener('pointerleave', (event) => { if (event.pointerType !== 'touch' && !near.some((one) => one.contains(event.relatedTarget))) later(false, event.relatedTarget ? 250 : 800); });
  }
  main.addEventListener('pointermove', (event) => { if (event.pointerType !== 'touch') later(false, 250); });
  // Done with the keyboard or the list, and the mouse is elsewhere.
  const done = () => { if (!near.some((one) => one.matches(':hover'))) later(false, 250); };
  side.addEventListener('focusin', (event) => { if (strip() && event.target.matches(':focus-visible')) { clearTimeout(soon); peek(true); } });
  side.addEventListener('focusout', done);
  choices.addEventListener('toggle', (event) => { if (event.newState === 'closed') done(); });

  const set = (node) => { node.classList.add('set'); return node; };
  side.replaceChildren(
    el('div', { class: copy ? 'brand not-real' : 'brand' },
      el('span', { class: 'letter', 'aria-hidden': 'true', title: copy ? `${me.account.name}. ${copy}` : me.account.name }, letter(me.account.name)),
      el('span', { class: 'names' }, el('strong', { id: 'account' }, me.account.name), copy && el('span', { class: 'copy' }, copy)), fold),
    canFind && el('div', { class: 'quick' },
      el('button', { type: 'button', class: 'find', title: 'Find anyone', onclick: () => { closeMenu(); onFind(); } }, icon('find'), el('span', {}, 'Find anyone'), el('kbd', { 'aria-hidden': 'true' }, '/')), add, choices),
    el('nav', { 'aria-label': 'Main' }, group('dashboard'),
      ['leads', 'clients', 'month', 'todo', 'meetings'].filter(allowed).map((name, i) => i ? group(name) : set(group(name))),
      allowed('content') && set(contentGroup()), allowed('agents') && group('agents'),
      el('div', { class: 'group last' }, ['history', 'team', 'trash', 'settings'].filter(allowed).map((key) => link(key, '', screens[key].label)))),
    el('div', { class: 'person' },
      el('a', { class: 'you', href: address('settings', ''), title: 'Settings', 'aria-label': `${me.name}, Settings`, onclick: (event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey) return;
        onSame('settings', address('settings', '') === location.hash);
        closeMenu(main);
      } }, el('span', { class: 'letter', 'aria-hidden': 'true' }, letter(me.name)),
      el('span', { class: 'names' }, el('strong', {}, me.name), el('span', {}, me.role === 'owner' ? 'Owner' : 'Staff'))),
      el('a', { class: 'out', href: me.sign_out, 'aria-label': signOutLabel(me), title: signOutLabel(me) }, icon('out'))));

  const look = el('button', { type: 'button', id: 'look', onclick: () => globalThis.changeLook() });
  const showLook = () => {
    const dark = document.documentElement.dataset.look === 'dark';
    look.replaceChildren(icon(dark ? 'sun' : 'moon'));
    look.title = dark ? 'Light mode' : 'Dark mode';
    look.setAttribute('aria-label', look.title);
  };
  addEventListener('look', showLook);
  topBar.replaceChildren(
    el('button', { type: 'button', id: 'open-menu', 'aria-label': 'Open the menu', 'aria-expanded': 'false', 'aria-controls': 'side', onclick: openMenu }, icon('menu')),
    el('span', { class: 'names' }, el('strong', {}, me.account.name), copy && el('span', { class: 'copy' }, copy)),
    el('span', { class: 'where' }, el('span', { class: 'business-name' }, me.account.name), el('span', { 'aria-hidden': 'true' }, '/'), el('b', {})), look);
  showLook();
  showBusiness(me);
  const places = ['leads', 'clients', 'month'].filter(allowed);
  if (!canFind) places.unshift('dashboard');
  bar.replaceChildren(...places.map(quick));
  if (canFind) bar.append(el('button', { type: 'button', onclick: onFind }, icon('find'), el('span', {}, 'Find')));

  // A narrow window starts with the menu closed, so the board gets the room. After that it is their choice.
  document.body.classList.toggle('no-menu', (remembered(key('width')) ?? remembered('menu') ?? (innerWidth < 1100 ? 'folded' : 'open')) === 'folded');
  nameFold();
  markPlace(...location.hash.slice(1).split('/'));
  document.getElementById('shade').onclick = () => closeMenu();
  phone.addEventListener('change', () => { closeMenu(null); hide(); nameFold(); groups.forEach((update) => update()); });
  side.addEventListener('scroll', () => { if (choices.matches(':popover-open')) place(); });
  addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || choices.matches(':popover-open') || document.querySelector('dialog[open]')) return; // that closes first
    if (document.body.classList.contains('menu-open')) closeMenu(); else hide();
  });
  addEventListener('keydown', (event) => {
    if (event.key !== '[' || event.repeat || event.ctrlKey || event.metaKey || event.altKey || phone.matches || document.body.classList.contains('dragging')) return;
    if (document.querySelector('dialog[open], .settings-menu') || event.target.closest?.('input, textarea, select')) return;
    event.preventDefault();
    showMenu(document.body.classList.contains('no-menu'));
  });
  document.body.classList.add('ready');
}

function openMenu() {
  document.body.classList.add('menu-open');
  for (const behind of [main, topBar, bar]) behind.inert = true;
  document.getElementById('open-menu').setAttribute('aria-expanded', 'true');
  side.querySelector('.find, nav a').focus();
}
// Focus has to land somewhere you can see: the menu button, or the screen that was just picked.
export function closeMenu(focusOn = document.getElementById('open-menu')) {
  if (!document.body.classList.contains('menu-open')) return;
  document.body.classList.remove('menu-open');
  for (const behind of [main, topBar, bar]) behind.inert = false;
  document.getElementById('open-menu').setAttribute('aria-expanded', 'false');
  focusOn?.focus({ preventScroll: true });
}

export function markPlace(name, view = '', parent = name) {
  const here = address(name, view);
  const spot = topBar.querySelector('.where b');
  if (spot) spot.textContent = side.querySelector(`nav [href="#${parent}"]`)?.textContent ?? (name === 'content' ? 'Content' : '');
  for (const link of [...side.querySelectorAll('nav a, .you'), ...bar.querySelectorAll('a')]) {
    const href = link.getAttribute('href');
    // Inside a shortcut, its parent is marked too.
    if (href === here) link.setAttribute('aria-current', 'page');
    else if (href === `#${parent}`) link.setAttribute('aria-current', 'true');
    else link.removeAttribute('aria-current');
  }
  groups.forEach((update) => update());
}
