// The task list: anything that needs doing, by a person or an agent. What a client's plan owes each month is month.js, not this.
import { button, catchUpAfterSave, closeDialog, day, el, handsOff, heading, keepFocus, keepKeyboard, leaveDialog, openDialog, toast, today } from './ui.js';
import { getFresh, patch, post } from './server.js';
import { VIEWS, address } from './views.js';

// The order on the page: who is waiting on a person comes first.
const ORDER = ['Needs a person', 'New', 'To do', 'Agent on it', 'On hold', 'Done'];
const PRIORITIES = ['High', 'Normal', 'Low'];
const first = (a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || (a.due_date || '9999').localeCompare(b.due_date || '9999')
  || PRIORITIES.indexOf(a.priority) - PRIORITIES.indexOf(b.priority) || a.created_at.localeCompare(b.created_at);

let main, view, owner;
let asked = 0, newest = 0; // so an earlier answer that arrives late can't replace a later one
let drawn = '';

export async function todoScreen(container, me, which) {
  main = container; view = which; owner = me.role === 'owner'; drawn = '';
  await reload();
}

export async function reload() {
  const [box, mine] = [main, ++asked];
  const found = await getFresh('/to_dos');
  if (mine < newest || box !== main) return;
  newest = mine;
  await handsOff();
  const now = today() + JSON.stringify(found);
  if (box !== main || !main.isConnected || drawn === now) return;
  drawn = now;
  keepFocus(main, () => draw(found));
}

function draw({ items, my_id: me }) {
  const only = VIEWS.todo[view];
  const add = button('Add task', () => openTask({ person_id: only ? me : '' }, reload), 'main');
  const open = items.filter((task) => task.status !== 'Done' && (!only || only.has(task)));
  const done = only ? [] : items.filter((task) => task.status === 'Done');
  main.replaceChildren(...[
    heading(only?.label ?? 'Task list', only ? 'What you have to do. Your whole team can see it.' : ["Anything that needs doing, by a person or an agent. What a client's plan owes each month is under ", el('a', { href: '#month' }, 'This month'), '.'], !only && owner && button('New client setup', editSetup), add),
    only && el('p', {}, el('a', { href: address('todo', '') }, 'Show every task')),
    open.length ? taskRows(open, reload) : el('p', { class: 'empty' }, only ? 'Nothing for you right now.' : 'No tasks yet. Add the first one, or tell your agent what you want done.'),
    done.length > 0 && el('h2', { class: 'part' }, 'Done lately'),
    done.length > 0 && taskRows(done.sort((a, b) => b.done_on.localeCompare(a.done_on)), reload)].filter(Boolean));
}

const LOOKS = { 'Needs a person': 'late', Done: 'good' };
function whoHasIt(task) {
  if (task.status === 'Agent on it') return `${task.agent}'s on it`;
  if (task.status === 'Needs a person') return `Needs ${task.person}`;
  if (task.status === 'Done') return `Done ${day(task.done_on)} by ${task.done_by}`;
  return [task.status, task.person].filter(Boolean).join(': ');
}
const about = (task) => (task.client ? `Client: ${task.client}` : task.lead ? `Lead: ${task.lead}` : '');
const dueWords = (task) => (!task.due_date || task.status === 'Done' ? '' : task.due_date < today() ? `Was due ${day(task.due_date)}` : task.due_date === today() ? 'Due today' : `Due ${day(task.due_date)}`);

// `run` is what catches up after a save. Without it the rows can only be read.
export function taskRows(tasks, run) {
  return el('div', { class: 'list todo-list' }, [...tasks].sort(first).map((task) => {
    const late = task.due_date && task.due_date < today() && task.status !== 'Done';
    const inside = [el('span', { class: 'who' }, el('strong', {}, task.name), task.question && el('span', { class: 'asks' }, task.question),
      el('span', {}, [about(task), task.priority !== 'Normal' && `${task.priority} priority`].filter(Boolean).join(' · '), dueWords(task) && el('span', { class: late ? 'when late' : 'when' }, `${about(task) || task.priority !== 'Normal' ? ' · ' : ''}${dueWords(task)}`))),
    el('span', { class: `state ${LOOKS[task.status] ?? ''}` }, whoHasIt(task))];
    return run ? el('button', { type: 'button', class: 'row still', 'data-id': task.id, onclick: () => openTask(task, run) }, inside) : el('div', { class: 'row still' }, inside);
  }));
}

// The add and edit form. `start` is a task, or what a new one starts with.
export async function openTask(start, onSaved) {
  const [people, clients, leads] = await getFresh('/people', '/clients', '/leads');
  const isNew = !start.id;
  let base = start; // what this form started from
  const boxes = {
    name: el('input', { required: true, autocomplete: 'off' }),
    person_id: el('select', {}, el('option', { value: '' }, 'Nobody yet'), people.map(({ id, name }) => el('option', { value: id }, name)),
      start.person_id && !people.some(({ id }) => id === start.person_id) && el('option', { value: start.person_id }, `${start.person} (not on the team any more)`)),
    // New, To do and the two an agent sets follow from who has it. A person only picks between these.
    status: el('select', {}, ['Agent on it', 'Needs a person'].includes(start.status) && el('option', { value: '' }, whoHasIt(start)), ['Open', 'On hold', 'Done'].map((one) => el('option', {}, one))),
    due_date: el('input', { type: 'date' }),
    priority: el('select', {}, PRIORITIES.map((one) => el('option', {}, one))),
    about: el('select', { disabled: Boolean(start.meeting_id) }, el('option', { value: '' }, 'Nobody'), [['Clients', 'client', clients], ['Leads', 'lead', leads]].map(([label, kind, rows]) => el('optgroup', { label }, rows.map(({ id, name }) => el('option', { value: `${kind}:${id}` }, name))))),
    staff_notes: el('textarea', { rows: 6 }),
  };
  const valuesOf = (task) => ({ name: task.name ?? '', person_id: task.person_id ?? '', due_date: task.due_date ?? '', priority: task.priority ?? 'Normal', staff_notes: task.staff_notes ?? '',
    status: ['On hold', 'Done'].includes(task.status) ? task.status : ['Agent on it', 'Needs a person'].includes(task.status) ? '' : 'Open',
    about: task.client_id ? `client:${task.client_id}` : task.lead_id ? `lead:${task.lead_id}` : '' });
  for (const [key, value] of Object.entries(valuesOf(start))) boxes[key].value = value;
  const read = () => Object.fromEntries(Object.entries(boxes).map(([key, box]) => [key, box.value.trim()]));
  const was = read();
  const changes = () => {
    const { about: link, ...rest } = Object.fromEntries(Object.entries(read()).filter(([key, value]) => (isNew ? value !== '' : value !== was[key])));
    if (link === undefined) return rest;
    const [kind, id] = link.split(':');
    return { ...rest, client_id: kind === 'client' ? id : '', lead_id: kind === 'lead' ? id : '' };
  };
  const warning = el('div', { class: 'warning', role: 'alert', hidden: true });
  const after = async (message) => { if (form.isConnected) closeDialog(); toast(message); await catchUpAfterSave(onSaved); keepKeyboard(); };
  // Keeping mine writes over the saved notes, so nobody can do that before the saved ones were on screen.
  let seen = start.staff_notes ?? '';
  const replaces = (saved, known) => 'staff_notes' in changes() && saved.staff_notes !== known && saved.staff_notes !== boxes.staff_notes.value.trim();
  function showConflict(message, saved) {
    const notes = (label, text) => [el('p', {}, label), el('p', { class: 'notes' }, text || 'empty')];
    const clash = replaces(saved, start.staff_notes);
    if (clash) seen = saved.staff_notes;
    warning.replaceChildren(el('strong', {}, message), el('p', {}, `It is now: ${saved.status}.`),
      ...clash ? [...notes('The saved notes:', saved.staff_notes), ...notes('Your notes:', boxes.staff_notes.value.trim()), el('p', {}, 'If you keep yours, the saved notes are replaced. To keep a line from them, copy it into yours first.')] : [],
      el('div', { class: 'actions' },
        button('Close, and show the saved one', async () => { closeDialog(); await onSaved(); }),
        button('Keep mine and save', () => { base = saved; return save(); }))); // only sends the boxes this person changed
    warning.hidden = false;
    warning.scrollIntoView({ block: 'nearest' });
  }
  async function save() {
    warning.hidden = true;
    // They may have typed notes after the message that someone else changed this.
    if (!isNew && replaces(base, seen)) { showConflict('Someone else changed the notes too. Nothing was overwritten.', base); return; }
    try { await (isNew ? post('/to_dos', changes()) : patch(`/to_dos/${start.id}`, { version: base.version, changes: changes() })); } catch (error) {
      if (!error.current || !form.isConnected) throw error;
      showConflict(error.message, error.current);
      return;
    }
    await after('Saved.');
  }
  const submit = el('button', { type: 'submit', class: 'main' }, isNew ? 'Add task' : 'Save');
  const box = (label, key, wide) => el('label', { class: wide ? 'wide' : '' }, el('span', {}, label), boxes[key]);
  const form = el('form', { novalidate: true, onsubmit: async (event) => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    submit.disabled = true;
    try { await save(); } catch (error) { toast(error.message, true); } finally { submit.disabled = false; }
  } }, warning, start.meeting_id && el('p', {}, el('a', { href: address('meetings', start.meeting_id), onclick: (event) => {
    if (!event.metaKey && !event.ctrlKey && !leaveDialog()) event.preventDefault();
  } }, 'Open the meeting')), start.question && el('p', { class: 'made-up' }, `An agent asks ${start.person}: ${start.question} To answer, write it in the notes, then set Who has it to Nobody yet. An agent can take it from there.`),
  el('div', { class: 'grid' }, box('What needs doing', 'name', true), box('Who has it', 'person_id'), box('Status', 'status'), box('Due', 'due_date'), box('Priority', 'priority'), box('Which client or lead is it for?', 'about', true), box('Staff notes', 'staff_notes', true)),
  el('div', { class: 'form-end stay' }, !isNew && button('Move to Trash', async () => {
    await post(`/to_dos/${start.id}/trash`, { version: base.version });
    await after(`${start.name} is in Trash. You can restore it there.`);
  }, 'danger-text'), el('span', { class: 'push' }), submit));
  openDialog(isNew ? 'New task' : 'Task', form, () => JSON.stringify(read()) !== JSON.stringify(was));
}

async function editSetup() {
  const { steps, version } = await getFresh('/setup');
  const list = el('textarea', { rows: 8, value: steps });
  const save = button('Save', async () => {
    await patch('/setup', { version, steps: list.value });
    if (list.isConnected) closeDialog();
    toast('Saved for new clients.');
    keepKeyboard();
  }, 'main');
  openDialog('New client setup', el('div', {},
    el('p', {}, 'When winning a lead makes a new client, these tasks go on the task list. Leave this blank to turn them off. Existing tasks stay as they are.'),
    el('label', {}, 'Setup steps (one per line)', list), el('div', { class: 'form-end' }, save)), () => list.value !== steps);
  list.focus();
}
