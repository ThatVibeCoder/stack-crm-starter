// Reads a spreadsheet saved as CSV into client rows.
import { CLIENT, STATUSES } from './fields.js';
import { Refusal } from './refusal.js';

export const MAX_ROWS = 1000;

const HEADINGS = {
  name: ['name', 'full name', 'client', 'client name', 'contact', 'contact name'],
  first: ['first name', 'first'],
  last: ['last name', 'last'],
  business: ['business', 'business name', 'company', 'company name', 'studio'],
  email: ['email', 'e-mail', 'email address'],
  phone: ['phone', 'phone number', 'mobile', 'cell'],
  website: ['website', 'site', 'url', 'web site'],
  service: ['service', 'services', 'package'],
  status: ['status'],
  start_date: ['start date', 'start', 'started'],
  renewal_date: ['renewal date', 'renewal', 'renews'],
  next_step: ['next step', 'next action'],
  next_step_date: ['next step date', 'next action date', 'follow up date', 'follow-up date'],
  staff_notes: ['staff notes', 'notes', 'note', 'comments'],
};

export function parseCsv(source) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  const textIn = source.replace(/^\uFEFF/, '');
  for (let i = 0; i < textIn.length; i++) {
    const c = textIn[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (textIn[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\n' || c === '\r') {
      if (c === '\r' && textIn[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (quoted) throw new Refusal(400, 'This file has a quote mark that never closes, so it can\'t be read safely.');
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((value) => value.trim() !== ''));
}

export function readClients(source) {
  if (typeof source !== 'string' || !source.trim()) throw new Refusal(400, 'That file is empty.');
  if (source.includes('\uFFFD')) throw new Refusal(400, 'Some letters in this file are damaged. Save it again as "CSV UTF-8" and try again.');
  const [heads, ...lines] = parseCsv(source);
  if (lines.length > MAX_ROWS) throw new Refusal(400, `That file has ${lines.length} rows. The limit is ${MAX_ROWS} at a time.`);
  const ignored = [];
  const columns = heads.map((head) => {
    const key = head.trim().toLowerCase().replaceAll('_', ' ');
    const field = Object.keys(HEADINGS).find((name) => HEADINGS[name].includes(key));
    if (!field && head.trim()) ignored.push(head.trim().slice(0, 60));
    return field;
  });
  const known = columns.filter(Boolean);
  if (new Set(known).size !== known.length) throw new Refusal(400, 'Two columns in this file mean the same thing. Remove one and try again.');
  if (!columns.includes('name') && !columns.includes('first')) throw new Refusal(400, 'The first row needs a column called "Name".');

  const rows = lines.map((line, index) => {
    const raw = {};
    columns.forEach((field, i) => { if (field) raw[field] = unguard((line[i] ?? '').trim()); });
    const { first = '', last = '', ...client } = raw;
    client.name ||= `${first} ${last}`.trim();
    if (client.status !== undefined) {
      client.status = STATUSES.find((s) => s.toLowerCase() === client.status.toLowerCase()) ?? (client.status || 'Active');
    }
    for (const field of ['start_date', 'renewal_date', 'next_step_date']) if (client[field]) client[field] = usDate(client[field]);
    try {
      if (line.length > heads.length && line.slice(heads.length).some((v) => v.trim())) throw new Refusal(400, 'This row has more columns than the first row.');
      return { row: index + 1, client: Object.fromEntries(Object.entries(client).map(([k, v]) => [k, CLIENT[k](v)])) };
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      return { row: index + 1, client: { name: String(client.name).slice(0, 120), email: String(client.email ?? '').slice(0, 254) }, problem: error.message };
    }
  });
  return { rows, ignored };
}

// The CSV download puts ' in front of = + - @ so a spreadsheet won't run it as a formula.
const unguard = (value) => (/^'[=+\-@]/.test(value) ? value.slice(1) : value);

function usDate(value) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value);
  return m ? `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}` : value;
}
