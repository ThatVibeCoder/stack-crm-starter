// The add and edit form for clients and leads, including what happens when two people edit at once.
import { button, catchUpAfterSave, closeDialog, current, day, el, handsOff, keepFocus, keepKeyboard, leaveDialog, money, openDialog, toast, today } from './ui.js';
import { get, getFresh, isSaving, newestOf, patch, post, saved as savesDone } from './server.js';
import { guardPage } from './business-form.js';
import { historyList } from './history.js';
import { sayWhatHappened } from './won.js';
import { address, pageOn, savedMessage } from './views.js';
import { leadMeetings } from './meetings.js';
import { taskRows } from './todo.js';
import { stageList, stageOf } from './stages.js';

const CLIENT_FIELDS = [
  ['name', 'Name', 'text', { required: true }], ['business', 'Business'],
  ['email', 'Email', 'email'], ['phone', 'Phone', 'tel'],
  ['website', 'Website'], ['service', 'Service'],
  ['status', 'Status', 'select', { options: ['Active', 'Paused', 'Past'] }], ['start_date', 'Start date', 'date'],
  ['renewal_date', 'Renewal date', 'date'], ['end_date', 'End date', 'date'],
  ['plan_id', 'Plan', 'select', { options: [], none: 'No plan', from: '/plans' }], ['looked_after_by', 'Who looks after them', 'select', { options: [], none: 'Nobody yet', from: '/people' }],
  ['staff_notes', 'Staff notes', 'textarea', { wide: true }],
];

// Choices that live on the server. The form opens at once, and these fill in a moment later.
async function fillChoices(select, { none, from }, now) {
  const put = (rows, words) => select.replaceChildren(el('option', { value: '' }, none), ...rows.map(({ id, name }) => el('option', { value: id }, name)),
    ...now && !rows.some(({ id }) => id === now) ? [el('option', { value: now }, words)] : []);
  const keep = (redraw) => { const { value } = select; redraw(); select.value = value; };
  put([], 'Opening...');
  select.value = now;
  try {
    const rows = await get(from);
    // A plan that isn't offered any more, or someone who left, stays only for whoever has it now.
    keep(() => put(rows.filter((row) => row.active !== 0 || row.id === now), 'Not on the team any more'));
  } catch { keep(() => put([], "Couldn't load the list")); }
}
// A new lead can't start as won: winning it is what makes the client.
const stageChoices = (stages, isNew) => stages.filter((stage) => !isNew || stage.kind !== 'won').map(({ id, name }) => [id, name]);
const LEAD_FIELDS = (stages, isNew) => [
  ['name', 'Name', 'text', { required: true }], ['email', 'Email', 'email'],
  ['stage_id', 'Stage', 'select', { options: stageChoices(stages, isNew) }], ['value', 'Value in dollars', 'number'],
  ['source', 'Where they came from'], ['next_step_date', 'Next step date', 'date'],
  ['next_step', 'Next step', 'text', { wide: true }], ['staff_notes', 'Staff notes', 'textarea', { wide: true }],
];

// Gets the latest of one lead or client once our own saves of it have ended, however long that takes. Opening the
// old one would blame "someone else" for what this person just did. Closing the box while it waits means no.
export async function whenSaved(table, record, run) {
  const note = el('p', { class: 'quiet', role: 'status' }, `Opening ${record.name}...`);
  openDialog(record.name, note);
  const waiting = () => note.isConnected && document.getElementById('dialog').open;
  try {
    await savesDone(record.id);
    const latest = (await get(`/${table}`)).find((other) => other.id === record.id);
    if (!waiting()) return;
    if (latest) {
      run(latest);
      // How that save went may have been said while this waited. Opening the form must not hide it.
      const message = document.getElementById('toast');
      if (!message.hidden) document.getElementById('dialog').append(message);
    } else { closeDialog(); toast(`${record.name} isn't here any more. They may be in Trash.`, true); }
  } catch (error) { if (waiting()) { closeDialog(); toast(error.message, true); } }
}

// For one we moved to Trash ourselves, still on screen until the list arrives.
export function sayIfInTrash(record) {
  if (record.deleted_at) toast(`${record.name} is in Trash. You can restore it there.`);
  return Boolean(record.deleted_at);
}

// `stale`: the record may be older than the last save.
export function openRecord(table, record, { stale, ...options }) {
  if (record.id && (stale || isSaving(record.id))) whenSaved(table, record, (latest) => openForm(table, latest, options));
  else if (!sayIfInTrash(newestOf(record))) openForm(table, newestOf(record), options);
}

// `just` asks for a few of the boxes, in that order, such as only the next step and its date.
function openForm(table, record, { request: addRequest, stages, onSaved, just, title, focus, say = (saved) => savedMessage(table, saved) }) {
  const one = table === 'clients' ? 'client' : 'lead';
  const isNew = !record.id;
  const requestId = isNew ? addRequest ?? crypto.randomUUID() : null;
  const every = table === 'clients' ? CLIENT_FIELDS : LEAD_FIELDS(stages, isNew);
  const fields = just ? just.map((key) => every.find(([name]) => name === key)) : every;
  let base = record; // what this form started from
  const warning = el('div', { class: 'warning', role: 'alert', hidden: true });
  const inputs = {};

  const grid = el('div', { class: 'grid' }, fields.map(([key, label, type = 'text', options = {}]) => {
    const props = { id: `field-${key}`, name: key, required: options.required, autocomplete: 'off' };
    if (type === 'select') inputs[key] = el('select', props, options.options.map((choice) => { const [value, words] = [choice].flat(); return el('option', { value }, words ?? value); }));
    else if (type === 'textarea') inputs[key] = el('textarea', { ...props, rows: 4 });
    else inputs[key] = el('input', { ...props, type, min: type === 'number' ? 0 : null, step: type === 'number' ? '0.01' : null });
    if (options.from) { fillChoices(inputs[key], options, record[key] ?? ''); return el('label', {}, el('span', {}, label), inputs[key]); }
    inputs[key].value = record[key] ?? (key === 'value' ? 0 : key === 'status' ? 'Active' : key === 'stage_id' ? stages.find((stage) => stage.kind === 'open').id : '');
    return el('label', { class: options.wide ? 'wide' : '' }, el('span', {}, label), inputs[key]);
  }));

  const typed = (key) => (key === 'value' ? Number(inputs[key].value || 0) : inputs[key].value.trim());
  const start = Object.fromEntries(fields.map(([key]) => [key, typed(key)]));
  if (addRequest) start.name = ''; // a name brought over from the board is still unsaved
  const changes = () => Object.fromEntries(fields.map(([key]) => [key, typed(key)]).filter(([key, value]) => value !== start[key]));

  // The owner can change the stages while this form is open. The choices follow, and everything typed stays. If the picked
  // stage is gone, the box is left empty for them to pick: never chosen for them.
  function followStages() {
    stages = stageList();
    const select = inputs.stage_id;
    const untouched = select.value === start.stage_id;
    const choices = stageChoices(stages, isNew);
    // Nothing matched when the form opened: the lead is in a stage this screen hadn't heard of yet.
    const picked = select.selectedIndex === -1 ? record.stage_id : select.value;
    const gone = !choices.some(([id]) => id === picked);
    const next = gone ? [['', 'That stage was removed. Pick another'], ...choices] : choices;
    select.required = gone;
    if (JSON.stringify(next) === JSON.stringify([...select.options].map((option) => [option.value, option.text]))) return;
    select.replaceChildren(...next.map(([value, words]) => el('option', { value }, words)));
    select.value = gone ? '' : picked;
    if (untouched) start.stage_id = select.value;
  }

  // If they closed this form and opened another while it was saving, leave the other one alone.
  const close = () => { if (form.isConnected) closeDialog(); };

  // These take a month out of the count, and changing it back doesn't bring that month back. So each one asks first.
  let sure = false;
  const STOPS = "This month will stop counting, so it can't show as behind, even if you change this back.";
  // The month they are in, if it still counts and has work left.
  const unfinished = async () => {
    const month = (await get('/months')).clients.find((client) => client.id === record.id)?.month;
    return month?.kind === 'full' && month.done < month.owed && month;
  };
  const left = (month) => `They have ${month.owed - month.done} of ${month.owed} tasks left this month.`;
  async function question() {
    if (table !== 'clients' || isNew || !record.plan_id || base.status === 'Past' || sure) return undefined;
    const { status, end_date: end } = changes();
    const back = (key) => () => { inputs[key].value = base[key]; inputs[key].focus(); };
    if (end && end < today()) return [`Did ${record.name} end on ${day(end)}?`, `That day has already passed. ${STOPS.replace('This month', 'The month it falls in')}`, 'Yes, save it', 'Change the date', back('end_date')];
    if (status === 'Paused' && base.status === 'Active') return [`Pause ${record.name}?`, `${STOPS} Months after it owe nothing until they are active again.`, 'Pause them', 'Keep them active', back('status')];
    const month = status === 'Past' && await unfinished();
    if (month) return [`Mark ${record.name} as past?`, `${left(month)} ${STOPS}`, 'Mark them as past', `Keep them ${base.status.toLowerCase()}`, back('status')];
    return undefined;
  }
  function askFirst([title, words, yes, no, onNo], onYes) {
    warning.replaceChildren(el('strong', {}, title), el('p', {}, words), el('div', { class: 'actions' },
      button(yes, async () => { sure = true; try { await onYes(); } finally { sure = false; } }), button(no, () => { warning.hidden = true; onNo(); })));
    warning.hidden = false;
    warning.scrollIntoView({ block: 'nearest' });
    warning.querySelector('button').focus({ preventScroll: true });
  }
  async function toTrash() {
    if (table === 'clients' && record.plan_id && !sure) {
      const month = await unfinished();
      if (month) {
        askFirst([`Move ${record.name} to Trash?`, `${left(month)} ${STOPS.replace('change this back', 'restore them')}`, 'Move them to Trash', 'Keep them', () => submit.focus()], toTrash);
        return;
      }
    }
    await post(`/${table}/${record.id}/trash`, { version: base.version });
    close();
    toast(`${record.name} is in Trash. You can restore it there.`);
    await catchUpAfterSave(() => onSaved(null));
    keepKeyboard();
  }

  // Keep this choice separate from approval to pause a plan or end it in the past.
  let keepEndFor = '', movedEndFor = '';
  // A proposed move can outlive a refused save. It belongs only to that renewal.
  inputs.end_date?.addEventListener('input', () => { movedEndFor = ''; });
  inputs.renewal_date?.addEventListener('input', () => {
    if (movedEndFor && typed('renewal_date') !== movedEndFor) {
      inputs.end_date.value = start.end_date;
      movedEndFor = '';
    }
  });
  function checkRenewal() {
    const renewal = changes().renewal_date;
    if (isNew || !renewal || !inputs.end_date || !base.end_date || base.end_date !== base.renewal_date ||
        renewal <= base.end_date || typed('end_date') !== base.end_date || keepEndFor === renewal) return false;
    const end = base.end_date;
    const decide = (move) => {
      if (typed('renewal_date') !== renewal || typed('end_date') !== end) { warning.hidden = true; return; }
      if (move) { movedEndFor = renewal; inputs.end_date.value = renewal; }
      else keepEndFor = renewal;
      form.requestSubmit();
    };
    warning.replaceChildren(el('strong', {}, 'Move the end date too?'),
      el('p', {}, `Service ends ${day(end)}. The new renewal is ${day(renewal)}.`),
      el('div', { class: 'actions' }, button('Keep the end date', () => decide(false)), button('Move the end date', () => decide(true))));
    warning.hidden = false;
    warning.scrollIntoView({ block: 'nearest' });
    warning.querySelector('button').focus({ preventScroll: true });
    return true;
  }
  async function save(retry = true, restoreClient) {
    warning.hidden = true;
    if (checkRenewal()) return;
    const asks = await question();
    if (asks) { askFirst(asks, save); return; }
    const before = base;
    try {
      const saved = isNew
        ? await post(`/${table}`, { request: requestId, ...Object.fromEntries(fields.map(([key]) => [key, typed(key)])) })
        : await patch(`/${table}/${record.id}`, { version: base.version, changes: changes(), restore_client: restoreClient });
      close();
      sayWhatHappened(saved, say(saved, before));
      await catchUpAfterSave(() => onSaved(saved));
    } catch (error) {
      if (error.clientInTrash && form.closest('dialog[open]')) {
        // The question is about this stage and this email. Change either and it no longer applies.
        const about = () => JSON.stringify([typed('stage_id'), typed('email')]);
        const asked = about();
        for (const key of ['stage_id', 'email']) inputs[key].addEventListener('input', () => { if (warning.contains(yes)) warning.hidden = true; }, { once: true });
        askFirst(['This client is in Trash', error.message, 'Restore and link', 'Keep editing', () => inputs.email.focus()],
          () => about() === asked && form.reportValidity() && save(true, error.clientInTrash));
        const yes = warning.querySelector('button');
        return;
      }
      // It may be the stage that was refused, so get the choices as they are now.
      if (error.status === 400 && inputs.stage_id) await current.refresh().catch(() => {});
      if (!error.current || !form.isConnected) throw error;
      const differences = fields.filter(([key]) => (error.current[key] ?? '') !== (base[key] ?? ''));
      // Only the card's place in the column moved, so there is nothing to choose between.
      if (!differences.length && retry) { base = error.current; await save(false, restoreClient); return; }
      showConflict(error, differences);
    }
  }

  const nameOf = (key, now) => (key === 'value' ? money(now.value) : key === 'stage_id' ? stageOf(now).name : inputs[key].tagName === 'SELECT' ? [...inputs[key].options].find((option) => option.value === now[key])?.text ?? 'Someone or something new' : now[key]);
  function showConflict(error, differences) {
    warning.replaceChildren(
      el('strong', {}, error.message),
      el('p', {}, 'What is saved now:'),
      el('ul', {}, differences.map(([key, label]) => el('li', {}, `${label}: ${nameOf(key, error.current) || 'empty'}`))),
      el('div', { class: 'actions' },
        button('Use the saved version', () => openForm(table, error.current, { stages, onSaved, just, title, focus, say })),
        // Only sends the boxes this person changed, so the other person's other changes stay.
        button('Keep mine and save', () => { base = error.current; return save(); })),
    );
    warning.hidden = false;
    warning.scrollIntoView({ block: 'nearest' });
  }

  const submit = el('button', { type: 'submit', class: 'main' }, isNew ? `Add ${one}` : 'Save');
  const form = el('form', { novalidate: true, onsubmit: async (event) => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    submit.disabled = true;
    try { await save(); } catch (error) { toast(error.message, true); } finally { submit.disabled = false; }
  } }, warning, !just && record.client_id && el('p', {}, 'This lead is a client. ', pageOn('clients') && el('a', { href: address('client', record.client_id), onclick: (event) => {
    if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !leaveDialog()) event.preventDefault();
  } }, 'Open their page')), grid, el('div', { class: 'form-end stay' },
    !isNew && !just && button('Move to Trash', toTrash, 'danger-text'),
    el('span', { class: 'push' }), submit));

  const past = !isNew && !just && el('details', { class: 'past', ontoggle: (event) => {
    if (event.target.open) event.target.lastChild.replaceWith(historyList([{ type: one, id: record.id }]));
  } }, el('summary', {}, 'History'), el('div'));

  // Read only here, because there is one box on screen at a time. The link goes to where they can be changed.
  const list = el('div', { class: 'their-tasks' });
  let request = 0;
  const tasks = table === 'leads' && !isNew && !just && el('details', { class: 'past lead-tasks', ontoggle: () => tasks.refresh() }, el('summary', {}, 'Tasks'), list);
  if (tasks) tasks.refresh = async () => {
    if (!tasks.open) return;
    const mine = ++request;
    try {
      const theirs = (await getFresh('/to_dos')).items.filter((task) => task.lead_id === record.id && task.status !== 'Done');
      await handsOff();
      if (mine !== request || !tasks.isConnected) return;
      keepFocus(list, () => {
        list.replaceChildren(theirs.length ? taskRows(theirs) : el('p', { class: 'quiet' }, 'Nothing open.'));
        if (pageOn('todo')) list.append(el('a', { href: address('todo', ''), onclick: (go) => { if (!leaveDialog()) go.preventDefault(); } }, 'Open the task list to add or change one'));
      });
    } catch (error) { if (mine === request) list.replaceChildren(el('p', { class: 'quiet' }, error.message)); }
  };

  if (addRequest) form.leavePage = guardPage(leaveDialog);
  openDialog(title ?? (isNew ? `New ${one}` : record.name), el('div', {}, form, tasks, tasks && leadMeetings(record.id), past),
    () => Object.keys(changes()).length > 0, () => removeEventListener('stages', followStages));
  if (inputs.stage_id) {
    if (isNew && !inputs.stage_id.value) followStages();
    addEventListener('stages', followStages);
  }
  if (focus || just) inputs[focus ?? just[0]].focus();
}
