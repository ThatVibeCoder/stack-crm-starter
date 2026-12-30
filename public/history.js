import { button, day, el, handsOff, heading, keepFocus, moment, money } from './ui.js';
import { dateLabel, local, zoneLabel } from './content-rules.js';
import { get } from './server.js';

const LABELS = {
  steps: 'Setup steps', color: 'Color', name: 'Name', business: 'Business', email: 'Email', phone: 'Phone', website: 'Website', service: 'Service', status: 'Status',
  start_date: 'Start date', renewal_date: 'Renewal date', staff_notes: 'Staff notes', source: 'Where they came from', stage: 'Stage', value: 'Value',
  plan: 'Plan', looked_after: 'Looked after by', end_date: 'End date', work: 'Each month',
  person: 'Who has it', priority: 'Priority', due_date: 'Due', linked_to: 'For',
  next_step: 'Next step', next_step_date: 'Next step date', role: 'Role', active: 'Can sign in',
};
const say = (key, value) => (value === null || value === undefined || value === '' ? 'empty' : key === 'value' ? money(value) : key.endsWith('_date') ? day(value) : String(value));

export async function historyScreen(main) {
  main.replaceChildren(heading('History', 'Who changed what, newest first.'), historyList());
}

export function reload() {
  return document.querySelector('.screen.history .history-list')?.refresh();
}

// The page and an open record can each have a list. A late response must only
// replace its own list, and only if nobody has asked for a newer one.
async function refresh(box, only) {
  const mine = ++box.asked;
  while (box.isConnected && mine === box.asked) {
    const fresh = historyList(only, box.wanted);
    if (!await fresh.loaded) throw new Error("History couldn't update. Try again in a moment.");
    await handsOff();
    if (box.wanted !== fresh.wanted) continue; // Show older was pressed during the refresh
    if (box.isConnected && mine === box.asked) keepFocus(box.parentElement, () => box.replaceWith(fresh));
    return;
  }
}

// `only` is the records to show, such as one lead, or a client and all of their leads. Leave it out for everything.
// `size` is how many lines to start with, so a refresh can keep the older ones someone had opened.
export function historyList(only, size = 50) {
  const list = el('ol', { class: 'history' });
  const box = el('div', { class: 'history-list' }, list);
  box.asked = 0;
  box.refresh = () => refresh(box, only);
  box.wanted = size; // how many lines someone has asked to see, counting a "Show older" still loading
  // Each record's history comes a page at a time. Take the newest line from any of them, over and over.
  const sources = (only ?? [{}]).map((about) => ({ about, lines: [], more: true, before: '' }));
  const fill = (source) => (source.lines.length || !source.more ? null : get(`/history?${new URLSearchParams({ ...source.about, before: source.before })}`).then((page) => {
    source.lines = page.items;
    source.more = page.more;
    source.before = page.items.at(-1)?.id ?? '';
  }));
  let items = []; // kept if a page fails to load, so trying again misses nothing
  async function more() {
    for (;;) {
      await Promise.all(sources.map(fill));
      const newest = sources.filter((source) => source.lines.length).sort((a, b) => b.lines[0].id - a.lines[0].id)[0];
      if (!newest || items.length >= size) break;
      items.push(newest.lines.shift());
    }
    const added = items.map((item) => row(item, only?.length === 1));
    items = []; size = 50;
    list.append(...added);
    if (!list.children.length) list.append(el('li', { class: 'quiet' }, 'Nothing yet.'));
    if (sources.some((source) => source.lines.length)) {
      const next = button('Show older', async () => {
        box.wanted = list.children.length + 50;
        const [first] = await more();
        next.remove();
        if (first) { first.tabIndex = -1; first.focus({ preventScroll: true }); } // the button is gone, so carry on from the first new line
      });
      box.append(next);
    }
    return added;
  }
  box.loaded = more().then(() => true, (error) => {
    const sorry = el('div', {}, el('p', { class: 'quiet' }, error.message), button('Try again', async () => { await more(); sorry.remove(); }));
    box.append(sorry);
    return false;
  });
  return box;
}

function booking(utc, zone) {
  return dateLabel(utc, zone, true) + ' ' + zoneLabel(zone) + ' (' + local(utc, zone).offset + ')';
}

function row(item, short) {
  const fields = item.action === 'changed' || item.action === 'moved'
    ? Object.keys(item.after ?? {}).filter((key) => LABELS[key]) : [];
  // A step that was taken off was most likely finished, so don't make it read like something went missing.
  const finished = item.before?.next_step && item.after?.next_step === '';
  return el('li', { 'data-line': item.id },
    el('div', {}, el('strong', {}, item.actor_name), ' ', el('span', {}, sentence(item, short))),
    item.record_type === 'content-post' && el('div',{class:'diff'},
      [item.after?.agent && 'Filed by '+item.after.agent, item.action === 'rejected' && item.after?.reason,
        item.before?.slot_at && item.before.slot_at !== item.after?.slot_at && 'Was '+booking(item.before.slot_at, item.post_zone || 'UTC'),
        item.after?.slot_at && booking(item.after.slot_at, item.post_zone || 'UTC')].filter(Boolean).join(' · ')),
    finished && el('div', { class: 'diff' }, 'Next step finished or removed: ', el('ins', {}, item.before.next_step)),
    fields.filter((key) => !finished || (key !== 'next_step' && !(key === 'next_step_date' && item.after[key] === '')))
      .map((key) => el('div', { class: 'diff' }, `${LABELS[key]}: `, el('del', {}, say(key, item.before?.[key])), ' to ', el('ins', {}, say(key, item.after[key])))),
    el('time', { dateTime: item.created_at }, item.post_zone
      ? dateLabel(item.created_at, item.post_zone, true) + ' ' + zoneLabel(item.post_zone)
      : moment(item.created_at)));
}

export function sentence({ action, record_type: type, record_name: name, before, after }, short) {
  if (type === 'execution') return action + ' ' + name + (action === 'started' ? '' : ' · ' + after.result);
  if (type === 'content-post') {
    const subject = short ? 'this post' : name;
    if (action === 'recovered') return 'checked and reopened '+subject+' for hand posting only';
    if (action === 'returned') return 'returned '+subject+' to Review';
    if (action === 'rejected') return 'rejected '+subject;
    if (action === 'approved' && after?.delivery) return 'approved '+subject+' for automatic posting';
    if (after?.delivery === 'queued') return 'confirmed the booking for '+subject;
    if (after?.delivery === 'checking') return 'could not confirm the booking for '+subject;
    if (after?.delivery === 'posted') return 'verified that the service published '+subject;
    if (action === 'posted') return 'marked '+subject+' as posted';
    if (action === 'approved') return 'approved '+subject+' for manual posting';
    if (action === 'moved') return 'moved '+subject;
    if (before?.state === 'review' && after?.state === 'review') return 'edited '+subject+' in Review';
    if (after?.state === 'review') return 'sent '+subject+' to Review';
    if (after?.state === 'draft') return 'saved '+subject+' as a draft';
    if (after?.state === 'scheduled') return 'scheduled '+subject;
    if (after?.state === 'posted') return 'marked '+subject+' as posted';
  }
  if (short) return action;
  if (type === 'content-setting') return action+' '+name;
  if (type === 'setup') return 'changed the setup steps for new clients';
  if (type === 'account') return `${action} everything`;
  const [verb, ...rest] = action.split(' '); // "moved to Trash" reads better with the name in the middle
  if (type === 'meeting' && action.startsWith('had ')) return `${action} the meeting ${name}`;
  if (type === 'to-do' && action.startsWith('had ')) return `${action} the task ${name}`; // an agent did it: "had Claude finish the task ..."
  return [verb, type === 'to-do' ? 'task' : type, name, ...rest].join(' ');
}
