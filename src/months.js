// The rules for monthly work: when a client's months start and end, and who is behind. Nothing here touches the database.
// A date is text, like 2027-03-15, so two of them compare in the right order as they are.
const DAY = 86_400_000;
const LAST_DAYS = 7; // being under pace only counts as behind this close to the end of the month

const time = (date) => Date.parse(`${date}T00:00:00Z`);
export const addDays = (date, days) => new Date(time(date) + days * DAY).toISOString().slice(0, 10);
const daysFrom = (start, end) => Math.round((time(end) - time(start)) / DAY);

// The day it is for the person asking, as their browser says. Nobody on Earth is more than a day from the server's date,
// so anything further off is a computer with the wrong clock, and the server's date is used.
export function todayFor(said, now = new Date()) {
  const here = now.toISOString().slice(0, 10);
  return [addDays(here, -1), addDays(here, 1)].includes(said) ? said : here;
}

// Where the month `later` months after the start date begins. It always counts from the first start date, so a client who
// started on the 31st gets the last day of a short month, and then the 31st again.
function monthStart(start, later) {
  const [year, month, day] = start.split('-').map(Number);
  const months = year * 12 + month - 1 + later;
  const last = new Date(new Date(0).setUTCFullYear(Math.floor(months / 12), (months % 12) + 1, 0)).getUTCDate();
  return [String(Math.floor(months / 12)).padStart(4, '0'), String((months % 12) + 1).padStart(2, '0'), String(Math.min(day, last)).padStart(2, '0')].join('-');
}

// The month of the client's own that a day falls in. The day can't be before the start date.
export function monthOn(start, date) {
  const [y1, m1] = start.split('-').map(Number);
  const [y2, m2] = date.split('-').map(Number);
  let later = (y2 - y1) * 12 + m2 - m1;
  if (monthStart(start, later) > date) later--;
  return { number: later + 1, starts_on: monthStart(start, later), ends_on: addDays(monthStart(start, later + 1), -1) };
}

const getsMonths = (client) => Boolean(!client.deleted_at && client.status !== 'Past' && client.plan_id && client.start_date);

// The months that have begun and aren't in the database yet, oldest first. `last` is the newest one that is.
//   entering: this client was just set up, brought back or restored, so a month already under way is only a part month.
//   gap: what to call the months nobody recorded. Nothing is owed for those.
export function dueMonths(client, last, today, { entering = false, gap = 'not recorded' } = {}) {
  if (!getsMonths(client) || client.start_date > today) return [];
  // Someone who has been a client for years starts with the month they are in.
  let from = last ? addDays(last.ends_on, 1) : entering ? monthOn(client.start_date, today).starts_on : client.start_date;
  if (from < client.start_date) from = client.start_date;
  const due = [];
  while (from <= today && !(client.end_date && from > client.end_date)) {
    const month = monthOn(client.start_date, from);
    const isShort = month.starts_on !== from; // the start date was changed, so this one only fills the space in between
    const kind = client.status === 'Paused' ? 'paused' : month.ends_on < today ? gap : isShort || (entering && from < today) ? 'part' : 'full';
    due.push({ ...month, starts_on: from, kind, set_up_on: entering && kind === 'part' ? today : '' });
    from = addDays(month.ends_on, 1);
  }
  return due;
}

// The tasks a plan puts in a month: "Blog 1", "Blog 2". When there is only one, just "Blog".
export const tasksFrom = (items) => items.flatMap((item) => Array.from({ length: item.monthly }, (_, i) => (
  { item: item.name, name: item.monthly === 1 ? item.name : `${item.name} ${i + 1}` })));

// How many tasks an even pace would have done, counting only the full days that have gone by.
export const evenPace = (owed, daysGone, daysInMonth) => Math.floor((owed * daysGone) / daysInMonth);

// Everything the page says about one client. `months` and `tasks` are only theirs, without the tasks that were removed.
export function summary(client, months, tasks, today) {
  // The end date is looked at here and never written into a month, so one still to come can be changed with nothing lost.
  const real = months.filter((month) => !client.end_date || month.starts_on <= client.end_date)
    .map((month) => (client.end_date && client.end_date < month.ends_on ? { ...month, ends_on: client.end_date, kind: month.kind === 'full' ? 'part' : month.kind, length: daysFrom(month.starts_on, month.ends_on) + 1 } : month))
    .sort((a, b) => (a.starts_on < b.starts_on ? -1 : 1));
  const inMonth = (month) => tasks.filter((task) => task.month_id === month.id);
  const now = real.find((month) => month.starts_on <= today && today <= month.ends_on);
  const over = real.filter((month) => month.ends_on < today);
  const leftovers = over.filter((month) => month.kind === 'full')
    .flatMap((month) => inMonth(month).filter((task) => !task.done_on).map((task) => ({ ...task, starts_on: month.starts_on, ends_on: month.ends_on })));
  const lastFull = over.findLastIndex((month) => month.kind === 'full');
  const about = { leftovers, not_recorded: over.slice(lastFull + 1).filter((month) => month.kind === 'not recorded').length };

  if (!now) {
    const state = client.status === 'Paused' ? 'paused' : leftovers.length ? 'behind' : !getsMonths(client) ? 'not set up' : client.start_date > today ? 'not started' : client.end_date && client.end_date < today ? 'ended' : 'not opened';
    return { ...about, state, month: null };
  }
  const list = inMonth(now);
  const owed = list.length;
  const done = list.filter((task) => task.done_on).length;
  const length = now.length ?? daysFrom(now.starts_on, now.ends_on) + 1;
  const gone = daysFrom(now.starts_on, today);
  const daysLeft = daysFrom(today, now.ends_on) + 1; // today counts
  // Only the plan's own tasks have a pace. Extras can be added on any day, and mustn't make someone who is done look late.
  const planned = list.filter((task) => task.item);
  const plannedDone = planned.filter((task) => task.done_on).length;
  const due = evenPace(planned.length, gone, length);
  const under = now.kind === 'full' ? Math.max(0, due - plannedDone) : 0;
  const state = client.status === 'Paused' ? 'paused'
    : leftovers.length || (under && daysLeft <= LAST_DAYS) ? 'behind'
      : owed && done === owed ? 'all done'
        : now.kind !== 'full' ? 'part month'
          : under ? 'under pace' : 'on pace';
  // Which month of how many. If the start date changed since this month was made, it may count from another day, so only when its
  // number and its last day are still what the dates say. A part month can begin later than they say, and that is fine.
  const says = client.end_date && client.start_date && client.start_date <= now.starts_on && monthOn(client.start_date, now.starts_on);
  const sameCount = says && says.number === now.number && says.ends_on === addDays(now.starts_on, length - 1); // `length` is from before an end date cut it
  const kinds = [...new Set(list.map((task) => task.item))];
  return {
    ...about, state,
    month: {
      id: now.id, number: now.number, of: sameCount ? monthOn(client.start_date, client.end_date).number : null, starts_on: now.starts_on, ends_on: now.ends_on, kind: now.kind, plan_name: now.plan_name,
      is_last: Boolean(client.end_date && client.end_date <= now.ends_on), day: gone + 1, length: daysFrom(now.starts_on, now.ends_on) + 1, days_left: daysLeft,
      owed, done, under, tasks: list,
      even_pace: due + done - plannedDone, // how many would be done today at an even pace, for the line on the bar
      by_kind: kinds.map((item) => ({ item, owed: list.filter((task) => task.item === item).length, done: list.filter((task) => task.item === item && task.done_on).length })),
    },
  };
}

// Behind first, then whoever is under way, all done, paused, and the rest. Inside each, the fewest days left first.
const ORDER = [['behind'], ['under pace', 'on pace', 'part month', 'not opened'], ['all done'], ['paused'], ['not started'], ['not set up', 'ended']];
const place = (one) => ORDER.findIndex((states) => states.includes(one.state));
export const inOrder = (list) => list.toSorted((a, b) => place(a) - place(b)
  || (a.month?.days_left ?? 99) - (b.month?.days_left ?? 99) || a.name.localeCompare(b.name, 'en') || (a.id < b.id ? -1 : 1));
