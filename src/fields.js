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
export const TABLES = ['accounts', 'team', 'stages', 'clients', 'leads', 'activity', ...OWN_TABLES];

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
  tables: ['stages', 'leads', 'activity', 'team'],
  clientColumns: ['staff_notes', 'next_step', 'next_step_date', 'deleted_at', 'deleted_by'],
};

export const STEP = { next_step: text('Next step', 200), next_step_date: date('Next step date') };

export const CLIENT = {
  name: text('Name', 120, true), business: text('Business', 120), email: email(), phone: text('Phone', 40),
  website, service: text('Service', 120), status: oneOf('Status', STATUSES),
  start_date: date('Start date'), renewal_date: date('Renewal date'), ...STEP, staff_notes: text('Staff notes', 10_000),
};
export const LEAD = {
  name: text('Name', 120, true), email: email(), phone: text('Phone', 40), source: text('Source', 120), stage_id: text('Stage', 64, true),
  value: money, ...STEP, staff_notes: text('Staff notes', 10_000),
};
export const TEAMMATE = {
  name: text('Name', 120, true), email: email(true), role: oneOf('Role', ['owner', 'member']),
  active: (value) => { if (typeof value !== 'boolean') throw new Refusal(400, 'Active must be on or off.'); return value ? 1 : 0; },
};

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
