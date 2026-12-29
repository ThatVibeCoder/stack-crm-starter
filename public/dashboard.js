// The menu and Dashboard count the same lists. History adds only changes we can open here.
import { button, current, day, el, handsOff, heading, keepFocus, moment, today } from './ui.js';
import { menuLists } from './sidebar.js';
import { address, VIEWS } from './views.js';
import { clearSearch } from './clients.js';
import { openRecord } from './form.js';
import { openTask } from './todo.js';
import { sentence } from './history.js';
import { icon } from './icons.js';

let main, me, drawn;
let asked = 0, newest = 0;

export async function dashboardScreen(container, person) {
  main = container; me = person; drawn = '';
  await reload();
}

export async function reload() {
  const [box, mine] = [main, ++asked];
  const lists = await menuLists('/history');
  await handsOff();
  if (mine < newest || box !== main || !box.isConnected) return;
  newest = mine;
  const now = today() + JSON.stringify([me.stages, ...lists]);
  if (drawn === now) return;
  keepFocus(box, () => draw(...lists));
  drawn = now;
}

const edit = (table, record) => openRecord(table, record, { stages: me.stages, onSaved: current.refresh });
const total = (number, label, symbol, urgent = false) => el('div', { class: urgent && number > 0 ? 'urgent' : '' },
  icon(symbol), el('b', {}, number), el('span', {}, label));

function group(title, link, href, rows, empty, note) {
  return el('section', { class: 'list', 'aria-label': title },
    el('header', {}, el('h2', {}, title), el('a', { href, onclick: href.startsWith('#clients/') ? clearSearch : null }, link)),
    rows.length ? rows : el('p', { class: 'empty' }, empty), note);
}

// Keep each visit to a record distinct for keyboard focus, even if it's also in History.
function row(id, target, title, detail, badge) {
  const inside = [el('span', { class: 'who' }, el('strong', {}, title), el('span', {}, detail)), badge];
  const node = typeof target === 'string' ? el('a', { href: target, class: 'row' }, inside) : button(inside, target, 'row');
  node.dataset.id = id;
  return node;
}

const stepsTitle = 'Lead steps due soon';

function due(date) {
  if (!date) return null;
  if (date > today()) return el('span', { class: 'state' }, day(date));
  return date === today() ? el('span', { class: 'state' }, 'Due today')
    : el('span', { class: 'state late', title: day(date) }, 'Late · ', day(date).split(',')[0]);
}

function progress(count, outOf, color = 'main') {
  const fill = el('div', { class: 'fill' });
  fill.style.width = (outOf ? 100 * count / outOf : 0) + '%';
  fill.style.backgroundColor = 'var(--' + color + ')';
  return el('div', { class: 'track', 'aria-hidden': 'true' }, fill);
}

function pipeline(leads) {
  const stages = me.stages.filter((stage) => stage.kind === 'open');
  const counts = new Map();
  for (const { stage_id } of leads) counts.set(stage_id, (counts.get(stage_id) ?? 0) + 1);
  const count = (stage) => counts.get(stage.id) ?? 0;
  const total = stages.reduce((sum, stage) => sum + count(stage), 0);
  return group('Open leads', 'Leads board', '#leads', [
    el('div', { class: 'breakdown' },
      el('strong', {}, total + ' in play'),
      stages.map((stage) => el('div', { class: 'stage-count' },
        el('span', {}, stage.name), progress(count(stage), total, stage.color), el('b', {}, count(stage))))),
  ]);
}

function monthlyWork({ clients, to_open }) {
  const months = clients.map((client) => client.month).filter((month) => month?.owed && month.kind !== 'paused');
  const owed = months.reduce((sum, month) => sum + month.owed, 0);
  const done = months.reduce((sum, month) => sum + month.done, 0);
  if (!owed && !to_open) return null;
  return el('div', { class: 'plan-progress' },
    owed > 0 && [el('strong', {}, `${done} of ${owed}`), ' monthly tasks done across all clients', progress(done, owed)],
    to_open > 0 && el('div', {}, 'Open ', el('a', { href: '#month' }, 'This month'), ' to start the new months.'));
}

function draw(leads, clients, months, { items: tasks }, { items: history }) {
  const staff = me.role !== 'owner';
  const date = day(today()) + (staff ? ' · Your tasks and clients first' : '');
  const add = () => [button('Add lead', () => edit('leads', {})), button('Add client', () => edit('clients', {})),
    button('Add task', () => openTask({}, current.refresh), 'main')];
  if (!leads.length && !clients.length && !tasks.length) {
    main.replaceChildren(heading('Dashboard', date), el('div', { class: 'panel start' },
      el('h2', {}, 'What needs doing first?'),
      el('p', {}, 'Add a lead with a next step, a client you work with, or a task. When work comes due, you’ll see it here.'),
      el('div', { class: 'actions' }, add())));
    return;
  }

  const mineFirst = (a, b) => staff ? Number(b.is_mine) - Number(a.is_mine) : 0;
  const dueNow = (date) => date && date <= today();
  const open = tasks.filter((task) => task.status !== 'Done');
  const waiting = (task) => task.status === 'Needs a person';
  const attention = open.filter((task) => waiting(task) || dueNow(task.due_date))
    .sort((a, b) => mineFirst(a, b) || waiting(b) - waiting(a) || (a.due_date || '9999').localeCompare(b.due_date || '9999'));
  if (attention.length < 3) {
    attention.push(...open.filter((task) => !waiting(task) && task.due_date > today())
      .sort((a, b) => mineFirst(a, b) || a.due_date.localeCompare(b.due_date)).slice(0, 3 - attention.length));
  }
  const behind = months.clients.filter((client) => client.state === 'behind').sort(mineFirst);
  const mine = new Set(months.clients.filter((client) => client.is_mine).map((client) => client.id));
  const renewing = clients.filter(VIEWS.clients.renewing.has)
    .sort((a, b) => (staff && Number(mine.has(b.id)) - Number(mine.has(a.id))) || a.renewal_date.localeCompare(b.renewal_date));
  const steps = leads.filter(VIEWS.leads.due.has)
    .sort((a, b) => a.next_step_date.localeCompare(b.next_step_date));
  const leadForm = (lead) => () => edit('leads', lead);
  const taskForm = (task) => () => openTask(task, current.refresh);
  const recent = [];
  for (const item of history) {
    const { record_type: type, record_id: id } = item;
    const record = ({ client: clients, lead: leads, 'to-do': tasks })[type]?.find((one) => one.id === id);
    if (!record) continue; // gone, in Trash, or a change without a record we can open
    const target = type === 'client' ? address('client', id) : type === 'lead' ? leadForm(record) : taskForm(record);
    recent.push(row(`change-${item.id}`, target, `${item.actor_name} ${sentence(item)}`, moment(item.created_at)));
    if (recent.length === 3) break;
  }

  main.replaceChildren(heading('Dashboard', date, ...add()),
    el('div', { class: 'totals' },
      total(open.filter((task) => task.due_date && task.due_date < today()).length, 'Overdue tasks', 'clock', true),
      total(open.filter((task) => task.due_date === today()).length, 'Tasks due today', 'todo'),
      total(behind.length, 'Clients behind', 'month', true), total(steps.length, stepsTitle, 'leads')),
    el('div', { class: 'grid' },
      group('Tasks to check', 'Task list', '#todo', attention.slice(0, 3).map((task) =>
        row(task.id, taskForm(task), task.name, waiting(task) ? `Needs ${task.person} · ${task.question}`
          : [task.status, task.person, task.client || task.lead].filter(Boolean).join(' · '), due(task.due_date))),
      'No tasks with a due date or waiting on a person.'),
      group('Clients behind', 'This month', '#month', behind.slice(0, 3).map((client) => {
        const { leftovers, month } = client;
        const why = leftovers.length ? `${leftovers.length} left from earlier months` : `${month.done} of ${month.owed} done`;
        return row(client.id, address('client', client.id), client.name, [why, client.looked_after_by].filter(Boolean).join(' · '),
          el('span', { class: 'state late' }, leftovers.length ? 'Past due' : month.days_left === 1 ? 'Last day' : `${month.days_left} days left`));
      }), 'No clients behind.', monthlyWork(months)),
      group(stepsTitle, 'All leads due', '#leads/due', steps.slice(0, 3).map((lead) =>
        row(lead.id, leadForm(lead), lead.name, lead.next_step || 'Next step', due(lead.next_step_date))), 'No lead steps due soon.'),
      pipeline(leads),
      group('Renewing soon', 'See all', '#clients/renewing', renewing.slice(0, 3).map((client) =>
        row('renew-' + client.id, address('client', client.id), client.name, client.business || client.service || client.status, due(client.renewal_date))),
      'No clients renewing soon.'),
      group('Recent changes', 'History', '#history', recent, 'No recent changes to tasks, clients or leads.')));
}
