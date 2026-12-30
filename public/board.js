// The leads board. A dragged card moves at once, then saves. If the save fails it goes back.
import { ask, button, catchUpAfterSave, current, day, daysTo, el, guardDraft, handsOff, heading, keepFocus, mayDiscard, money, monthDay, toast, today } from './ui.js';
import { guardPage } from './business-form.js';
import { icon } from './icons.js';
import { getFresh, isSaving, newestOf, patch, post } from './server.js';
import { openRecord, sayIfInTrash } from './form.js';
import { sayWhatHappened } from './won.js';
import { VIEWS, inPlay } from './views.js';
import { stageOf } from './stages.js';
import { sheet, viewOf, viewSwitch } from './sheet.js';

let leads = [];
let main, me, view;    // view is the shortcut from the menu, or nothing for everyone
let drag = null;       // the card in the air right now
let adding = null;     // the box for typing a new lead's name at the end of a column
let landed = null;     // the card that was just added or dropped, so it can light up for a moment
const saving = new Set();
let asked = 0, newest = 0; // so an earlier answer that arrives late can't replace a later one
let drawn = '';        // what is on screen now, to tell whether anything changed
const state = () => today() + JSON.stringify([me.stages, leads]);

export async function boardScreen(container, person, shortcut) {
  main = container; me = person; view = VIEWS.leads[shortcut];
  await reload();
}

export async function reload() {
  const here = main;
  const mine = ++asked;
  const latest = await getFresh('/leads');
  if (mine < newest) return;
  newest = mine;
  // A card whose save is still on its way stays where it was put.
  const mineStill = new Map(leads.filter((lead) => saving.has(lead.id)).map((lead) => [lead.id, lead]));
  leads = latest.map((lead) => mineStill.get(lead.id) ?? lead); // kept at once: a drop that happens while we wait must build on it, not be undone by it
  await handsOff();
  if (here !== main) return;
  if (main.querySelector('.board, .sheet, .empty') && drawn === state()) return;
  keepFocus(main, render);
}

function render() {
  if (drag || !main.isConnected || location.hash.slice(1).split('/')[0] !== 'leads') return;
  drawn = state();
  const scroll = main.querySelector('.board, .sheet')?.scrollLeft ?? 0;
  const shown = view ? leads.filter(view.has) : leads;
  const open = shown.filter(inPlay);
  const worth = money(open.reduce((sum, lead) => sum + lead.value, 0));
  const people = `${shown.length} ${shown.length === 1 ? 'lead' : 'leads'}`;
  const board = viewOf(me, 'leads', 'board') === 'table' ? table(shown) : el('div', { class: 'board' }, me.stages.map(column));
  main.replaceChildren(
    heading(view?.label ?? 'Leads', view ? `${view.about}. ${people}, worth ${worth}` : `${people}, ${open.length} in play, worth ${worth}`,
      view && el('a', { class: 'show-all', href: '#leads' }, 'Show all leads'), viewSwitch(me, 'leads', [['board', 'Board', 'columns'], ['table', 'Table', 'table']], () => keepFocus(main, render), stopAdding), button('Add lead', () => edit({}), 'main')), board);
  // A teammate can remove an empty stage while its first name is being typed.
  if (adding && !board.contains(adding.box)) {
    board.before(el('p', {}, 'That stage was removed. Choose another in More details.'), adding.box);
  }
  board.scrollLeft = scroll;
}

// The same leads as rows. Moving one to another stage is in its form, or on the board.
function table(shown) {
  if (!shown.length) return el('p', { class: 'empty' }, leads.length ? 'Nobody here right now.' : 'No leads yet. Add the first one.');
  const place = (lead) => me.stages.findIndex((stage) => stage.id === lead.stage_id);
  const late = (lead) => lead.next_step_date && lead.next_step_date < today() && inPlay(lead);
  const rows = [...shown].sort((a, b) => place(a) - place(b) || a.position - b.position);
  return sheet('leads', [
    { key: 'name', label: 'Name', value: (lead) => lead.name },
    { key: 'stage', label: 'Stage', value: place, show: (lead) => el('span', { class: `stage ${stageOf(lead).color}` }, stageOf(lead).name) },
    { key: 'value', label: 'Value', number: true, value: (lead) => lead.value || '', show: (lead) => lead.value > 0 && money(lead.value) },
    { key: 'source', label: 'Source', value: (lead) => lead.source },
    { key: 'email', label: 'Email', value: (lead) => lead.email },
    { key: 'phone', label: 'Phone', value: (lead) => lead.phone },
    { key: 'next_step', label: 'Next step', value: (lead) => lead.next_step },
    { key: 'by', label: 'By', value: (lead) => lead.next_step_date, show: (lead) => lead.next_step_date && el('span', { class: late(lead) ? 'when late' : 'when' }, `${late(lead) ? 'Was due ' : ''}${day(lead.next_step_date)}`) },
  ], rows, (lead) => el('button', { type: 'button', 'data-id': lead.id, onclick: () => edit(leads.find((other) => other.id === lead.id) ?? lead) }, lead.name), () => keepFocus(main, render));
}

const visible = (stageId) => inStage(stageId).filter((lead) => !view || view.has(lead));
const inStage = (stageId) => leads.filter((lead) => lead.stage_id === stageId).sort((a, b) => a.position - b.position || (a.id < b.id ? -1 : 1));

function column(stage) {
  const cards = visible(stage.id);
  const worth = cards.reduce((sum, lead) => sum + lead.value, 0);
  const open = me.stages.filter((one) => one.kind === 'open');
  const title = el('h2', { class: stage.kind }, el('strong', {}, stage.name), el('span', { class: 'many' }, String(cards.length)),
    worth > 0 && el('span', { class: 'worth', title: `${money(worth)} in ${stage.name}` }, money(worth)));
  // The mark fills up a little more with each stage on the way to won.
  title.style.setProperty('--part', `${Math.round((100 * (open.indexOf(stage) + 1)) / (open.length + 1))}%`);
  return el('section', { class: `column ${stage.color}`, 'data-stage': stage.id, 'aria-label': stage.name }, title,
    el('div', { class: 'cards' }, cards.map(card), !cards.length && el('p', { class: 'empty' }, stage.kind === 'won' ? 'Drop a lead here and it becomes a client.' : 'Nobody here.')),
    // In a shortcut, a new lead may not fit and would vanish as it's added.
    stage.kind === 'open' && !view && (adding?.stage === stage.id ? adding.box
      : el('button', { type: 'button', class: 'add-here', 'data-id': `add-${stage.id}`, 'aria-label': `Add a lead to ${stage.name}`, onclick: () => addTo(stage) }, icon('add'), 'Add a lead')));
}

// Name first, then source and money, then what's next and when. Each keeps its own place, so a column can be scanned.
function card(lead) {
  const node = el('article', { class: `card ${stageOf(lead).kind}`, 'data-id': lead.id, 'aria-busy': String(saving.has(lead.id)) },
    el('button', { type: 'button', class: 'open', onclick: () => edit(leads.find((other) => other.id === lead.id) ?? lead) },
      el('strong', {}, lead.name),
      lead.next_step ? el('span', { class: 'then' }, lead.next_step) : inPlay(lead) && !lead.next_step_date && el('span', { class: 'then none' }, 'No next step'),
      (lead.value > 0 || lead.source || lead.next_step_date) && el('span', { class: 'facts' },
        lead.value > 0 && el('span', { class: 'amount' }, money(lead.value)),
        lead.source && el('span', { class: 'source', title: `From ${lead.source}` }, icon(sourceIcon(lead.source)), el('span', {}, lead.source)),
        lead.next_step_date && due(lead))),
    el('span', { class: 'grip', 'aria-hidden': 'true', title: 'Drag to move' }));
  const age = landed?.id === lead.id ? performance.now() - landed.at : Infinity;
  if (age < LIT) { node.classList.add('landed'); node.style.animationDelay = `-${age}ms`; } // drawn again when the save ends, so carry on from there
  node.addEventListener('pointerdown', (event) => pickUp(event, node, lead));
  return node;
}
const LIT = 900;
const light = (id) => { landed = { id, at: performance.now() }; };

// The full date is in the tip. Late and today say so in words, not only in color.
function due(lead) {
  const date = lead.next_step_date;
  const away = daysTo(date);
  const [look, words] = !inPlay(lead) ? ['', monthDay(date)]
    : away < 0 ? ['late', `Late · ${monthDay(date)}`]
      : away === 0 ? ['now', 'Today'] : away === 1 ? ['', 'Tomorrow'] : ['', monthDay(date)];
  return el('span', { class: `due ${look}`, title: `${look === 'late' ? 'Was due' : 'By'} ${day(date)}` }, icon('calendar'), words);
}

const SOURCES = [[/instagram/i, 'instagram'], [/linked ?in/i, 'linkedin'], [/tik ?tok/i, 'tiktok'], [/you ?tube/i, 'youtube'], [/threads/i, 'threads'], [/google|search|seo/i, 'search'],
  [/refer|friend|word of mouth/i, 'people'], [/form|web/i, 'form'], [/mail|newsletter/i, 'mail'], [/phone|call/i, 'phone']];
const sourceIcon = (source) => SOURCES.find(([words]) => words.test(source))?.[1] ?? 'tag';

// ---- a new lead, right in its column ----
// Type a name and press Enter. The box stays for the next one, and through a refresh.

function addTo(stage) {
  if (!stopAdding()) return;
  let request = crypto.randomUUID();
  const name = el('input', { maxLength: 120, placeholder: 'Their name', autocomplete: 'off', 'aria-label': `Name of the new lead in ${stage.name}` });
  const close = () => { if (!stopAdding()) return; render(); main.querySelector(`[data-stage="${stage.id}"] .add-here`)?.focus({ preventScroll: true }); };
  function details() {
    if (name.readOnly) return;
    const typed = name.value.trim();
    name.value = ''; // hand the draft and its request number to the full form
    close();
    edit({ name: typed, stage_id: stage.id }, request);
  }
  const box = el('form', { class: 'new-card', onkeydown: (event) => { if (event.key === 'Escape') { event.stopPropagation(); close(); } }, onsubmit: async (event) => {
    event.preventDefault();
    const typed = name.value.trim();
    if (!typed || name.readOnly) return;
    if (!me.stages.some(one => one.id === stage.id)) return details();
    name.readOnly = true;
    try {
      const saved = await post('/leads', { name: typed, stage_id: stage.id, request });
      request = crypto.randomUUID();
      name.value = '';
      if (!leads.some((other) => other.id === saved.id)) leads = [...leads, saved];
      light(saved.id);
      keepFocus(main, render);
      if (box.isConnected) box.scrollIntoView({ block: 'nearest' });
      await catchUpAfterSave(current.refresh);
    } catch (error) { toast(error.message, true); } finally { name.readOnly = false; }
  } }, name, el('div', {}, el('button', { type: 'submit' }, 'Add'),
    el('button', { type: 'button', class: 'plain', onclick: details }, 'More details'),
    el('button', { type: 'button', class: 'plain shut', 'aria-label': 'Close', onclick: close }, icon('close'))));
  const dirty = () => name.value.trim() !== '';
  adding = { stage: stage.id, box, name, dirty, letGo: guardDraft(dirty), leave: guardPage(stopAdding) };
  render();
  name.focus({ preventScroll: true });
  box.scrollIntoView({ block: 'nearest' });
}
export const leaveBoard = () => adding?.leave() ?? true;
export function stopAdding() {
  if (!adding) return true;
  if (adding.name.readOnly || (adding.dirty() && !mayDiscard())) {
    adding.name.focus();
    return false;
  }
  adding.letGo();
  adding = null;
  return true;
}

const menuEdge = () => Math.max(0, document.getElementById('side').getBoundingClientRect().right);
const edit = (lead, request) => openRecord('leads', lead, { request, stages: me.stages, onSaved: (saved) => {
  // Show what was just saved right away. Waiting for the refresh would leave the old details one click away.
  if (saved && leads.some((other) => other.id === saved.id)) { leads = leads.map((other) => (other.id === saved.id ? saved : other)); keepFocus(main, render); }
  return current.refresh();
} });

// ---- dragging ----
// With a mouse, grab a card anywhere. With a finger, use the dots, so swiping still scrolls the page.

// Where the bottom bar starts on a phone, or the bottom of the window where there is none.
const bottomBar = () => document.getElementById('bar').getBoundingClientRect().top || innerHeight;

function pickUp(event, node, lead) {
  const byHand = event.pointerType !== 'mouse';
  if (event.button !== 0 || drag || saving.has(lead.id) || isSaving(lead.id) || (byHand && !event.target.closest('.grip'))) return;
  const from = { x: event.clientX, y: event.clientY };
  const box = node.getBoundingClientRect();
  let ghost = null, slot = null, spot = null, frame = 0, last = 0, at = from;

  const move = (e) => {
    if (e.pointerId !== event.pointerId) return;
    at = { x: e.clientX, y: e.clientY };
    if (!ghost) {
      if (Math.hypot(at.x - from.x, at.y - from.y) < 6) return;
      drag = lead.id;
      getSelection()?.removeAllRanges();
      ghost = node.cloneNode(true);
      ghost.classList.add('ghost');
      ghost.classList.remove('landed');
      ghost.style.width = `${box.width}px`;
      slot = el('div', { class: 'slot' });
      slot.style.height = `${box.height}px`;
      node.after(slot);
      node.hidden = true;
      document.body.append(ghost);
      document.body.classList.add('dragging');
      glide();
    }
    ghost.style.transform = `translate(${box.left + at.x - from.x}px, ${box.top + at.y - from.y}px)`;
    place();
  };

  // Shows where the card would land.
  function place() {
    // Over the menu is not a place to drop. Letting go there puts the card back.
    if (at.x < menuEdge()) { spot = null; slot.remove(); document.querySelector('.column.over')?.classList.remove('over'); return; }
    // Columns can be scrolled out of sight behind the menu, so only look where the board shows.
    const { left, right } = main.querySelector('.board').getBoundingClientRect();
    const x = Math.min(Math.max(at.x, left), right - 1);
    const columns = [...document.querySelectorAll('.column')];
    const target = columns.find((c) => { const r = c.getBoundingClientRect(); return x >= r.left - 7 && x < r.right + 7; });
    if (!target) return;
    const others = [...target.querySelectorAll('.card')].filter((other) => other !== node);
    // Behind a phone's bottom bar nothing shows, so the card lands just above it, where the outline can be seen.
    const y = Math.min(at.y, bottomBar() - 1);
    const below = others.find((other) => { const r = other.getBoundingClientRect(); return y < r.top + r.height / 2; });
    spot = { stageId: target.dataset.stage, before: below?.dataset.id ?? null };
    if (below) below.before(slot); else target.querySelector('.cards').append(slot);
    columns.forEach((c) => c.classList.toggle('over', c === target));
  }

  // Near an edge, the board or the page scrolls so you can reach the next column.
  function glide(time) {
    const step = last && time ? Math.min(time - last, 50) * 0.55 : 0;
    last = time ?? 0;
    const board = main.querySelector('.board');
    const edge = 56;
    const { left, right } = board.getBoundingClientRect();
    const sideways = at.x < menuEdge() ? 0 : at.x < left + edge ? -1 : at.x > right - edge ? 1 : 0;
    const upDown = at.y < 90 ? -1 : at.y > Math.min(innerHeight - 100, bottomBar() - 40) ? 1 : 0;
    // On a phone one column fills the screen, so go slowly enough to stop at the next one.
    if (sideways) board.scrollLeft += sideways * step * (byHand ? 0.45 : 1);
    if (upDown) scrollBy(0, upDown * step);
    if (sideways || upDown) place();
    frame = requestAnimationFrame(glide);
  }

  const stop = (e) => {
    if (e.type === 'keydown' ? e.key !== 'Escape' : e.pointerId !== event.pointerId) return;
    for (const type of ['pointermove', 'pointerup', 'pointercancel', 'keydown']) removeEventListener(type, handlers[type]);
    if (!ghost) return;
    cancelAnimationFrame(frame);
    ghost.remove();
    document.body.classList.remove('dragging');
    drag = null;
    // The browser sends a click after a drag. Swallow that one so the card doesn't open.
    const swallow = (click) => { click.preventDefault(); click.stopPropagation(); };
    addEventListener('click', swallow, { capture: true, once: true });
    setTimeout(() => removeEventListener('click', swallow, { capture: true }), 0);
    if (e.type === 'pointerup' && spot) drop(lead, spot); else render();
  };
  const handlers = { pointermove: move, pointerup: stop, pointercancel: stop, keydown: stop };
  for (const [type, run] of Object.entries(handlers)) addEventListener(type, run);
}

async function drop(shown, { stageId, before }) {
  const column = inStage(stageId).filter((other) => other.id !== shown.id);
  const index = before ? column.findIndex((other) => other.id === before) : column.length;
  const neighbors = visible(shown.stage_id);
  const wasNext = neighbors[neighbors.findIndex((other) => other.id === shown.id) + 1]?.id ?? null;
  if (stageId === shown.stage_id && before === wasNext) { render(); return; } // dropped where it started
  const lead = newestOf(shown);
  if (sayIfInTrash(lead)) { render(); return; }

  const low = column[index - 1]?.position ?? (column[index]?.position ?? 1024) - 1024;
  const high = column[index]?.position ?? low + 2048;
  const put = (id, version) => { leads = leads.map((other) => (other.id === id ? version : other)); };
  put(lead.id, { ...lead, stage_id: stageId, position: (low + high) / 2 });
  saving.add(lead.id);
  light(lead.id);
  render();
  const move = (restore_client) => patch(`/leads/${lead.id}`, { version: lead.version, changes: stageId === lead.stage_id ? {} : { stage_id: stageId }, before_id: before, restore_client });
  try {
    const saved = await move();
    put(lead.id, saved);
    // In a shortcut, a card that no longer fits leaves the screen, so say where it went.
    sayWhatHappened(saved, view && !view.has(saved) ? `${saved.name} is in ${stageOf(saved).name} now.` : undefined);
  } catch (error) {
    put(lead.id, lead);
    if (error.clientInTrash && !document.querySelector('dialog[open]')) {
      let found = error.clientInTrash;
      ask(`Link ${lead.name}?`, error.message, 'Restore and link', async (close) => {
        let saved;
        try { saved = await move(found); } catch (again) {
          // Someone changed that client in the meantime. Ask about them as they are now, or stop if they're gone.
          if (again.clientInTrash || again.status !== 409) { found = again.clientInTrash ?? found; throw again; }
          close();
          toast(again.message, true);
          await reload().catch(() => {});
          return;
        }
        close();
        toast(`${saved.name} is in ${stageOf(saved).name} now.`);
        await catchUpAfterSave(current.refresh);
      }, { look: 'main' });
    } else toast(`${lead.name} went back to ${stageOf(lead).name}. ${error.message}`, true);
    // Show what is really saved, in case someone else moved it or the answer got lost on the way.
    reload().catch(() => {});
  } finally {
    saving.delete(lead.id);
    render();
  }
}
