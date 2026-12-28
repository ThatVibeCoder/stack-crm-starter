// One client's page: what's next, their details, their leads and their history.
import { button, day, el, handsOff, heading, keepFocus, money, today } from './ui.js';
import { get, getFresh } from './server.js';
import { openRecord } from './form.js';
import { historyList } from './history.js';
import { lastList } from './clients.js';
import { stageOf } from './stages.js';

let main, me, id;
let client, leads, trashed;
let past;                  // the history on screen, kept through a redraw so it doesn't jump
let drawn = '';
let asked = 0, newest = 0; // so an earlier answer that arrives late can't replace a later one

export async function clientScreen(container, person, which) {
  main = container; me = person; id = which; past = null; drawn = '';
  await reload();
}

export async function reload() {
  const here = main;
  const mine = ++asked;
  const [clients, everyLead] = await Promise.all([getFresh('/clients'), getFresh('/leads')]);
  const found = clients.find((other) => other.id === id);
  const inTrash = found ? null : (await get('/trash')).items.find((item) => item.type === 'clients' && item.id === id);
  if (mine < newest || here !== main) return;
  newest = mine;
  client = found; trashed = inTrash;
  leads = everyLead.filter((lead) => lead.client_id === id);
  await handsOff();
  if (here !== main || !main.isConnected || drawn === state()) return;
  const older = past;
  keepFocus(main, draw);
  if (!client || !older) return;
  // Something changed, so the history has a new line. Swap it in once it has loaded.
  const fresh = historyList({ type: 'client', id });
  if (await fresh.loaded && here === main && past === older) { past = fresh; older.replaceWith(fresh); }
}

const state = () => today() + JSON.stringify([client, leads, trashed]);

const editClient = () => openRecord('clients', client, { stages: me.stages, onSaved: (saved) => {
  if (location.hash !== `#client/${id}`) return undefined; // they moved on while the form was open
  if (!saved) { location.hash = lastList().href; return undefined; }
  if (saved.id === id) { client = saved; keepFocus(main, draw); }
  return again();
} });
const editLead = (lead) => openRecord('leads', leads.find((other) => other.id === lead.id) ?? lead, { stages: me.stages, onSaved: (saved) => {
  if (location.hash !== `#client/${id}`) return undefined;
  if (saved) { leads = leads.map((other) => (other.id === saved.id ? saved : other)); keepFocus(main, draw); }
  return again();
} });
// What was just saved is already on screen. Still ask, because the history has a new line.
const again = () => { drawn = ''; return reload(); };

function draw() {
  drawn = state();
  const back = lastList();
  const backLink = el('a', { class: 'back', href: back.href }, back.label);
  if (!client) {
    past = null;
    main.replaceChildren(backLink, trashed
      ? heading(`${trashed.name} is in Trash`, 'Restore them there to open their page again.', el('a', { href: '#trash' }, 'Open Trash'))
      : heading('No client here', 'They may have been deleted for good, or the link is wrong.'));
    return;
  }
  past ??= historyList({ type: 'client', id });
  main.replaceChildren(backLink,
    heading(client.name, [el('span', { class: `status ${client.status.toLowerCase()}` }, client.status), client.business && ` · ${client.business}`], button('Edit', editClient, 'main')),
    panel("What's next", next(), 'next-up'),
    el('div', { class: 'halves' }, el('div', {}, panel('Details', details()), panel('Staff notes', client.staff_notes ? el('p', { class: 'notes' }, client.staff_notes) : nothing('No notes yet.'))),
      el('div', {}, panel('Leads', theirLeads()), panel('History', past))));
}

const panel = (title, content, look = '') => el('section', { class: `panel ${look}`, 'aria-label': title }, el('h2', {}, title), content);
const nothing = (text) => el('p', { class: 'quiet' }, text);

// The next steps from their leads, soonest first, then their renewal. A date that has passed says so.
function next() {
  const several = leads.length > 1;
  const steps = leads.filter((lead) => stageOf(lead).kind !== 'lost' && (lead.next_step || lead.next_step_date))
    .sort((a, b) => (a.next_step_date || '9999').localeCompare(b.next_step_date || '9999') || a.name.localeCompare(b.name))
    .map((lead) => ({ what: lead.next_step || 'Next step', date: lead.next_step_date, by: 'By', from: (several || lead.name !== client.name) && lead.name }));
  if (client.renewal_date) steps.push({ what: 'Renewal', date: client.renewal_date, by: 'On' });
  if (!steps.length) return nothing('Nothing planned.');
  return el('ol', {}, steps.map(({ what, date, by, from }) => el('li', {},
    el('span', { class: 'who' }, el('strong', {}, what), from && el('span', {}, `Lead: ${from}`)),
    el('span', { class: date && date < today() ? 'when late' : 'when' }, !date ? 'No date' : date < today() ? `Was due ${day(date)}` : date === today() ? 'Today' : `${by} ${day(date)}`))));
}

function details() {
  const rows = [
    ['Email', client.email && el('a', { href: `mailto:${encodeURIComponent(client.email).replace('%40', '@')}` }, client.email)],
    ['Phone', client.phone && phone(client.phone)], ['Website', client.website && website(client.website)],
    ['Service', client.service], ['Started', day(client.start_date)],
  ].filter(([, value]) => value);
  return rows.length ? el('dl', {}, rows.map(([label, value]) => el('div', {}, el('dt', {}, label), el('dd', {}, value)))) : nothing('Nothing filled in yet. Choose Edit to add it.');
}
function phone(text) {
  const number = text.replace(/[^\d+]/g, '');
  return number.length > 2 ? el('a', { href: `tel:${number}` }, text) : text;
}
// Only a real web address becomes a link. Anything else that was typed stays as text.
function website(text) {
  try {
    const url = new URL(/^https?:/i.test(text) ? text : `https://${text}`);
    if (url.hostname.includes('.') && !/\s/.test(text) && !url.username) return el('a', { href: url.href, target: '_blank', rel: 'noopener noreferrer' }, text);
  } catch { /* not an address */ }
  return text;
}

function theirLeads() {
  if (!leads.length) return nothing('No leads yet. A lead shows here once it is won.');
  const order = (lead) => me.stages.indexOf(lead.stage);
  return el('div', { class: 'their-leads' }, [...leads].sort((a, b) => order(a) - order(b) || a.position - b.position).map((lead) => {
    const { name, color } = stageOf(lead);
    return el('button', { type: 'button', 'data-id': lead.id, onclick: () => editLead(lead) },
      el('strong', {}, lead.name), el('span', { class: `stage ${color}` }, name), el('span', { class: 'worth' }, money(lead.value)));
  }));
}
