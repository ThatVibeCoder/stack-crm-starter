// The same meeting and promise buttons on the list, the client page and the lead form.
import { button, catchUpAfterSave, closeDialog, current, day, el, handsOff, heading, keepFocus, keepKeyboard, leaveDialog, openDialog, toast, today } from './ui.js';
import { getFresh, patch, post } from './server.js';
import { address, pageOn } from './views.js';

let main, which, drawn;
let asked = 0, newest = 0;

export async function meetingsScreen(box, me, id) {
  main = box; which = id; drawn = '';
  await reload();
}

export async function reload() {
  const box = main;
  const mine = ++asked;
  const rows = await getFresh('/meetings');
  if (mine < newest || box !== main) return;
  newest = mine;
  await handsOff();
  const state = JSON.stringify(rows);
  if (mine !== newest || box !== main || !box.isConnected || state === drawn) return;
  drawn = state;
  const found = which ? rows.filter((row) => row.id === which) : rows;
  keepFocus(box, () => box.replaceChildren(
    heading('Meetings', which ? el('a', { href: '#meetings' }, 'All meetings') : 'Notes and promises, newest first.',
      !which && button('Add a meeting', () => edit(), 'main')),
    found.length ? cards(found) : el('p', { class: 'empty' }, which ? 'This meeting is no longer here. Check Trash.' : 'Choose “Add a meeting” to save call notes.')));
}

function cards(rows) {
  return el('div', { class: 'list' }, rows.map((row) => {
    const who = !row.client_id ? `Lead: ${row.lead}`
      : pageOn('clients') ? el('a', { href: address('client', row.client_id) }, row.client) : row.client;
    return el('article', { class: 'meeting', 'data-id': row.id },
      el('strong', {}, row.title),
      el('div', { class: 'quiet' }, day(row.meeting_date), ' · ', who),
      row.attendees && el('p', {}, 'With ', row.attendees),
      row.staff_notes && el('p', { class: 'notes' }, row.staff_notes),
      row.promises && el('div', {}, el('strong', {}, 'What was promised'),
        row.promises.split('\n').map((name, index) => promiseLine(row, name, index))),
      button('Edit meeting', () => edit(row)));
  }));
}

function promiseLine(row, name, index) {
  const task = row.tasked.find((item) => item.promise === name);
  const make = () => button('Make task', async () => {
    await post(`/meetings/${row.id}/task`, { version: row.version, index });
    toast('Added to the task list.');
    await catchUpAfterSave(current.refresh);
    keepKeyboard();
  });
  return el('div', { class: 'actions' }, el('span', {}, name),
    task ? el('span', { class: 'quiet' }, task.trashed ? 'Task in Trash' : 'Task added') : make());
}

export function theirMeetings(person, rows) {
  return el('div', {}, button('Add a meeting', () => edit({}, person)),
    rows.length ? cards(rows) : el('p', { class: 'quiet' }, 'No meetings yet.'));
}

// Refresh just the open section, leaving any unsaved changes to the lead alone.
export function leadMeetings(id) {
  const list = el('div');
  let request = 0;
  const section = el('details', { class: 'past lead-meetings', ontoggle: () => section.refresh() }, el('summary', {}, 'Meetings'), list);
  section.refresh = async () => {
    if (!section.open) return;
    const mine = ++request;
    try {
      const rows = await getFresh(`/meetings?lead_id=${id}`);
      await handsOff();
      if (mine === request && section.isConnected) keepFocus(list, () => list.replaceChildren(theirMeetings({ lead_id: id }, rows)));
    } catch (error) { if (mine === request) list.replaceChildren(el('p', {}, error.message)); }
  };
  return section;
}

async function edit(row = {}, person) {
  const isNew = !row.id;
  const choose = isNew && !person;
  const fromLead = document.querySelector('dialog[open] .lead-meetings');
  if (fromLead && !leaveDialog()) return;
  const boxes = {
    title: el('input', { required: true, autocomplete: 'off', maxLength: 120 }),
    meeting_date: el('input', { type: 'date', required: true }),
    attendees: el('input', { autocomplete: 'off' }),
    staff_notes: el('textarea', { rows: 5 }),
    promises: el('textarea', { rows: 3 }),
  };
  for (const [key, box] of Object.entries(boxes)) box.value = row[key] ?? (key === 'meeting_date' ? today() : '');
  if (choose) {
    const [clients, leads] = await getFresh('/clients', '/leads');
    boxes.about = el('select', { required: true }, el('option', { value: '' }, 'Choose someone'),
      [['Clients', 'client_id', clients], ['Leads', 'lead_id', leads]].map(([label, field, rows]) =>
        el('optgroup', { label }, rows.map(({ id, name }) => el('option', { value: `${field}:${id}` }, name)))));
  }
  const read = () => Object.fromEntries(Object.entries(boxes).map(([key, box]) => [key, box.value.trim()]));
  const was = read();
  const changed = () => Object.fromEntries(Object.entries(read()).filter(([key, value]) => value !== was[key]));
  const warning = el('div', { class: 'warning', role: 'alert', hidden: true });
  let base = row;
  function showConflict({ message, current: saved }) {
    const differences = Object.keys(boxes).filter((key) => saved[key] !== base[key]);
    warning.replaceChildren(el('strong', {}, message), el('p', {}, 'What is saved now:'),
      el('ul', {}, differences.map((key) => el('li', { class: 'notes' }, `${labels[key]}: ${saved[key] || 'empty'}`))),
      el('div', { class: 'actions' },
        button('Use the saved version', () => edit({ ...row, ...saved })),
        // Keep comparing the draft with the original boxes, so untouched fields stay as the other person saved them.
        button('Keep mine and save', () => { base = saved; form.requestSubmit(); })));
    warning.hidden = false;
    warning.scrollIntoView({ block: 'nearest' });
    warning.querySelector('button').focus({ preventScroll: true });
  }
  const after = async (message) => {
    if (form.isConnected) closeDialog();
    toast(message);
    await catchUpAfterSave(current.refresh);
    keepKeyboard();
  };
  const submit = el('button', { type: 'submit', class: 'main' }, isNew ? 'Add meeting' : 'Save');
  const labels = { about: 'Client or lead', title: 'Title', meeting_date: 'Date', attendees: 'Who was there', staff_notes: 'Notes', promises: 'What was promised (one per line)' };
  const field = (key, wide = true) => el('label', { class: wide ? 'wide' : '' }, el('span', {}, labels[key]), boxes[key]);
  const form = el('form', { onsubmit: async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    warning.hidden = true;
    try {
      if (isNew) {
        const { about, ...record } = read();
        if (choose) {
          const [key, id] = about.split(':');
          person = { [key]: id };
        }
        await post('/meetings', { ...person, ...record });
      } else await patch(`/meetings/${row.id}`, { version: base.version, changes: changed() });
      await after('Meeting saved.');
    } catch (error) {
      if (error.current && form.isConnected) showConflict(error);
      else toast(error.message, true);
    } finally { submit.disabled = false; }
  } }, warning, el('div', { class: 'grid' },
    choose && field('about'), field('title', false), field('meeting_date', false),
    field('attendees'), field('staff_notes'), field('promises')),
  row.tasked?.length > 0 && el('p', { class: 'quiet' }, 'Keep lines that already have a task. You can rename the task on the task list.'),
  el('div', { class: 'form-end stay' }, !isNew && button('Move to Trash', async () => {
    await post(`/meetings/${row.id}/trash`, { version: base.version });
    await after('Meeting moved to Trash. Its tasks stay on the task list.');
  }, 'danger-text'), el('span', { class: 'push' }), submit));
  openDialog(isNew ? 'Add a meeting' : 'Edit meeting', form, () => Object.keys(changed()).length > 0);
  (boxes.about ?? boxes.title).focus();
}
