import { button, el, heading, moment } from './ui.js';
import { get } from './server.js';

const LABELS = {
  name: 'Name', business: 'Business', email: 'Email', phone: 'Phone', website: 'Website', service: 'Service', status: 'Status',
  start_date: 'Start date', renewal_date: 'Renewal date', staff_notes: 'Staff notes', source: 'Where they came from', stage: 'Stage', value: 'Value',
  next_step: 'Next step', next_step_date: 'Next step date', role: 'Role', active: 'Can sign in',
};
const say = (value) => (value === null || value === undefined || value === '' ? 'empty' : String(value));

export async function historyScreen(main) {
  main.replaceChildren(heading('History', 'Who changed what, newest first.'), historyList());
}

export function historyList(only) {
  const list = el('ol', { class: 'history' });
  const box = el('div', {}, list);
  async function more(before = '') {
    const query = new URLSearchParams({ ...only, before });
    const page = await get(`/history?${query}`);
    list.append(...page.items.map((item) => row(item, Boolean(only))));
    if (!list.children.length) list.append(el('li', { class: 'quiet' }, 'Nothing yet.'));
    if (page.more) {
      const next = button('Show older', async () => { await more(page.items.at(-1).id); next.remove(); });
      box.append(next);
    }
  }
  box.loaded = more().then(() => true, (error) => { box.append(el('p', { class: 'quiet' }, error.message)); return false; });
  return box;
}

function row(item, short) {
  const fields = item.action === 'changed' || item.action === 'moved'
    ? Object.keys(item.after ?? {}).filter((key) => LABELS[key]) : [];
  return el('li', {},
    el('div', {}, el('strong', {}, item.actor_name), ` ${sentence(item, short)}`),
    fields.map((key) => el('div', { class: 'diff' }, `${LABELS[key]}: `, el('del', {}, say(item.before?.[key])), ' to ', el('ins', {}, say(item.after[key])))),
    el('time', { dateTime: item.created_at }, moment(item.created_at)));
}

function sentence({ action, record_type: type, record_name: name }, short) {
  if (short) return action;
  if (type === 'account') return `${action} everything`;
  const [verb, ...rest] = action.split(' '); // "moved to Trash" reads better with the name in the middle
  return [verb, type, name, ...rest].join(' ');
}
