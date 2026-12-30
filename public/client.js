// One client's page: what's next, their details, their leads and their history.
import { ask, button, catchUpAfterSave, closeDialog, current, day, el, handsOff, heading, keepFocus, keepKeyboard, money, toast, today } from './ui.js';
import { get, getFresh, isSaving, newestOf, patch } from './server.js';
import { openRecord, sayIfInTrash, whenSaved } from './form.js';
import { historyList } from './history.js';
import { theirMeetings } from './meetings.js';
import { openTask, taskRows } from './todo.js';
import { lastList } from './clients.js';
import { stageOf } from './stages.js';
import { pageOn } from './views.js';

let main, me, id;
let client, leads, tasks, meetings, trashed;
let past;                  // the history on screen, kept through a redraw so it doesn't jump
let pastAsked = 0, pastShown = 0;
let drawn = '';
let asked = 0, newest = 0; // so an earlier answer that arrives late can't replace a later one

export async function clientScreen(container, person, which) {
  main = container; me = person; id = which; past = null; drawn = '';
  await reload();
}

export async function reload() {
  const box = main;
  const mine = ++asked;
  const [clients, everyLead, { items }, calls] = await getFresh('/clients', '/leads', '/to_dos', `/meetings?client_id=${id}`);
  const found = clients.find((other) => other.id === id);
  const inTrash = found ? null : (await get('/trash')).items.find((item) => item.type === 'clients' && item.id === id);
  if (mine < newest || box !== main) return;
  newest = mine;
  client = found; trashed = inTrash; meetings = calls;
  leads = everyLead.filter((lead) => lead.client_id === id);
  tasks = items.filter((task) => task.status !== 'Done' && (task.client_id === id || leads.some((lead) => lead.id === task.lead_id)));
  await handsOff();
  if (box !== main || !main.isConnected || mine !== newest) return;
  const older = past;
  if (drawn !== state()) keepFocus(main, draw);
  if (!client || !older) return;
  // History can change even when the record itself stayed the same.
  const turn = ++pastAsked;
  let fresh, loaded;
  do { // again if they asked for older lines while this was loading, or the press would be undone
    fresh = theirHistory(past.wanted);
    loaded = await fresh.loaded;
    if (box !== main || !past || turn < pastShown) return;
  } while (loaded && past.wanted > fresh.wanted);
  if (!loaded) { drawn = ''; return; } // keep the one on screen, and try again next time
  pastShown = turn;
  const before = past;
  past = fresh;
  keepFocus(main, () => before.replaceWith(fresh));
}

const state = () => today() + JSON.stringify([me.stages, client, leads, tasks, meetings, trashed]);

// They may have pressed Back, or gone to another client, while a form was open or saving.
const here = (which) => main.isConnected && id === which;

const editClient = (focus, which = id) => openRecord('clients', client, { focus, stages: me.stages, onSaved: (saved) => {
  if (!here(which)) return current.refresh();
  if (!saved) { location.hash = lastList().href; return undefined; }
  client = saved;
  keepFocus(main, draw);
  return again();
} });
const editLead = (lead, only = {}, which = id) => openRecord('leads', leads.find((other) => other.id === lead.id) ?? lead, { stages: me.stages, ...only, onSaved: (saved) => {
  if (!here(which)) return current.refresh();
  if (saved) { leads = leads.map((other) => (other.id === saved.id ? saved : other)); keepFocus(main, draw); }
  return again();
} });
const planStep = (lead) => editLead(lead, { just: ['next_step', 'next_step_date'], title: `Next step for ${lead.name}`, say: (saved, before) => {
  if (!saved.next_step && !saved.next_step_date) return before.next_step || before.next_step_date ? 'The step was taken off.' : 'Nothing was planned, because both boxes were empty.';
  return stageOf(saved).kind === 'lost' ? `Saved, but ${saved.name} is in ${stageOf(saved).name} now, so the step doesn't show here.` : 'Saved.';
} });
const finish = (lead) => {
  const check = (latest) => {
    if (latest.next_step || latest.next_step_date) askDone(latest);
    else { closeDialog(); toast('That step is already off this page.'); }
  };
  if (isSaving(lead.id)) whenSaved('leads', lead, check);
  else if (!sayIfInTrash(newestOf(lead))) check(newestOf(lead));
};
const askDone = (lead, which = id) => ask('Is this done?', `"${stepName(lead)}" comes off this page. The history keeps it.`, 'Mark as done', async (close) => {
  let saved;
  // Uses the version they were looking at, so it can never finish a newer step they haven't seen.
  const clear = (version) => patch(`/leads/${lead.id}`, { version, changes: { next_step: '', next_step_date: '' } });
  // If the lead changed but the step didn't, such as when its card was moved, it is still the step they mean.
  const sameStep = (now) => now && now.next_step === lead.next_step && now.next_step_date === lead.next_step_date;
  try { saved = await clear(lead.version).catch((error) => { if (sameStep(error.current)) return clear(error.current.version); throw error; }); } catch (error) {
    close();
    (here(which) ? again() : current.refresh()).catch(() => {});
    throw error;
  }
  close();
  toast('Done.');
  if (here(which)) {
    leads = leads.map((other) => (other.id === saved.id ? saved : other));
    keepFocus(main, draw);
    keepKeyboard();
  }
  await catchUpAfterSave(here(which) ? again : current.refresh);
}, { look: 'main' });
const stepName = (lead) => lead.next_step || 'Next step';
const theirHistory = (size) => historyList([{ type: 'client', id }, ...leads.map((lead) => ({ type: 'lead', id: lead.id }))], size);
// What was just saved is already on screen. Still ask, because the history has a new line.
const again = () => { drawn = ''; return reload(); };

function draw() {
  drawn = state();
  const back = lastList();
  const backLink = el('a', { class: 'back', href: back.href }, back.label);
  if (!client) {
    past = null;
    main.replaceChildren(backLink, trashed
      ? heading(`${trashed.name} is in Trash`, pageOn('trash') ? 'Restore them there to open their page again.' : 'Turn Trash back on to restore them.', pageOn('trash') && el('a', { href: '#trash' }, 'Open Trash'))
      : heading('No client here', 'They may have been deleted for good, or the link is wrong.'));
    return;
  }
  past ??= theirHistory();
  main.replaceChildren(backLink,
    heading(client.name, [el('span', { class: `status ${client.status.toLowerCase()}` }, client.status), client.business && ` · ${client.business}`], button('Edit', () => editClient(), 'main')),
    el('div', { class: 'client-panels' },
      el('div', {}, panel("What's next", next(), 'next-up'), panel('Tasks', theirTasks(), 'their-tasks'),
        panel('Meetings', theirMeetings({ client_id: id }, meetings))),
      el('div', {}, panel('Details', details()), panel('Staff notes', client.staff_notes ? el('p', { class: 'notes' }, client.staff_notes) : nothing('No notes yet.'))),
      el('div', {}, panel('Leads', theirLeads()), panel('History', past))));
}

const panel = (title, content, look = '') => el('section', { class: `panel ${look}`, 'aria-label': title }, el('h2', {}, title), content);
const nothing = (text) => el('p', { class: 'quiet' }, text);

// The next steps from their leads, soonest first, then their renewal. A date that has passed says so.
function next() {
  const several = leads.length > 1;
  // The lead still being worked on comes before a finished one, for planning a step.
  const current = leads.filter((lead) => stageOf(lead).kind !== 'lost').sort((a, b) => (stageOf(a).kind === 'won') - (stageOf(b).kind === 'won'));
  const steps = current.filter((lead) => lead.next_step || lead.next_step_date)
    .sort((a, b) => (a.next_step_date || '9999').localeCompare(b.next_step_date || '9999') || a.name.localeCompare(b.name));
  const when = (date, by) => el('span', { class: date && date < today() ? 'when late' : 'when' }, !date ? 'No date' : date < today() ? `Was due ${day(date)}` : date === today() ? 'Today' : `${by} ${day(date)}`);
  return el('div', {},
    !steps.length && !client.renewal_date && nothing('Nothing planned.'),
    el('ol', {}, steps.map((lead) => el('li', { 'data-id': `step-${lead.id}` },
      el('div', { class: 'step' }, el('strong', {}, stepName(lead)), when(lead.next_step_date, 'By'), (several || lead.name !== client.name) && el('span', { class: 'when' }, `Lead: ${lead.name}`)),
      el('div', { class: 'actions' }, button('Change', () => planStep(lead)), button('Done', () => finish(lead))))),
      client.renewal_date && el('li', {}, el('div', { class: 'step' }, el('strong', {}, 'Renewal'), when(client.renewal_date, 'On')))),
    !client.plan_id && !client.looked_after_by && current.some((lead) => stageOf(lead).kind === 'won') &&
      button('Choose plan and person', () => editClient('plan_id')),
    !steps.length && current.length > 0 && button('Plan a next step', () => planStep(current[0])),
    !current.length && el('p', { class: 'quiet why' }, 'A next step is planned on a lead, and this client has none open or won.'));
}

function details() {
  const rows = [
    ['Email', client.email && el('a', { href: `mailto:${encodeURIComponent(client.email).replace('%40', '@')}` }, client.email)],
    ['Phone', client.phone && phone(client.phone)], ['Website', client.website && website(client.website)],
    ['Service', client.service], ['Started', day(client.start_date)], ['Ends', day(client.end_date)],
  ].filter(([, value]) => value);
  return rows.length ? el('dl', {}, rows.map(([label, value]) => el('div', {}, el('dt', {}, label), el('dd', {}, value)))) : nothing('Nothing filled in yet. Choose Edit to add it.');
}
function phone(text) {
  const number = text.split(/[a-z#,;]/i)[0].replace(/[^\d+]/g, ''); // leaves out an extension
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

// From the task list. Their plan's work for the month is on This month.
function theirTasks(which = id) {
  const after = () => (here(which) ? again() : current.refresh());
  return el('div', {}, tasks.length ? taskRows(tasks, after) : nothing(pageOn('month') ? "Nothing open on the task list. Their plan's work is under This month." : 'No open tasks.'),
    button('Add a task', () => openTask({ client_id: id }, after)));
}

function theirLeads() {
  if (!leads.length) return nothing('No leads yet. A lead shows here once it is won.');
  const order = (lead) => stageOf(lead).position;
  return el('div', { class: 'their-leads' }, [...leads].sort((a, b) => order(a) - order(b) || a.position - b.position).map((lead) => {
    const { name, color } = stageOf(lead);
    return el('button', { type: 'button', 'data-id': lead.id, onclick: () => editLead(lead) },
      el('strong', {}, lead.name), el('span', { class: `stage ${color}` }, name), el('span', { class: 'worth' }, money(lead.value)));
  }));
}
