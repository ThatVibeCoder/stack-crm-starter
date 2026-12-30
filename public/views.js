// The shortcuts under Leads and Clients. The menu links to them, and the screens
// and Dashboard use the same rule, so a number always matches its list.
import { PLATFORMS } from './content-rules.js';
import { today } from './ui.js';
import { stageOf } from './stages.js';
import pagesOff from './pages-off.js';

export const pageOn = (name) => name === 'dashboard' || name === 'settings' || !pagesOff.includes(name);
export const canFind = pageOn('clients') || pageOn('leads');

const DUE_DAYS = 7;
const RENEW_DAYS = 60;

export const inPlay = (lead) => stageOf(lead).kind === 'open';

function inDays(count) {
  const date = new Date();
  date.setDate(date.getDate() + count);
  return date.toLocaleDateString('en-CA');
}

export const renewalOrder = (a, b) => a.renewal_date.localeCompare(b.renewal_date) || a.name.localeCompare(b.name);
export function workLeft({ month, leftovers }) {
  const now = month && month.kind !== 'paused' ? month.owed - month.done : 0;
  return `${now + leftovers.length} left · ${now} this month · ${leftovers.length} overdue`;
}

export const VIEWS = {
  leads: {
    due: { label: 'Due soon', about: `Late, or due in the next ${DUE_DAYS} days`, has: (lead) => inPlay(lead) && lead.next_step_date !== '' && lead.next_step_date <= inDays(DUE_DAYS) },
    'no-next-step': { label: 'No next step', about: 'Nothing planned yet', has: (lead) => inPlay(lead) && !lead.next_step && !lead.next_step_date },
  },
  clients: {
    active: { label: 'Active', title: 'Active clients', has: (client) => client.status === 'Active' },
    renewing: { label: 'Renewing soon', about: `Late, or renewing in the next ${RENEW_DAYS} days`, has: (client) => client.status !== 'Past' && client.renewal_date !== '' && client.renewal_date <= inDays(RENEW_DAYS) },
    paused: { label: 'Paused', title: 'Paused clients', has: (client) => client.status === 'Paused' },
    past: { label: 'Past', title: 'Past clients', has: (client) => client.status === 'Past' },
  },
  todo: { mine: { label: 'My tasks', has: (task) => task.is_mine && task.status !== 'Done' } },
};

// "#clients/paused" is the Clients screen showing the Paused shortcut.
export function readAddress(screens, hash = location.hash) {
  const [name, view = ''] = hash.slice(1).split('/');
  if (!name || !pageOn(screens[name]?.under ?? name)) return { name: 'dashboard', view: '' };
  if (name === 'content') {
    const [path, params] = hash.slice(1).split('?');
    const [,network,...rest] = path.split('/');
    const platform = Object.hasOwn(PLATFORMS, network ?? '') ? network : 'instagram';
    const suffix = rest.join('/');
    const tab = /^(?:review|calendar|new|post\/[a-f0-9-]{36}(?:\/edit)?)$/.test(suffix) ? '/' + suffix : '';
    return { name, view:platform + tab + (params ? '?' + params : '') };
  }
  if (name === 'agents' && view === '_executions') {
    const job = location.hash.split('/')[2];
    return { name, view: job && /^[a-z0-9-]{1,64}$/.test(job) ? view + '/' + job : view };
  }
  if (name === 'settings' && view === 'agents' && !pageOn('agents')) return { name, view: '' };
  if (name === 'settings') return { name, view: ['you', 'brands', 'profiles', 'times', 'automations', 'business', 'stages', 'setup', 'connections', 'agents', 'backups', 'developer'].includes(view) ? view : '' };
  if (['client', 'agents', 'meetings'].includes(name)) return { name, view: /^[\w-]{1,64}$/.test(view) ? view : '' };
  if (!Object.hasOwn(screens, name)) return { name: pageOn('leads') ? 'leads' : 'dashboard', view: '' };
  return { name, view: Object.hasOwn(VIEWS[name] ?? {}, view) ? view : '' };
}
export const address = (name, view) => (view ? `#${name}/${view}` : `#${name}`);

// Someone saved while looking at a shortcut may not belong in it. Say so, or it looks lost.
export function savedMessage(table, record) {
  const [name, key] = location.hash.slice(1).split('/');
  const view = name === table && Object.hasOwn(VIEWS[name], key ?? '') ? VIEWS[name][key] : null;
  return view && !view.has(record) ? `Saved. ${record.name} doesn't fit ${view.label}, so look in all ${table}.` : 'Saved.';
}
