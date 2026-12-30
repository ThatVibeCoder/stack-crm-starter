// What a client, lead or teammate may contain, and how each value is checked.
import { OWN_TABLES } from './own-changes.js';
import { Refusal } from './refusal.js';

export const STATUSES = ['Active', 'Paused', 'Past'];
export const COLORS = ['blue', 'teal', 'green', 'amber', 'red', 'purple', 'pink', 'gray']; // names only: the screens hold the real colors

// What a new business starts with. After that its stages live in the database, and it may rename them.
// So code asks about a stage's `kind`, never its name.
const STARTING_STAGES = [['New', 'open', 'blue'], ['Talking', 'open', 'teal'], ['Proposal', 'open', 'amber'], ['Won', 'won', 'green'], ['Lost', 'lost', 'gray']];
export const startingStages = (account) => STARTING_STAGES.map(([name, kind, color], i) => (
  { id: crypto.randomUUID(), account_id: account, name, kind, color, position: i + 1 }));

// Everything a full copy holds, in the order the tables depend on each other. A new table goes here too (an owner's own: in
// own-changes.js): until it does,
// checkTables() in data.js stops every full copy and backup, so nothing gets left out quietly.
export const TABLES = ['accounts', 'team', 'stages', 'plans', 'plan_items', 'clients', 'leads', 'meetings', 'to_dos', 'months', 'tasks', 'activity', 'content_brands', 'content_profiles', 'content_files', 'content_posts', 'content_connections', 'content_receipts', 'executions', ...OWN_TABLES];

const text = (label, max, required = false) => (value) => {
  if (typeof value !== 'string') throw new Refusal(400, `${label} must be text.`);
  const clean = value.replaceAll('\0', '').toWellFormed().trim(); // Postgres can't keep a \0 or half an emoji
  if (required && !clean) throw new Refusal(400, `${label} can't be empty.`);
  if (clean.length > max) throw new Refusal(400, `${label} is too long. The limit is ${max} characters.`);
  return clean;
};
const email = (required = false) => (value) => {
  const clean = text('Email', 254, required)(value).toLowerCase();
  if (clean && !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(clean)) throw new Refusal(400, `"${clean}" doesn't look like an email address.`);
  return clean;
};
const oneOf = (label, choices) => (value) => {
  if (!choices.includes(value)) throw new Refusal(400, `${label} must be one of: ${choices.join(', ')}.`);
  return value;
};
export const BUSINESS = { name: text('Business name', 120, true), color: oneOf('Business color', COLORS) };
const onOff = (label) => (value) => { if (typeof value !== 'boolean') throw new Refusal(400, `${label} must be on or off.`); return value ? 1 : 0; };
const date = (label) => (value) => {
  const clean = text(label, 10)(value);
  if (!clean) return '';
  const day = new Date(`${clean}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean) || Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== clean) {
    throw new Refusal(400, `${label} must be a real date, like 2027-03-15.`);
  }
  return clean;
};
const website = (value) => {
  let clean = text('Website', 300)(value);
  if (!clean) return '';
  if (!/^[a-z][a-z0-9+.-]*:/i.test(clean)) clean = `https://${clean}`;
  if (!/^https?:\/\/[^\s/]+\.[^\s]+$/i.test(clean)) throw new Refusal(400, 'Website must look like example.com.');
  return clean;
};
const money = (value) => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1e9) throw new Refusal(400, 'Value must be a number, zero or more.');
  return Math.round(value * 100) / 100;
};

// For the day clients get their own login. Nothing here may ever reach a client, in any form.
// History counts: it holds the old and new values of everything, staff notes too.
export const STAFF_ONLY = {
  tables: ['stages', 'leads', 'activity', 'team', 'plans', 'plan_items', 'months', 'tasks', 'to_dos', 'meetings', 'content_brands', 'content_profiles', 'content_files', 'content_posts', 'content_connections', 'content_receipts', 'executions'],
  clientColumns: ['staff_notes', 'next_step', 'next_step_date', 'plan_id', 'looked_after_by', 'end_date', 'deleted_at', 'deleted_by'],
};

export const STEP = { next_step: text('Next step', 200), next_step_date: date('Next step date') };

export const CLIENT = {
  name: text('Name', 120, true), business: text('Business', 120), email: email(), phone: text('Phone', 40),
  website, service: text('Service', 120), status: oneOf('Status', STATUSES),
  start_date: date('Start date'), renewal_date: date('Renewal date'), ...STEP, staff_notes: text('Staff notes', 10_000),
  plan_id: text('Plan', 64), looked_after_by: text('Who looks after them', 64), end_date: date('End date'),
};
export const LEAD = {
  name: text('Name', 120, true), email: email(), phone: text('Phone', 40), source: text('Source', 120), stage_id: text('Stage', 64, true),
  value: money, ...STEP, staff_notes: text('Staff notes', 10_000),
};
// Runs of spaces become one: two names that only differ there look the same on the board.
export const stageWords = (value) => typeof value === 'string' ? value.replaceAll('\0', '').trim().replace(/\s+/g, ' ') : value;
export const STAGE = { name: (value) => text('Stage name', 40, true)(stageWords(value)) };
export const TEAMMATE = {
  name: text('Name', 120, true), email: email(true), role: oneOf('Role', ['owner', 'member']),
  active: onOff('Active'),
};
export const PLAN = { name: text('Name', 80, true), active: onOff('Active'), items: planItems };
export const TASK = { done: onOff('Done'), removed: onOff('Removed') };

// Each promise or setup step becomes one task, so check its name here, before saving the list.
export function taskLines(value) {
  const lines = text('The list', 10_000)(value).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length > 50) throw new Refusal(400, 'Use up to 50 lines.');
  if (new Set(lines.map((line) => line.toLowerCase())).size !== lines.length) throw new Refusal(400, 'Use a different name for each task.');
  return lines.map(text('Each line', 200, true)).join('\n');
}
export const MEETING = {
  title: text('Title', 120, true), meeting_date: date('Meeting date'), attendees: text('Who was there', 1000),
  staff_notes: text('Notes', 10_000), promises: taskLines,
};

// The task list. New or To do follows from whether someone has it, and only an agent's own step sets the two about agents.
export const TO_DO = {
  name: text('What needs doing', 200, true), status: oneOf('Status', ['Open', 'On hold', 'Done']), priority: oneOf('Priority', ['High', 'Normal', 'Low']),
  due_date: date('Due date'), person_id: text('Who has it', 64), client_id: text('Client', 64), lead_id: text('Lead', 64), staff_notes: text('Staff notes', 10_000),
};
export const AGENT_STEP = { step: oneOf('The step', ['take', 'note', 'finish', 'hand over']), agent: text("The agent's name", 40, true), note: text('The note', 2000), person_id: text('Who it goes to', 64) };

const executionId = (value) => {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_.:-]{1,128}$/.test(value)) throw new Refusal(400, 'Give this run a unique ID of up to 128 letters, numbers or . _ : -');
  return value;
};
export const EXECUTION_START = {
  run_id: executionId,
  automation(value) {
    if (typeof value !== 'string' || !/^[a-z0-9-]{1,64}$/.test(value)) throw new Refusal(400, 'Use the ID from the automation list.');
    return value;
  },
  name: text('Job name', 200, true), team: text('Team', 200, true),
};
export const EXECUTION_FINISH = {
  run_id: executionId, result: oneOf('Result', ['Done', 'Needs a person', 'Failed']), note: text('Note', 2000),
  url(value) {
    const link = text('Log or result link', 2048)(value);
    if (!link) return '';
    const url = URL.parse(link);
    if (!/^https?:\/\/[^/\s]/i.test(link) || /[\s\\]/.test(link) || !url || url.username || url.password) {
      throw new Refusal(400, 'Use an http or https link without sign-in details.');
    }
    return link;
  },
};

// What a plan owes each month, like [{ name: 'Blog', monthly: 5 }].
function planItems(value) {
  if (!Array.isArray(value) || !value.length || value.length > 20) throw new Refusal(400, 'A plan needs between 1 and 20 kinds of work.');
  const items = value.map((item) => clean({ name: text('The kind of work', 80, true), monthly: howMany }, item));
  for (const item of items) if (!item.name || !item.monthly) throw new Refusal(400, 'Each kind of work needs a name and how many a month.');
  if (new Set(items.map((item) => item.name.toLowerCase())).size < items.length) throw new Refusal(400, 'Two kinds of work in this plan have the same name.');
  if (items.reduce((sum, item) => sum + item.monthly, 0) > 200) throw new Refusal(400, 'A plan can owe 200 tasks a month at most.');
  return items;
}
function howMany(value) {
  if (!Number.isInteger(value) || value < 1 || value > 200) throw new Refusal(400, 'How many a month must be a whole number, 1 or more.');
  return value;
}

// A pasted list of tasks, one each. Lines without a letter or a number are skipped.
export function taskNames(value) {
  if (!Array.isArray(value) || value.length > 500) throw new Refusal(400, 'Send up to 500 tasks at once.');
  const names = value.map(text('A task', 200)).filter((name) => /[\p{L}\p{N}]/u.test(name));
  if (!names.length) throw new Refusal(400, 'There are no tasks to add.');
  return names;
}

// Cleans what the browser sent. A field that isn't on the list, such as account_id, is refused.
export function clean(fields, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Refusal(400, 'There was nothing to save.');
  const out = {};
  for (const [key, value] of Object.entries(input)) {
    if (!Object.hasOwn(fields, key)) throw new Refusal(400, `"${key.slice(0, 40)}" can't be set here.`);
    out[key] = fields[key](value);
  }
  return out;
}
