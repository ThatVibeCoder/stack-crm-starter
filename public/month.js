// This month: what each client is owed, how much of it is done, and who is behind. The server works out who is behind
// (src/months.js), so this page only shows it.
import { button, catchUpAfterSave, closeDialog, current, el, face, handsOff, heading, keepKeyboard, openDialog, toast, today } from './ui.js';
import { getFresh, isSaving, newestOf, patch, post } from './server.js';
import { openRecord } from './form.js';
import { plansDialog } from './plans.js';
import { address, pageOn } from './views.js';
import { icon } from './icons.js';

let main, me;
let clients = [], plans = [];
let order = [];            // hold rows still while someone ticks things off
let opened = new Set();    // whose tasks are showing
let removed = new Map();   // tasks just taken off, by id, so they can be put back
let ticking = new Map();   // boxes just changed, by id, so a refresh that lands before the save can't flip them back
let drawn = '';
let asked = 0, newest = 0; // so an earlier answer that arrives late can't replace a later one

export async function monthScreen(container, person) {
  main = container; me = person; order = []; opened = new Set(); removed = new Map(); ticking = new Map(); drawn = '';
  await reload();
}

export async function reload() {
  const box = main;
  const mine = ++asked;
  let [found, every] = await getFresh('/months', '/plans');
  if (found.to_open) { // a new month has begun for someone since anyone last looked
    await post('/months/open');
    found = await getFresh('/months');
  }
  if (mine < newest || box !== main) return;
  newest = mine;
  clients = found.clients; plans = every;
  for (const id of ticking.keys()) if (!isSaving(id)) ticking.delete(id);
  // Back on the list, whoever put it there, so there is nothing left to undo.
  for (const { month, leftovers } of clients) for (const { id } of [...month?.tasks ?? [], ...leftovers]) removed.delete(id);
  await handsOff();
  if (box !== main || !main.isConnected || drawn === state()) return;
  const on = document.activeElement;
  const had = main.contains(on);
  draw();
  if (had) (document.getElementById(on.id) ?? document.getElementById('main')).focus({ preventScroll: true });
}

// What needs someone comes first. The server's order (src/months.js) already follows this.
const GROUPS = [['Needs help', ['behind']], ['On the way', ['under pace', 'on pace', 'part month', 'not opened']], ['All done', ['all done']], ['Not active now', ['paused', 'not started', 'not set up', 'ended']]];

// Keep the row order while tasks are open. If a status changes, start a new heading
// right there. Closing the last row puts everyone back in the server's order.
function groups(rows) {
  const sections = [];
  for (const client of rows) {
    const group = GROUPS.find(([, states]) => states.includes(client.state)) ?? GROUPS.at(-1);
    if (sections.at(-1)?.group !== group) sections.push({ group, theirs: [] });
    sections.at(-1).theirs.push(client);
  }
  return sections;
}

// The date counts too: overnight, everyone is a day further on.
const state = () => today() + JSON.stringify([clients, plans]);
const show = () => { const on = document.activeElement?.id; draw(); if (on) document.getElementById(on)?.focus({ preventScroll: true }); };

function draw() {
  drawn = state();
  const isOwner = me.role === 'owner';
  const behind = clients.filter((client) => client.state === 'behind').length;
  const about = !clients.length || !plans.length ? '' : !behind ? 'Nobody is behind' : behind === 1 ? '1 client is behind' : `${behind} clients are behind`;
  const ids = clients.map(client => client.id);
  order = opened.size ? [...order.filter(id => ids.includes(id)), ...ids.filter(id => !order.includes(id))] : ids;
  const inOrder = [...clients].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  const mine = isOwner ? [] : inOrder.filter((client) => client.is_mine);
  const rest = inOrder.filter((client) => !mine.includes(client));
  const list = (some) => el('div', { class: 'list' },
    el('div', { class: 'columns', 'aria-hidden': 'true' }, ['Client', 'Left to do', 'Done', 'Time left', 'Looked after by', 'Status'].map((title) => el('span', {}, title))),
    groups(some).flatMap(({ group, theirs }) => {
      const left = theirs.reduce((sum, client) => sum + leftFor(client), 0);
      return [el('h3', { class: `group-name ${group[1][0].replace(' ', '-')}` }, group[0], left > 0 && el('span', {}, `${plural(left, 'task')} left`)),
        ...theirs.flatMap((client) => [row(client), opened.has(client.id) && inside(client)])];
    }));
  const summary = [about && `${about}. `, "What each client's plan owes."];
  if (pageOn('todo')) summary.push(' Anything else is on the ', el('a', { href: '#todo' }, 'Task list'), '.');
  main.replaceChildren(
    heading('This month', summary, isOwner && plans.length > 0 && button('Plans', openPlans)),
    ...!plans.length ? [el('div', { class: 'panel start' }, el('h2', {}, 'Start with a plan'),
      el('p', {}, 'A plan is what you do for a client each month, like 5 blogs and 3 Google posts. Put a client on one, and their tasks show up here every month.'),
      isOwner ? button('Make a plan', () => plansDialog([], again, true), 'main') : el('p', { class: 'quiet' }, 'The owner makes the plans.'))]
      : !clients.length ? [el('p', { class: 'empty' }, 'No clients yet. Add one, and put them on a plan.')]
        : [mine.length > 0 && el('h2', { class: 'whose' }, 'Your clients'), mine.length > 0 && list(mine), mine.length > 0 && rest.length > 0 && el('h2', { class: 'whose' }, "Everyone else's"), rest.length > 0 && list(rest),
          el('div', { class: 'key' }, el('span', { class: 'done' }, 'Done'), el('span', { class: 'by-now' }, 'Would be done by now at an even pace'), el('span', {}, 'Still to come'),
            el('p', {}, 'Behind means work is overdue from an earlier full month, or planned work is under pace in the last seven days of a full month. A part month has no pace target, but earlier overdue work still counts.'))].filter(Boolean));
}

const again = () => reload();
const openPlans = () => plansDialog(plans, again);
const short = (date) => new Date(`${date}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const plural = (count, one) => `${count} ${one}${count === 1 ? '' : 's'}`;

function look(client) {
  if (client.state === 'under pace') return ['', `${client.month.under} under pace`];
  if (client.state === 'not started') return ['', `Starts ${short(client.start_date)}`];
  if (client.state === 'not opened') return ['', 'Starts tomorrow']; // someone further east has already started it
  if (client.state === 'not set up') return ['', client.plan ? 'No start date' : 'No plan yet'];
  return { behind: ['late', 'Behind'], 'all done': ['good', 'All done'] }[client.state] ?? ['', client.state[0].toUpperCase() + client.state.slice(1)];
}

const counts = ({ month }) => month && month.kind !== 'paused' && month.kind !== 'not recorded';
const leftFor = (client) => (counts(client) ? client.month.owed - client.month.done : 0) + client.leftovers.length;

function row(client) {
  const { month, leftovers } = client;
  const [color, words] = look(client);
  const open = opened.has(client.id);
  const planWords = month && client.plan && month.plan_name !== client.plan ? `${month.plan_name}, then ${client.plan} from next month` : month?.plan_name ?? client.plan;
  const owes = counts(client);
  const kinds = owes ? month.by_kind.filter(({ owed, done }) => owed > done) : [];
  return el('div', { class: `their-month ${color} ${client.state.replaceAll(' ', '-')}` },
    el('div', { class: 'name' },
      el('button', { type: 'button', id: `open-${client.id}`, 'aria-expanded': String(open), onclick: () => { if (open) opened.delete(client.id); else opened.add(client.id); show(); } }, client.name),
      el('span', {}, planWords || 'Not on a plan')),
    el('div', { class: 'to-go' },
      leftovers.length > 0 && el('span', { class: 'overdue' }, el('b', {}, String(leftovers.length)), ' overdue'),
      kinds.map(({ item, owed, done }) => el('span', {}, el('b', {}, String(owed - done)), ` ${item || 'Added'}`)),
      owes && month.owed > 0 && !leftFor(client) && el('em', {}, 'Nothing left'),
      client.not_recorded > 0 && el('em', {}, `${plural(client.not_recorded, 'month')} not recorded`)),
    el('div', { class: 'work' }, owes && (month.owed ? [pieces(client), el('span', { class: 'count' }, el('strong', {}, String(month.done)), ` of ${month.owed} done`)] : el('span', { class: 'count' }, 'Nothing owed'))),
    el('div', { class: 'when-in', title: month ? `${short(month.starts_on)} to ${short(month.ends_on)}` : null }, month && [
      el('span', { class: owes && month.days_left <= 7 && leftFor(client) ? 'day soon' : 'day' }, client.state === 'paused' ? 'Paused' : month.days_left === 1 ? 'Last day' : `${month.days_left} days left`),
      el('span', {}, month.is_last ? el('b', { class: 'last' }, 'Final month') : `Month ${month.number}${month.of ? ` of ${month.of}` : ''}`, `, ends ${short(month.ends_on)}`)]),
    el('div', { class: 'who-looks' }, client.needs_someone ? [el('b', { class: 'last' }, 'Pick someone new'), ' ', el('span', {}, `${client.looked_after_by} is off the team`)]
      : client.looked_after_by ? [face(client.looked_after_by), el('i', {}, 'Looked after by '), client.looked_after_by] : el('span', { class: 'nobody' }, 'Nobody yet')),
    el('span', { class: `state ${color}` }, words));
}

// One piece for each task: done, would be done by now, still to come. Too many to count at a glance become one smooth bar.
function pieces({ month, state }) {
  const { owed, done } = month;
  const now = month.kind === 'full' ? Math.max(done, month.even_pace) : done;
  if (owed <= 40) return el('div', { class: `pieces ${state === 'behind' ? 'late' : ''}`, 'aria-hidden': 'true' }, Array.from({ length: owed }, (_, i) => el('i', { class: i < done ? 'done' : i < now ? 'by-now' : '' })));
  const [did, should] = [el('i', { class: 'done' }), el('i', { class: 'by-now' })];
  did.style.flexGrow = done; should.style.flexGrow = now - done;
  const rest = el('i', {});
  rest.style.flexGrow = owed - now;
  return el('div', { class: `pieces smooth ${state === 'behind' ? 'late' : ''}`, 'aria-hidden': 'true' }, done > 0 && did, now > done && should, owed > now && rest);
}

// ---- one client's tasks ----

function inside(client) {
  const { month, leftovers } = client;
  const takesWork = month && month.kind !== 'paused' && month.kind !== 'not recorded';
  const goneFrom = (id) => [...removed.values()].filter((task) => task.month_id === id);
  const oldGone = [...removed.values()].filter((task) => task.client_id === client.id && task.month_id !== month?.id);
  const old = [...leftovers, ...oldGone];
  return el('div', { class: 'tasks', role: 'group', 'aria-label': `${client.name}'s tasks` },
    takesWork && el('h3', {}, 'This month'),
    takesWork && el('div', { class: 'kinds' }, byKind(inPlace([...month.tasks, ...goneFrom(month.id)])).map(([item, tasks]) => {
      const kept = tasks.filter((task) => !removed.has(task.id));
      return el('section', {}, el('h4', {}, item || 'Added', el('span', {}, `${kept.filter((task) => task.done_on).length} of ${kept.length}`)), el('ul', {}, tasks.map((task) => line(client, task))));
    })),
    old.length > 0 && el('h3', {}, 'From an earlier month'),
    old.length > 0 && el('ul', {}, old.map((task) => line(client, task))),
    !takesWork && !old.length && el('p', { class: 'quiet' }, client.state === 'paused' ? 'Nothing is owed while they are paused.'
      : client.state === 'not opened' ? 'Their next month starts tomorrow.' : client.state === 'not started' ? 'Their tasks show up here on their first day.'
        : client.state === 'ended' ? `Their last day was ${short(client.end_date)}.` : client.plan ? 'Add the date they started, and their tasks show up here.' : 'Put them on a plan, and their tasks show up here.'),
    el('div', { class: 'actions' },
      takesWork && button('Add tasks', () => addDialog(client)),
      button('Plan and dates', () => openRecord('clients', client, { stages: me.stages, stale: true, title: client.name, just: ['plan_id', 'looked_after_by', 'start_date', 'renewal_date', 'end_date', 'status'], onSaved: () => current.refresh() })),
      pageOn('clients') && el('a', { href: address('client', client.id) }, 'Open their page')));
}
const byKind = (tasks) => [...new Set(tasks.map((task) => task.item ?? ''))].map((item) => [item, tasks.filter((task) => (task.item ?? '') === item)]);
const inPlace = (tasks) => tasks.sort((a, b) => a.position - b.position || (a.id < b.id ? -1 : 1));

function line(client, task) {
  if (removed.has(task.id)) {
    return el('li', { class: 'gone' }, el('span', {}, `${task.name} was removed.`), idButton(`undo-${task.id}`, 'Undo', async () => {
      const last = removed.get(task.id);
      try {
        await patch(`/tasks/${task.id}`, { version: last.version, changes: { removed: false } });
      } catch (error) {
        // Put back already, by someone else or by us with the answer lost? Then it worked. If not, show what is really saved.
        if (error.current?.removed !== 0) {
          if (error.current) removed.set(task.id, { ...last, version: error.current.version });
          if (error.gone) removed.delete(task.id);
          putRight(error);
        }
      }
      removed.delete(task.id);
      await catchUpAfterSave(redrawn);
      document.getElementById(`task-${task.id}`)?.focus({ preventScroll: true });
    }, `Put back ${task.name}`));
  }
  const box = el('input', { type: 'checkbox', id: `task-${task.id}`, checked: ticking.get(task.id) ?? Boolean(task.done_on), onchange: () => tick(task, box) });
  const about = task.starts_on ? `${short(task.starts_on)} to ${short(task.ends_on)}` : task.done_on && `${task.done_by}, ${short(task.done_on)}`;
  return el('li', { class: box.checked ? 'ticked' : '' }, el('label', {}, box, el('span', {}, task.name, about && el('span', { class: 'quiet' }, ` · ${about}`))),
    idButton(`remove-${task.id}`, icon('close'), async () => {
      if (isSaving(task.id)) return;
      const saved = await patch(`/tasks/${task.id}`, { version: newestOf(task).version, changes: { removed: true } }).catch(putRight);
      removed.set(task.id, { ...task, version: saved.version, client_id: client.id });
      await catchUpAfterSave(redrawn);
      document.getElementById(`undo-${task.id}`)?.focus({ preventScroll: true });
    }, `Remove ${task.name}`));
}
function idButton(id, label, run, says) {
  const node = button(label, run, 'plain');
  node.id = id;
  node.setAttribute('aria-label', says);
  node.title = says;
  return node;
}

// The box changes at once, then saves. If the save fails it goes back.
async function tick(task, box) {
  const done = box.checked;
  if (isSaving(task.id)) { box.checked = !done; return; }
  ticking.set(task.id, done);
  try {
    await patch(`/tasks/${task.id}`, { version: newestOf(task).version, changes: { done } });
  } catch (error) {
    ticking.delete(task.id);
    (document.getElementById(box.id) ?? box).checked = !done; // a refresh may have drawn a new box
    toast(`${task.name} didn't save. ${error.message}`, true);
    redrawn().catch(() => {}); // someone else may have changed it, so show what is really saved
    return;
  }
  await catchUpAfterSave(redrawn);
}
// Even if the list comes back the same, the boxes on screen may not match it.
const redrawn = () => { drawn = ''; return current.refresh(); };
const putRight = (error) => { redrawn().catch(() => {}); throw error; };

// Each month's list keeps one id until it is added. So after a lost answer, trying again can't add it twice, even from a new box.
const pastes = new Map();

function addDialog(client) {
  const text = el('textarea', { id: 'new-tasks', rows: 8, placeholder: 'Fix the contact form\nNew photos for the home page', oninput: () => check() });
  // Without the dots, numbers and empty boxes a pasted list may have in front, or invisible characters.
  const tidy = (name) => name.replace(/^(?:[\s\p{Cf}]|(?:[-*\u2022]|\d+[.)]|\[[ x]?\])(?=\s|$))+|[\s\p{Cf}]+$/giu, '');
  const lines = () => text.value.split('\n').map((name, i) => ({ name: tidy(name), number: i + 1 })).filter(({ name }) => /[\p{L}\p{N}]/u.test(name));
  const names = () => lines().map(({ name }) => name);
  const seen = el('div', { 'aria-live': 'polite' });
  const add = button('Add tasks', async () => {
    const { id } = client.month;
    if (!pastes.has(id)) pastes.set(id, crypto.randomUUID());
    const { added } = await post(`/months/${id}/tasks`, { paste: pastes.get(id), names: names() }).catch(putRight);
    pastes.delete(id);
    if (form.isConnected) closeDialog();
    toast(`Added ${plural(added, 'task')} for ${client.name}.`);
    await catchUpAfterSave(redrawn);
    keepKeyboard();
  }, 'main');
  function check() {
    const list = names();
    add.textContent = list.length ? `Add ${plural(list.length, 'task')}` : 'Add tasks';
    const long = lines().find(({ name }) => name.length > 200);
    const room = 500 - client.month.owed;
    const wrong = long ? `Line ${long.number} is too long: "${long.name.slice(0, 40)}...". A task can have 200 characters at most.`
      : list.length > room && `That is ${plural(list.length, 'task')}, and there is room for ${room}. A month can hold 500 at most.`;
    add.disabled = !list.length || Boolean(wrong);
    seen.replaceChildren(...wrong ? [el('p', { class: 'problem' }, wrong)] : list.length ? [el('p', { class: 'quiet' }, 'These will be added:'), el('ul', { class: 'will-add' }, list.map((name) => el('li', {}, name)))] : []);
  }
  const form = el('div', {}, el('label', { for: 'new-tasks' }, 'One task on each line. You can paste a list.'), text, seen,
    el('p', { class: 'quiet' }, 'They are for this month only. To change what they get every month, change their plan.'),
    el('div', { class: 'form-end stay' }, el('span', { class: 'push' }), add));
  check();
  openDialog(`Add tasks for ${client.name}`, form, () => names().length > 0);
  text.focus();
}
