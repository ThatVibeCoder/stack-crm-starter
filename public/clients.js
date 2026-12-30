import { button, catchUpAfterSave, closeDialog, current, day, el, handsOff, heading, keepFocus, openDialog, plain, toast, today } from './ui.js';
import { get, getFresh, post } from './server.js';
import { openRecord } from './form.js';
import { readCsv } from './read-csv.js';
import { VIEWS, address, renewalOrder } from './views.js';
import { sheet, viewOf, viewSwitch } from './sheet.js';

let clients = [];
let main, me, shortcut, list;
let searched = '';
let drawn = '';           // what is on screen now, to tell whether anything changed
let asked = 0, newest = 0; // so an earlier answer that arrives late can't replace a later one
let opened = '';           // whose page they went to, so coming back lands on the same row
export const clearSearch = () => { searched = ''; opened = ''; };
// Where "back" goes from a client's page: the list they came from.
export const lastList = () => ({ href: address('clients', shortcut), label: VIEWS.clients[shortcut]?.title ?? VIEWS.clients[shortcut]?.label ?? 'All clients' });

export async function clientsScreen(container, person, view) {
  main = container; me = person; shortcut = view;
  const mine = ++asked;
  const latest = await getFresh('/clients');
  if (main !== container || shortcut !== view) return; // they moved on while this was loading
  if (mine > newest) { newest = mine; clients = latest; }
  list = el('div', { class: 'people' });
  main.replaceChildren(
    top(),
    el('div', { class: 'filters' },
      el('input', { type: 'search', placeholder: 'Search clients', 'aria-label': 'Search clients', value: searched, oninput: (e) => { searched = e.target.value; draw(); } }),
      el('select', { 'aria-label': 'Status', onchange: (e) => { location.hash = address('clients', e.target.value); } },
        [['', 'Every status'], ...Object.entries(VIEWS.clients).map(([key, { label }]) => [key, label])].map(([key, label]) => el('option', { value: key, selected: key === view }, label)))),
    list);
  draw();
  const row = opened && [...list.querySelectorAll('[data-id]')].find((node) => node.dataset.id === opened);
  if (row) { row.scrollIntoView({ block: 'center' }); row.focus({ preventScroll: true }); }
  opened = '';
}

const inView = () => clients.filter(VIEWS.clients[shortcut]?.has ?? (() => true));

function top() {
  const view = VIEWS.clients[shortcut];
  const total = inView().length;
  const isOwner = me.role === 'owner';
  return heading(view ? view.title ?? view.label : 'Clients', `${view?.about ? `${view.about}. ` : ''}${total} ${total === 1 ? 'client' : 'clients'}`,
    viewSwitch(me, 'clients', [['list', 'List', 'rows'], ['table', 'Table', 'table']], redraw), isOwner && button('Import', importDialog), isOwner && button('Export', exportDialog),
    button('Add client', add, 'main'));
}

// Gets the latest without losing the search, the scroll, a click or the row someone is on.
export async function reload() {
  const here = main;
  const mine = ++asked;
  const latest = await getFresh('/clients');
  if (mine < newest || here !== main) return;
  newest = mine;
  clients = latest;
  await handsOff();
  if (here === main && list?.isConnected && drawn !== state(clients)) redraw();
}
const redraw = () => keepFocus(main, () => { main.querySelector('.heading').replaceWith(top()); draw(); });

const add = () => openRecord('clients', {}, { stages: me.stages, onSaved: () => current.refresh() });

// The date counts too: overnight, someone can become late without being changed.
const state = (rows) => today() + JSON.stringify(rows);

function draw() {
  drawn = state(clients);
  const words = plain(searched.trim());
  const people = inView();
  if (shortcut === 'renewing') people.sort(renewalOrder);
  const found = people.filter((client) => plain([client.name, client.business, client.email, client.phone, client.service].join(' ')).includes(words));
  if (!found.length) {
    list.replaceChildren(el('div', { class: 'list' }, el('p', { class: 'empty' }, people.length ? 'No client matches that.' : clients.length ? 'Nobody here right now.' : 'No clients yet. Add the first one.')));
    return;
  }
  if (viewOf(me, 'clients', 'list') === 'table') { list.replaceChildren(table(found)); return; }
  const labels = el('div', { class: 'columns', 'aria-hidden': 'true' },
    el('span', {}, 'Client'), el('span', { class: 'contact' }, 'Contact'), el('span', {}, 'Service'),
    el('span', { class: 'since' }, 'Started'), el('span', {}, 'Renewal'), el('span', {}, 'Status'));
  list.replaceChildren(el('div', { class: 'list' }, labels, found.map((client) => el('a', { class: 'row', 'data-id': client.id, href: address('client', client.id), onclick: () => { opened = client.id; } },
    el('span', { class: 'who' }, el('strong', {}, client.name), client.business && el('span', {}, client.business)),
    el('span', { class: 'contact' }, client.email, client.phone && el('span', {}, client.phone)),
    el('span', { class: 'service' }, client.service),
    el('span', { class: 'since' }, day(client.start_date)),
    el('span', { class: 'renews' }, client.renewal_date && `${client.renewal_date < today() ? 'Was due' : 'Renews'} ${day(client.renewal_date)}`),
    el('span', { class: `status ${client.status.toLowerCase()}` }, client.status)))));
}

function table(found) {
  const go = (client) => el('a', { 'data-id': client.id, href: address('client', client.id), onclick: () => { opened = client.id; } }, client.name);
  const words = (key, label) => ({ key, label, value: (client) => client[key] });
  const date = (key, label) => ({ ...words(key, label), show: (client) => day(client[key]) });
  return sheet('clients', [words('name', 'Name'), words('business', 'Business'),
    { ...words('status', 'Status'), show: (client) => el('span', { class: `status ${client.status.toLowerCase()}` }, client.status) },
    words('service', 'Service'), words('email', 'Email'), words('phone', 'Phone'), date('start_date', 'Started'), date('renewal_date', 'Renewal'),
    words('next_step', 'Next step'), date('next_step_date', 'By')], found, go, redraw);
}

// ---- import ----

function importDialog() {
  const result = el('div', { 'aria-live': 'polite' });
  const file = el('input', { type: 'file', accept: '.csv,text/csv', 'aria-label': 'CSV file', onchange: async () => {
    try { if (file.files[0]) { const { text, older } = readCsv(await file.files[0].arrayBuffer()); await preview(text, older); } } catch (error) { result.replaceChildren(el('p', { class: 'warning' }, error.message)); }
  } });

  async function preview(csv, older) {
    const plan = await post('/import/preview', { csv });
    const words = { new: 'Will be added', repeat: 'Skipped, repeat', problem: 'Skipped, problem' };
    result.replaceChildren(
      el('p', {}, el('strong', {}, `${plan.counts.new} to add`), `, ${plan.counts.repeat} ${plan.counts.repeat === 1 ? 'repeat' : 'repeats'} and ${plan.counts.problem} with a problem. Nothing is saved yet.`),
      older && el('p', { class: 'quiet' }, 'This file uses an older way of saving accents. Check that names like Ren\u00e9e look right below.'),
      plan.ignored.length > 0 && el('p', { class: 'quiet' }, `Columns that won't come in: ${plan.ignored.join(', ')}`),
      el('div', { class: 'preview' }, el('table', {},
        el('thead', {}, el('tr', {}, ['Row', 'Name', 'Email', 'What happens'].map((head) => el('th', {}, head)))),
        el('tbody', {}, plan.rows.map((item) => el('tr', { class: item.result }, el('td', {}, String(item.row)), el('td', {}, item.client.name || 'No name'), el('td', {}, item.client.email || ''),
          el('td', {}, item.problem ? `${words[item.result]}. ${item.problem}` : words[item.result])))))),
      plan.counts.new > 0 && el('div', { class: 'form-end' }, el('span', { class: 'push' }), button(`Add ${plan.counts.new} client${plan.counts.new === 1 ? '' : 's'}`, async () => {
        try {
          const done = await post('/import', { csv, expected: plan.counts.new });
          closeDialog();
          toast(`Added ${done.added} client${done.added === 1 ? '' : 's'}.`);
          await catchUpAfterSave(current.refresh);
        } catch (error) {
          toast(error.message, true);
          if (error.status === 409) await preview(csv, older);
        }
      }, 'main')));
  }

  openDialog('Import clients', el('div', {},
    el('p', {}, 'Choose a spreadsheet saved as CSV. You see what would happen before anything is saved.'),
    el('p', { class: 'quiet' }, 'The first row names the columns: Name, Business, Email, Phone, Website, Service, Status, Start date, Renewal date, Staff notes. ', el('a', { href: 'example-clients.csv', download: 'example-clients.csv' }, 'Get an example file')),
    file, result));
}

// ---- export ----

export function exportDialog() {
  openDialog('Export', el('div', {},
    el('p', {}, 'The full copy includes clients, leads, meetings, plans, tasks, Trash, team, history and Content. Keep it private. It lists media files. Save the originals separately in Settings under Backups.'),
    el('p', {}, 'The spreadsheet has your current clients only, for looking at.'),
    el('div', { class: 'form-end' }, el('span', { class: 'push' }),
      button('Clients spreadsheet', async () => { save(`clients-${today()}.csv`, toCsv(await get('/clients')), 'text/csv'); }),
      button('Full copy', async () => {
        const copy = await post('/export');
        save(`client-board-${today()}.json`, JSON.stringify(copy, null, 1), 'application/json');
        toast(`Saved a copy with ${copy.counts.clients} clients and ${copy.counts.leads} leads, including Trash.`);
      }, 'main'))));
}

function toCsv(rows) {
  const columns = [['name', 'Name'], ['business', 'Business'], ['email', 'Email'], ['phone', 'Phone'], ['website', 'Website'], ['service', 'Service'], ['status', 'Status'], ['start_date', 'Start date'], ['renewal_date', 'Renewal date'], ['staff_notes', 'Staff notes']];
  const cell = (value) => `"${(/^[=+\-@]/.test(value) ? `'${value}` : value).replaceAll('"', '""')}"`;
  return `\uFEFF${[columns.map(([, label]) => label).join(','), ...rows.map((row) => columns.map(([key]) => cell(String(row[key]))).join(','))].join('\r\n')}\r\n`;
}

function save(name, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  el('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
