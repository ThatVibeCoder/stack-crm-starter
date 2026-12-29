// Monthly work for the made-up people, so `npm start` opens on a page with something to see. Every date counts back from today.
// It lives through the last few months one day at a time, with the app's own rules, so nothing here is a month the app couldn't make.
import { openData } from '../src/data.js';
import { addDays, monthOn } from '../src/months.js';

// The same day of the month, that many months earlier. A short month gets its last day.
function monthsBefore(date, count) {
  const [year, month, day] = date.split('-').map(Number);
  const last = new Date(Date.UTC(year, month - count, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 - count, Math.min(day, last))).toISOString().slice(0, 10);
}

export async function addMadeUpMonths(db, copy, today) {
  const as = (who, date) => openData(db, `${who}@example.com`, copy, { today: date });
  const change = async (id, date, changes) => {
    const data = await as('olive', date);
    const { version } = (await data.listClients()).find((client) => client.id === id);
    await data.saveClient(id, { version, changes });
  };
  const days = []; // [date, what happens]

  const first = monthsBefore(addDays(today, -25), 2);
  const owner = await as('olive', first);
  const growth = await owner.addPlan({ name: 'Growth', items: [{ name: 'Blog', monthly: 5 }, { name: 'Google post', monthly: 3 }] });
  const starter = await owner.addPlan({ name: 'Starter', items: [{ name: 'Blog', monthly: 2 }, { name: 'Google post', monthly: 2 }] });
  const faye = await owner.addClient({ name: 'Faye Lund', business: 'Lund Family Films', email: 'faye@example.com', phone: '555-0106', service: 'Monthly SEO' });

  // `ago`: how many days ago this month began. `done`: how many of its tasks are done. `missed`: left over from last month.
  const people = [
    { id: 'client-1', plan: growth, who: 'sam', ago: 25, before: 2, done: 3, missed: 1 }, // behind
    { id: 'client-2', plan: growth, who: 'olive', ago: 11, before: 1, done: 4 }, // under way
    { id: 'client-4', plan: starter, who: 'sam', ago: 20, before: 2, done: 3, ends: true }, // in a final month
    { id: faye.id, plan: starter, who: 'olive', ago: 17, before: 1, done: 4 }, // all done
    { id: 'client-3', plan: starter, who: 'sam', ago: 8, before: 2, done: 0, pausedAgo: 20 }, // paused
  ];
  for (const { id, plan, who, ago, before, done, missed = 0, ends, pausedAgo } of people) {
    const start = monthsBefore(addDays(today, -ago), before);
    const now = monthOn(start, today);
    days.push([start, () => change(id, start, { status: 'Active', start_date: start, plan_id: plan.id, looked_after_by: `team-${who}`, renewal_date: ends ? now.ends_on : monthsBefore(start, -12) })]);
    const tick = (date, count) => days.push([date, async () => {
      const data = await as(who, date);
      const { month } = (await data.listMonths()).clients.find((client) => client.id === id);
      for (const task of month.tasks.filter((one) => !one.done_on).slice(0, count)) await data.saveTask(task.id, { version: task.version, changes: { done: true } });
    }]);
    const owed = plan.items.reduce((sum, item) => sum + item.monthly, 0);
    for (let month = monthOn(start, start); month.starts_on < now.starts_on; month = monthOn(start, addDays(month.ends_on, 1))) {
      const wasLast = addDays(month.ends_on, 1) === now.starts_on;
      if (pausedAgo && wasLast) { tick(addDays(month.starts_on, 5), 2); continue; }
      const count = wasLast ? owed - missed : owed;
      for (let i = 0; i < count; i++) tick(addDays(month.starts_on, 2 + Math.floor((i * 24) / count)), 1);
    }
    for (let i = 0; i < done; i++) tick(addDays(now.starts_on, 1 + Math.floor((i * (ago - 2)) / done)), 1);
    if (ends) days.push([now.starts_on, () => change(id, now.starts_on, { end_date: now.ends_on })]);
    if (pausedAgo) days.push([addDays(today, -pausedAgo), () => change(id, addDays(today, -pausedAgo), { status: 'Paused' })]);
  }
  days.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  for (const [date, happens] of days) {
    await (await as('olive', date)).openMonths();
    await happens();
  }
  await (await as('olive', today)).openMonths();
  if (copy === 'local') {
    const staff = await as('sam', today);
    const review = await staff.addMeeting({ client_id: 'client-1', meeting_date: today, title: 'Gallery review',
      staff_notes: 'Use the outdoor shots first.', promises: 'Send the gallery preview\nCheck the photos on mobile' });
    await staff.promiseTask(review.id, { version: review.version, index: 0 });
    await staff.addMeeting({ lead_id: 'lead-3', meeting_date: addDays(today, -1), title: 'First call', staff_notes: 'Wants a shorter booking form.' });
    await staff.addMeeting({ client_id: 'client-2', meeting_date: addDays(today, -3), title: 'Blog ideas', staff_notes: 'Start with what to wear for family photos.' });
  }
  // All of that was saved a moment ago, so the history would say it happened today. The made-up people start with none.
  await db.query('DELETE FROM activity');
}
