// `npm run crm -- month`: the monthly page from a terminal, for the made-up people on this computer.
// It asks the running app, at the same addresses the screens use, so the same rules apply. It has no way to reach an online copy:
// it only knocks on this computer, and only talks to the app that `npm start` left a note about.
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { ROOT, stopPlainly } from './lib.mjs';
import { Refusal } from '../src/refusal.js';

const HELP = `What you can ask for:
  npm run crm -- month                                everyone, whoever is behind first
  npm run crm -- month "Ben Moss"                     one client's tasks
  npm run crm -- done "Ben Moss" "Blog 2"             also: undo, remove
  npm run crm -- add "Ben Moss" "Fix contact form"    for this month only
  npm run crm -- plan "Growth" "Blog=5" "Google post=3"
  npm run crm -- client "Ben Moss" --plan Growth --with "Sam Staff" --start 2026-04-15 --ends 2027-03-31 --status Paused
Two tasks with the same name? Add --month and the day that month started, like --month 2026-04-15.
To empty something, give it nothing: --ends ""`;

process.on('uncaughtException', stopPlainly);
const stop = (words) => { throw new Refusal(400, words); };

// ---- asking the app ----

let url;
async function findApp() {
  const closed = 'The app isn\'t running. Start it with npm start, leave that window open, and try again.';
  let note;
  try { note = JSON.parse(readFileSync(`${process.env.CLIENT_BOARD_STATE ?? `${ROOT}.local-database`}/open-at.json`, 'utf8')); } catch { stop(closed); }
  if (!Number.isInteger(note?.port) || !note.word) stop(closed);
  url = `http://127.0.0.1:${note.port}`;
  // An old note could point at some other program by now. Only our app knows the word.
  const word = await fetch(`${url}/made-up-login`, { redirect: 'manual', signal: AbortSignal.timeout(10_000) }).then((response) => response.headers.get('x-started-as'), () => null);
  if (word !== note.word) stop(closed);
}
async function ask(method, path, body) {
  const response = await fetch(`${url}/api${path}`, {
    method,
    headers: { cookie: 'made_up_login=owner', 'x-client-board': '1', 'x-today': new Date().toLocaleDateString('en-CA') },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  const answer = await response.json();
  if (!response.ok) throw new Refusal(response.status, answer.error);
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

const CHANGES = { done: { done: true }, undo: { done: false }, remove: { removed: true } };
async function change(command, name, taskName, started) {
  const client = one(await months(), name, 'client', who);
  const tasks = tasksOf(client).filter((task) => started === undefined || task.starts_on === started);
  const task = one(tasks, taskName, 'task', (row) => `${row.name}, ${span(row)}${row.done_on ? ', done' : ''}`);
  const about = `${client.name}, ${task.name}, ${span(task)}`;
  if (command !== 'remove' && Boolean(task.done_on) === CHANGES[command].done) return `Nothing to change. It was already ${task.done_on ? 'done' : 'not done'}: ${about}`;
  await ask('PATCH', `/tasks/${task.id}`, { version: task.version, changes: CHANGES[command] });
  return `${{ done: 'Done', undo: 'Not done any more', remove: 'Removed' }[command]}: ${about}`;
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

const inWords = (items) => items.map((item) => `${item.monthly} ${item.name}`).join(', ');
async function plan(name, wanted) {
  const items = wanted.map((text) => {
    const [, kind, many] = /^(.*\S)\s*=\s*(\d+)$/.exec(text.trim()) ?? stop(`"${text}" should look like "Blog=5".`);
    return { name: kind.trim(), monthly: Number(many) };
  });
  const plans = await ask('GET', '/plans');
  if (!plans.some((row) => same(row.name, name))) {
    const { name: saved } = await ask('POST', '/plans', { name, items });
    return `New plan. ${saved}: ${inWords(items)} a month`;
  }
  const had = one(plans, name, 'plan', (row) => `${row.name}: ${inWords(row.items)}`);
  if (inWords(had.items) === inWords(items)) return `Nothing to change. ${had.name} is already ${inWords(items)} a month.`;
  await ask('PATCH', `/plans/${had.id}`, { version: had.version, changes: { items } });
  return `${had.name} was ${inWords(had.items)}. Now ${inWords(items)} a month, from each client's next month.`;
}

async function client(name, asked) {
  const [clients, plans, people] = await Promise.all([ask('GET', '/clients'), ask('GET', '/plans'), ask('GET', '/people')]);
  const row = one(clients, name, 'client', who);
  const wanted = {};
  if (asked.plan !== undefined) wanted.plan_id = asked.plan && one(plans, asked.plan, 'plan').id;
  if (asked.with !== undefined) wanted.looked_after_by = asked.with && one(people, asked.with, 'teammate').id;
  if (asked.start !== undefined) wanted.start_date = asked.start;
  if (asked.ends !== undefined) wanted.end_date = asked.ends;
  if (asked.status !== undefined) wanted.status = asked.status;
  if (!Object.keys(wanted).length) stop('Say what to change, like --plan Growth.');
  const changes = Object.fromEntries(Object.entries(wanted).filter(([key, value]) => row[key] !== value));
  if (!Object.keys(changes).length) return `Nothing to change. ${row.name} is already like that.`;
  await ask('PATCH', `/clients/${row.id}`, { version: row.version, changes });
  const now = (await months()).find((one) => one.id === row.id);
  return `Saved.${changes.status === 'Paused' ? ' This month stops counting, even if you switch them back.' : ''}\n${now ? line(now) : `${row.name} is a past client.`}`;
}

// ---- reading what was typed ----

const text = { type: 'string' };
let typed;
try {
  typed = parseArgs({ allowPositionals: true, options: { plan: text, with: text, start: text, ends: text, status: text, month: text } });
} catch (error) { stop(`${error.message.split('. ')[0]}.\n\n${HELP}`); }
const [command, name, ...rest] = typed.positionals;
const options = Object.keys(typed.values);
const only = (...allowed) => options.every((option) => allowed.includes(option));
const run = {
  month: () => !rest.length && only() && (() => month(name)),
  add: () => name && rest.length && only() && (() => add(name, rest)),
  plan: () => name && rest.length && only() && (() => plan(name, rest)),
  client: () => name && !rest.length && only('plan', 'with', 'start', 'ends', 'status') && (() => client(name, typed.values)),
};
for (const each of Object.keys(CHANGES)) run[each] = () => name && rest.length === 1 && only('month') && (() => change(each, name, rest[0], typed.values.month));
if (command === undefined || command === 'help') console.log(HELP);
else {
  const go = Object.hasOwn(run, command) && run[command]();
  if (!go) stop(`That isn't something this can do, so nothing was changed.\n\n${HELP}`);
  await findApp();
  console.log(await go());
}
