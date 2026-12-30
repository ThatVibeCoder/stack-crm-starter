// What needs attention today, from every list. History adds only changes we can open here.
import { button, current, day, el, handsOff, heading, keepFocus, moment, today } from './ui.js';
import { getFresh } from './server.js';
import { address, VIEWS, renewalOrder, workLeft } from './views.js';
import { clearSearch } from './clients.js';
import { openRecord } from './form.js';
import { openTask } from './todo.js';
import { sentence } from './history.js';
import { perWeek, weekChart } from './chart.js';

let main, me, drawn;
let asked = 0, newest = 0;

export async function dashboardScreen(container, person) {
  main = container; me = person; drawn = '';
  await reload();
}

export async function reload() {
  const [box, mine] = [main, ++asked];
  const lists = await getFresh('/leads', '/clients', '/months', '/to_dos', '/history');
  const months = lists[2];
  if (months.to_open) months.clients = months.clients.map((client) => client.preview ? { ...client, ...client.preview } : client);
  await handsOff();
  if (mine < newest || box !== main || !box.isConnected) return;
  newest = mine;
  const now = today() + JSON.stringify([me.stages, ...lists]);
  if (drawn === now) return;
  keepFocus(box, () => draw(...lists));
  drawn = now;
}

const edit = (table, record) => openRecord(table, record, { stages: me.stages, onSaved: current.refresh });
const total = (number, label, note, urgent = false) => el('div', { class: urgent && number > 0 ? 'urgent' : '' },
  el('span', {}, label), el('b', {}, number), el('small', {}, note));
const figure = (label, value, ...more) => el('div', {}, el('span', {}, label), el('strong', {}, value), more);
const many = (number, one, more = one + 's') => `${number} ${number === 1 ? one : more}`;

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
  return group('Open leads', total + ' in play', '#leads', [
    el('div', { class: 'breakdown' },
      stages.map((stage) => el('div', { class: 'stage-count' },
        el('span', {}, stage.name), progress(count(stage), total, stage.color), el('b', {}, count(stage))))),
  ]);
}

function monthlyWork({ clients, to_open }) {
  const months = clients.map((client) => client.month).filter((month) => month?.owed && month.kind !== 'paused');
  const owed = months.reduce((sum, month) => sum + month.owed, 0);
  const done = months.reduce((sum, month) => sum + month.done, 0);
  return el('div', { class: 'plan-progress' }, el('span', {}, 'Monthly tasks done'),
    el('strong', {}, owed ? `${done} of ${owed}` : 'None due'), owed > 0 && progress(done, owed),
    to_open > 0 && el('small', {}, 'Open ', el('a', { href: '#month' }, 'This month'), ' to start the new months.'));
}

// The last 12 weeks, from the day each lead was added and the day each client started.
function activity(newLeads, newClients) {
  const some = [...newLeads, ...newClients].some(Boolean);
  return el('section', { class: 'list activity', 'aria-label': 'New leads and clients' },
    el('header', {}, el('h2', {}, 'New leads and clients'), el('span', {}, 'Last 12 weeks')),
    some ? weekChart([{ label: 'New leads', counts: newLeads }, { label: 'New clients', counts: newClients }], today())
      : el('p', { class: 'quiet' }, 'No new leads or clients in the last 12 weeks.'));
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
  const renewing = clients.filter(VIEWS.clients.renewing.has).sort(renewalOrder);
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

  const late = open.filter((task) => task.due_date && task.due_date < today());
  const now = open.filter((task) => task.due_date === today());
  const asking = open.filter(waiting).length;
  const lateSteps = steps.filter((lead) => lead.next_step_date < today()).length;
  const working = months.clients.filter((client) => client.month).length;
  const oldest = late.map((task) => task.due_date).sort()[0];
  const added = (record) => new Date(record.created_at).toLocaleDateString('en-CA');
  const newLeads = perWeek(leads.map(added), today());
  const newClients = perWeek(clients.map((client) => client.start_date).filter(Boolean), today());
  const active = clients.filter((client) => client.status === 'Active').length;

  main.replaceChildren(heading('Dashboard', date, ...add()),
    el('div', { class: 'totals' },
      total(late.length, 'Overdue tasks', oldest ? 'Oldest was due ' + day(oldest).split(',')[0] : 'Nothing is late', true),
      total(now.length, 'Tasks due today', asking ? `${many(asking, 'task')} waiting on a person` : `${many(open.length, 'open task')} in all`),
      total(behind.length, 'Clients behind', working ? `Of ${working} with work this month` : 'No work planned this month', true),
      total(steps.length, stepsTitle, lateSteps ? `${lateSteps} already late` : 'None are late', lateSteps > 0)),
    el('div', { class: 'grid wide-first' }, activity(newLeads, newClients), pipeline(leads)),
    el('section', { class: 'list figures', 'aria-label': 'Clients now' },
      el('header', {}, el('h2', {}, 'Clients now'), el('a', { href: '#clients', onclick: clearSearch }, 'All clients')),
      el('div', {}, figure('Active clients', active), monthlyWork(months), figure('Renewing soon', renewing.length),
        figure('Started in 12 weeks', newClients.reduce((sum, count) => sum + count, 0)))),
    el('div', { class: 'grid' },
      group('Tasks to check', 'Task list', '#todo', attention.slice(0, 3).map((task) =>
        row(task.id, taskForm(task), task.name, waiting(task) ? `Needs ${task.person} · ${task.question}`
          : [task.status, task.person, task.client || task.lead].filter(Boolean).join(' · '), due(task.due_date))),
      'No tasks with a due date or waiting on a person.'),
      group('Clients behind', 'This month', '#month', behind.slice(0, 3).map((client) => {
        const { leftovers, month } = client;
        const why = leftovers.length ? workLeft(client) : `${month.done} of ${month.owed} done`;
        return row(client.id, address('client', client.id), client.name, [why, client.looked_after_by].filter(Boolean).join(' · '),
          el('span', { class: 'state late' }, leftovers.length ? 'Past due' : month.days_left === 1 ? 'Last day' : `${month.days_left} days left`));
      }), 'No clients behind.'),
      group(stepsTitle, 'All leads due', '#leads/due', steps.slice(0, 3).map((lead) =>
        row(lead.id, leadForm(lead), lead.name, lead.next_step || 'Next step', due(lead.next_step_date))), 'No lead steps due soon.'),
      group('Renewing soon', 'See all', '#clients/renewing', renewing.slice(0, 3).map((client) =>
        row('renew-' + client.id, address('client', client.id), client.name, client.business || client.service || client.status, due(client.renewal_date))),
      'No clients renewing soon.'),
      group('Recent changes', 'History', '#history', recent, 'No recent changes to tasks, clients or leads.')));
}
