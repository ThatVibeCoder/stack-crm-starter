// `npm run crm -- month` and `npm run crm -- tasks`: the monthly page and the task list from a terminal, for the made-up people on this computer.
// It asks the running app, at the same addresses the screens use, so the same rules apply. It has no way to reach an online copy:
// it only knocks on this computer, and only talks to the app that `npm start` left a note about.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { ROOT, stopPlainly } from './lib.mjs';
import { Refusal } from '../src/refusal.js';
import { PLATFORMS, validatePost } from '../public/content-rules.js';

const HELP = `What you can ask for:
  npm run crm -- month                                everyone, whoever is behind first
  npm run crm -- month "Ben Moss"                     one client's tasks
  npm run crm -- done "Ben Moss" "Blog 2"
  npm run crm -- add "Ben Moss" "Fix contact form"    one or more, for this month only
Two with the same name? Add --month and the day that month started, like --month 2026-04-15.

The task list, for agents. Say who you are with --agent, like --agent Claude. Two agents at once each need a name of their own:
  npm run crm -- tasks                                             every open task, and which ones an agent can take
  npm run crm -- take "Fix the form" --agent Claude                so nobody else takes it
  npm run crm -- note "Fix the form" "Found the cause" --agent Claude
  npm run crm -- finish "Fix the form" "What you did" --agent Claude
  npm run crm -- hand "Fix the form" "Sam Staff" "Your question" --agent Claude
Two with the same name? Use the code in front of it. A task is not the owner's yes for anything that needs one.
After a call, pipe in JSON with title, meeting_date (YYYY-MM-DD), attendees, staff_notes and promises (one per line):
  npm run crm -- meeting client "Ben Moss" --agent Claude
Use lead in place of client for a lead. Only the title is required. The date starts at today.
For a job or team on this computer, pipe in one JSON report per step (docs/your-company-folder.md):
  npm run crm -- execution start                     run_id, name, team and optional automation ID
  npm run crm -- execution finish                    same run_id, result (Done, Needs a person or Failed), optional note and url
For made-up content on this computer:
  npm run crm -- content                              list accounts and get example JSON
  npm run crm -- drafts                               same content setup
  npm run crm -- content review --agent Helper        pipe in draft JSON to send to Review
  npm run crm -- drafts --agent Helper                same Review command
Everything else is on the page.`;

process.on('uncaughtException', stopPlainly);
const stop = (words) => { throw new Refusal(400, words); };

// A name is printed as part of a line, and an agent acts on what it reads. So a new line, a terminal code or a character that
// turns the text around becomes a space, in everything the app sends and everything typed, before any of it is used.
const plain = (value) => (typeof value === 'string' ? value.replace(/[\p{Cc}\p{Zl}\p{Zp}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, ' ') : value);

// ---- asking the app ----

let url;
async function findApp() {
  const closed = 'The app isn\'t running. Start it with npm start, leave that window open, and try again.';
  let note;
  try { note = JSON.parse(readFileSync(`${process.env.CLIENT_BOARD_STATE ?? `${ROOT}.local-database`}/open-at.json`, 'utf8')); } catch { stop(closed); }
  if (!Number.isInteger(note?.port) || !note.word) stop(closed);
  url = `http://127.0.0.1:${note.port}`;
  // An old note could point at some other program by now. The word shows it is the app this folder started. It isn't a secret:
  // any program on this computer can ask for it, and these people are made up.
  const word = await fetch(`${url}/made-up-login`, { redirect: 'manual', signal: AbortSignal.timeout(10_000) }).then((response) => response.headers.get('x-started-as'), () => null);
  if (word !== note.word) stop(closed);
}
async function ask(method, path, body, actor = 'owner') {
  const response = await fetch(`${url}/api${path}`, {
    method,
    redirect: 'error',
    headers: { cookie: 'made_up_login=' + actor, 'x-client-board': '1', 'x-today': new Date().toLocaleDateString('en-CA') },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  const said = await response.text();
  let answer;
  try {
    answer = JSON.parse(said, (key, value) => plain(value));
  } catch {
    const message = "The app gave an answer this can't read.";
    if (actor === 'staff') throw new Refusal(502, message);
    stop(message);
  }
  if (!response.ok) {
    const contentError = response.status === 409
      ? 'The draft or account changed. Check the same batch and try again.'
      : 'The local app refused the request. Check the draft and its account in Content.';
    throw new Refusal(response.status, path.startsWith('/content/') ? contentError : answer.error);
  }
  return answer;
}
async function months() {
  const found = await ask('GET', '/months');
  if (!found.to_open) return found.clients;
  await ask('POST', '/months/open'); // a new month has begun for someone, so open it, as the page does
  return (await ask('GET', '/months')).clients;
}

// ---- finding exactly one ----

const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
const listed = (rows, words) => rows.map((row) => `\n  ${words(row)}`).join('');
function one(rows, name, what, words = (row) => row.name) {
  const found = rows.filter((row) => same(row.name, name));
  if (found.length === 1) return found[0];
  if (found.length) stop(`There are ${found.length} ${what}s called "${name}", so nothing was changed:${listed(found, words)}`);
  const close = rows.filter((row) => name.trim() && row.name.toLowerCase().includes(name.trim().toLowerCase()));
  return stop(`There is no ${what} called "${name}" here.${close.length ? ` Did you mean:${listed(close, words)}` : ''}`);
}
const who = (client) => [client.name, client.business, client.email, client.start_date && `started ${client.start_date}`].filter(Boolean).join(', ');
const span = (month) => `${month.starts_on} to ${month.ends_on}`;
const tasksOf = ({ month, leftovers }) => [...(month?.tasks ?? []).map((task) => ({ ...task, starts_on: month.starts_on, ends_on: month.ends_on })), ...leftovers];

// ---- what each one does ----

const stateOf = ({ state, month }) => (state === 'under pace' ? `${month.under} under pace` : state);
function line(client) {
  const { month, leftovers } = client;
  return [`${stateOf(client).toUpperCase()}: ${client.name}`, month?.plan_name || client.plan || 'no plan',
    month && month.kind !== 'paused' && `${month.done} of ${month.owed} done, day ${month.day} of ${month.length}`,
    leftovers.length && `${leftovers.length} from an earlier month`, client.looked_after_by].filter(Boolean).join(' | ');
}
const box = (task) => `  [${task.done_on ? 'x' : ' '}] ${task.name}${task.done_on ? ` (${task.done_by}, ${task.done_on})` : ''}`;

async function month(name) {
  const clients = await months();
  if (name === undefined) return clients.length ? clients.map(line).join('\n') : 'No clients yet.';
  const client = one(clients, name, 'client', who);
  const { month: now, leftovers } = client;
  return [line(client), now && `This month, ${span(now)}:`, ...(now?.tasks ?? []).map(box),
    ...leftovers.length ? ['From an earlier month:', ...leftovers.map((task) => `${box(task)}, ${span(task)}`)] : []].filter(Boolean).join('\n');
}

async function done(name, taskName, started) {
  const client = one(await months(), name, 'client', who);
  const tasks = tasksOf(client).filter((task) => started === undefined || task.starts_on === started);
  const task = one(tasks, taskName, 'task', (row) => `${row.name}, ${span(row)}${row.done_on ? ', done' : ''}`);
  const about = `${client.name}, ${task.name}, ${span(task)}`;
  if (task.done_on) return `Nothing to change. It was already done: ${about}`;
  await ask('PATCH', `/tasks/${task.id}`, { version: task.version, changes: { done: true } });
  return `Done: ${about}`;
}

async function add(name, names) {
  const client = one(await months(), name, 'client', who);
  if (!client.month || ['paused', 'not recorded'].includes(client.month.kind)) stop(`${client.name} has no month to add to right now (${client.state}).`);
  // Already there? Then this is the same command again, so it adds nothing.
  const fresh = names.map((task) => task.trim()).filter((task, i, all) => task && all.findIndex((other) => same(other, task)) === i && !client.month.tasks.some((had) => same(had.name, task)));
  if (!names.some((task) => task.trim())) stop('There are no tasks to add.');
  if (!fresh.length) return `Nothing to add. ${client.name} already has ${names.length === 1 ? 'that' : 'those'} this month.`;
  await ask('POST', `/months/${client.month.id}/tasks`, { names: fresh });
  return `Added for ${client.name}, ${span(client.month)}: ${fresh.join(', ')}`;
}

// ---- the task list ----

const code = (task) => task.id.slice(0, 8);
const toDos = async () => (await ask('GET', '/to_dos')).items.filter((task) => task.status !== 'Done').map((task) => ({ ...task, name: task.name.trim() }));
const whoHas = (task) => ({ New: 'NEW, an agent can take it', 'Agent on it': `${task.agent}'s on it`, 'Needs a person': `Needs ${task.person}: ${task.question}` })[task.status] ?? [task.status, task.person].filter(Boolean).join(': ');
const taskLine = (task) => [`${code(task)} ${task.name}`, whoHas(task), task.priority !== 'Normal' && `${task.priority} priority`, task.due_date && `due ${task.due_date}`,
  task.client && `client ${task.client}`, task.lead && `lead ${task.lead}`].filter(Boolean).join(' | ') + (task.staff_notes ? `\n    Notes: ${task.staff_notes}` : '');
async function tasks() {
  const place = (task) => [Number(task.status !== 'New'), ['High', 'Normal', 'Low'].indexOf(task.priority), task.due_date || '9999'].join(' ');
  const open = (await toDos()).sort((a, b) => place(a).localeCompare(place(b)));
  return open.length ? open.map(taskLine).join('\n') : 'Nothing open on the task list.';
}
async function agentStep(step, name, note, person) {
  const all = await toDos();
  // A title can look like another task's code, so both count, and more than one is never guessed at.
  const found = all.filter((row) => same(row.name, name) || same(code(row), name));
  if (found.length > 1) stop(`"${name}" fits ${found.length} open tasks, by title or by code, so nothing was changed:${listed(found, taskLine)}`);
  const task = found[0] ?? one(all, name, 'open task', taskLine);
  const to = person && one(await ask('GET', '/people'), person, 'teammate');
  const saved = await ask('POST', `/to_dos/${task.id}/agent`, { step, agent, ...(note && { note }), ...(to && { person_id: to.id }) });
  return { take: `${agent} has it now: ${taskLine({ ...task, ...saved })}`, note: `Note added: ${task.name}`, finish: `Finished: ${task.name}`, 'hand over': `${to?.name} has it now: ${task.name}` }[step];
}

// Pipe the details in so notes never appear in command arguments, terminal output or error logs.
async function meeting(kind, name) {
  const who = one(await ask('GET', `/${kind}s`), name, kind);
  if (process.stdin.isTTY) stop('Pipe in the meeting as JSON.');
  let details;
  try { details = JSON.parse(readFileSync(0, 'utf8')); } catch { stop('Send the meeting as JSON.'); }
  const fields = ['title', 'meeting_date', 'attendees', 'staff_notes', 'promises'];
  if (!details || typeof details !== 'object' || Array.isArray(details) || Object.keys(details).some((key) => !fields.includes(key))) stop(`Only send ${fields.join(', ')}.`);
  await ask('POST', '/meetings', { meeting_date: new Date().toLocaleDateString('en-CA'), ...details, [`${kind}_id`]: who.id, agent });
  return 'Meeting saved.';
}

// ---- made-up content, using local staff access only ----

const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);
const localContent = (method, path, body) => ask(method, '/content/' + path, body, 'staff');
const pretend = 'Pretend only. Nothing will be sent.';
const fieldsOnly = (value, fields) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).every(key => fields.includes(key));

async function contentSetup() {
  const { brands, profiles, files, storage, automation } = await localContent('GET', 'setup');
  const active = profiles.filter(profile => !profile.archived && uuid(profile.id) && Object.hasOwn(PLATFORMS, profile.platform)
    && brands.some(brand => brand.id === profile.brand_id && uuid(brand.id) && !brand.archived));
  const lines = [pretend, automation?.enabled ? 'Automatic posting is simulated for linked accounts.' : 'Posting by hand. An owner checks each post in Review.',
    'Setup: Settings → Connections and docs/content.md. Only the owner connects and approves.',
    storage ? 'Local file storage is ready.' : 'File storage is unavailable. Text posts still work.'];
  if (!active.length) return lines.concat('Ask the owner to add a brand and an account in Settings, then try this command again.').join('\n');
  lines.push('Accounts (names come from the app):');
  for (const profile of active) {
    const brand = brands.find(item => item.id === profile.brand_id);
    lines.push('  ' + PLATFORMS[profile.platform].name + ' @' + profile.handle + ' · ' + brand.name + ' (' + brand.zone + ')',
      '    Brand ' + brand.id + '  Account ' + profile.id);
  }
  const media = storage && files.filter(file => uuid(file.id) && active.some(profile => profile.brand_id === file.brand_id));
  if (media?.length) {
    lines.push('Saved files (use IDs for the same brand):');
    for (const file of media) lines.push('  ' + file.id + '  ' + file.mime + '  Brand ' + file.brand_id);
  }
  const text = active.find(profile => !PLATFORMS[profile.platform].needsMedia);
  if (text) {
    const draft = { batch: randomUUID(), brand: text.brand_id, platform: text.platform,
      choices: [{ profile: text.id, when: null }], caption: 'A small study in shape and color.', media: [], options: {} };
    lines.push('Example JSON for npm run crm -- drafts --agent Helper', JSON.stringify(draft, null, 2));
  } else {
    lines.push('For a text-only example, ask an owner to add an X, Threads or LinkedIn account.');
  }
  return lines.join('\n');
}

async function readJson(what) {
  if (process.stdin.isTTY) stop(`Pipe one ${what} in as JSON.`);
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > 64_000) stop(`Send one ${what} under 64 KB.`);
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { stop(`Send one ${what} as JSON.`); }
}

async function execution(step) {
  const body = await readJson('report');
  const fields = step === 'start' ? ['run_id', 'name', 'team', 'automation'] : ['run_id', 'result', 'note', 'url'];
  if (!fieldsOnly(body, fields)) stop(`Only send ${fields.join(', ')}.`);
  await ask('POST', '/executions/' + step, body, 'staff');
  return 'Execution report saved.';
}

async function intake() {
  const draft = await readJson('draft');
  if (!fieldsOnly(draft, ['batch', 'brand', 'platform', 'choices', 'caption', 'media', 'options'])
    || !uuid(draft.batch) || !uuid(draft.brand) || typeof draft.platform !== 'string' || !Object.hasOwn(PLATFORMS, draft.platform)) {
    stop('Send a batch ID, brand ID, platform and draft fields. Use the example from npm run crm -- content.');
  }
  if (!Array.isArray(draft.choices) || draft.choices.length < 1 || draft.choices.length > 5
    || !draft.choices.every(choice => fieldsOnly(choice, ['profile', 'when']) && uuid(choice.profile)
      && (choice.when == null || (fieldsOnly(choice.when, ['day', 'time', 'offset', 'utc', 'source', 'ruleVersion'])
        && /^\d{4}-\d{2}-\d{2}$/.test(choice.when.day) && /^\d{2}:\d{2}$/.test(choice.when.time)
        && /^UTC[+-]\d{2}:\d{2}$/.test(choice.when.offset)
        && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00\.000Z$/.test(choice.when.utc)
        && ['custom', 'weekly'].includes(choice.when.source)
        && (choice.when.ruleVersion == null || Number.isInteger(choice.when.ruleVersion)))))
    || new Set(draft.choices.map(choice => choice.profile)).size !== draft.choices.length) {
    stop('Choose one to five different account IDs. Use when: null or a time from Content.');
  }
  const { files } = await localContent('GET', 'setup');
  let fields;
  try {
    fields = validatePost(draft.platform, draft, files.filter(file => file.brand_id === draft.brand), true);
  } catch (error) { stop(error.message); }
  let cards;
  try {
    cards = await localContent('POST', 'intake', { ...draft, ...fields, agent: agent.trim() });
  } catch (error) {
    if (error instanceof Refusal && error.status < 500) throw error;
    cards = await localContent('GET', 'batches/' + draft.batch).catch(() => null);
    if (!cards?.length) stop('Could not confirm the save. Try again with the same batch ID.');
  }
  if (!Array.isArray(cards) || !cards.length || !cards.every(card => uuid(card?.id))) {
    stop('Could not confirm the save. Try again with the same batch ID.');
  }
  return [pretend, 'Saved for Review:', ...cards.map(card => '  ' + url + '/#content/' + draft.platform + '/post/' + card.id)].join('\n');
}

// ---- reading what was typed ----

let typed;
try {
  typed = parseArgs({ args: process.argv.slice(2).map(plain), allowPositionals: true, options: { month: { type: 'string' }, agent: { type: 'string' } } });
} catch (error) { stop(`${error.message.split('. ')[0]}.\n\n${HELP}`); }
const [command, name, ...rest] = typed.positionals;
const { month: started, agent } = typed.values;
const named = started === undefined && agent?.trim(); // the task list's own commands need the agent's name
const contentAgent = named && named.length <= 60 && process.argv.slice(2).every(value => value === plain(value));
const run = {
  execution: () => ['start', 'finish'].includes(name) && !rest.length && !Object.keys(typed.values).length && (() => execution(name)),
  content: () => started === undefined && !rest.length && (name === undefined && agent === undefined ? contentSetup : name === 'review' && contentAgent && intake),
  drafts: () => started === undefined && name === undefined && (agent === undefined ? contentSetup : contentAgent && intake),
  meeting: () => named && ['client', 'lead'].includes(name) && rest.length === 1 && (() => meeting(name, rest[0])),
  tasks: () => name === undefined && started === undefined && tasks,
  take: () => named && name && !rest.length && (() => agentStep('take', name)),
  note: () => named && name && rest.length === 1 && (() => agentStep('note', name, rest[0])),
  finish: () => named && name && rest.length === 1 && (() => agentStep('finish', name, rest[0])),
  hand: () => named && name && rest.length === 2 && (() => agentStep('hand over', name, rest[1], rest[0])),
  month: () => !rest.length && started === undefined && (() => month(name)),
  done: () => name && rest.length === 1 && (() => done(name, rest[0], started)),
  add: () => name && rest.length && started === undefined && (() => add(name, rest)),
};
if (command === undefined || command === 'help') console.log(HELP);
else {
  const go = Object.hasOwn(run, command) && run[command]();
  if (!go) stop(`That isn't something this can do, so nothing was changed.\n\n${HELP}`);
  await findApp();
  console.log(await go());
}
