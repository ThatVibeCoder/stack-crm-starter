// Monthly work: when each client's months start and end, what happens to them, and who is behind.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { ROOT } from '../scripts/lib.mjs';
import { openData } from '../src/data.js';
import { seal } from '../src/full-copy.js';
import { addDays, evenPace, monthOn, summary, todayFor } from '../src/months.js';
import { OTHER_BUSINESS, newDatabase, openApp } from './helpers.mjs';

// ---- the rules by themselves, against dates worked out by hand ----

test('a month runs from the client\'s own day, and the 29th, 30th and 31st come back after a short month', () => {
  const starts = (start, days) => days.map((day) => { const m = monthOn(start, day); return `${m.number}: ${m.starts_on} to ${m.ends_on}`; });
  assert.deepEqual(starts('2026-04-15', ['2026-04-15', '2026-05-14', '2026-05-15', '2026-12-28']),
    ['1: 2026-04-15 to 2026-05-14', '1: 2026-04-15 to 2026-05-14', '2: 2026-05-15 to 2026-06-14', '9: 2026-12-15 to 2027-01-14']);
  assert.deepEqual(starts('2027-01-31', ['2027-02-27', '2027-02-28', '2027-03-30', '2027-03-31', '2027-04-30']),
    ['1: 2027-01-31 to 2027-02-27', '2: 2027-02-28 to 2027-03-30', '2: 2027-02-28 to 2027-03-30', '3: 2027-03-31 to 2027-04-29', '4: 2027-04-30 to 2027-05-30']);
  assert.deepEqual(starts('2027-12-29', ['2028-02-29', '2029-02-28']), ['3: 2028-02-29 to 2028-03-28', '15: 2029-02-28 to 2029-03-28'], 'a leap year');
  assert.deepEqual(starts('2024-02-29', ['2025-02-28', '2025-03-29']), ['13: 2025-02-28 to 2025-03-28', '14: 2025-03-29 to 2025-04-28']);
  // Every day belongs to one month, and each month starts the day after the last one ended.
  for (const start of ['2026-01-28', '2026-01-29', '2026-01-30', '2026-01-31', '2024-02-29', '2026-12-31']) {
    let month = monthOn(start, start);
    for (let day = start, i = 0; i < 1500; i++, day = addDays(day, 1)) {
      const now = monthOn(start, day);
      assert.ok(now.starts_on <= day && day <= now.ends_on, `${start} ${day}`);
      if (now.number !== month.number) assert.deepEqual([now.number, now.starts_on], [month.number + 1, addDays(month.ends_on, 1)]);
      month = now;
    }
  }
});

test('the browser\'s date is believed only within a day of the server\'s', () => {
  const now = new Date('2026-12-28T23:30:00Z');
  for (const said of ['2026-12-27', '2026-12-28', '2026-12-29']) assert.equal(todayFor(said, now), said);
  for (const said of [null, undefined, '', '2026-12-30', '2025-12-28', 'today', "2026-12-28' OR 1=1"]) assert.equal(todayFor(said, now), '2026-12-28', String(said));
});

const client = { id: 'c', status: 'Active', plan_id: 'p', start_date: '2027-01-01', end_date: '' };
const month = (extra) => ({ id: 'm', number: 1, starts_on: '2027-01-01', ends_on: '2027-01-31', kind: 'full', ...extra });
const made = (doneOn, owed = 8, id = 'm') => Array.from({ length: owed }, (_, i) => ({ id: `${id}${i}`, month_id: id, item: 'Blog', name: `Blog ${i + 1}`, done_on: doneOn[i] ?? '' }));
const onDay = (day, days) => summary(client, [month()], made(days.filter((d) => d <= day).map((d) => `2027-01-${String(d).padStart(2, '0')}`)), `2027-01-${String(day).padStart(2, '0')}`);

test('four ways of working: red only in the last 7 days, or for work left from an earlier month', () => {
  assert.equal(evenPace(8, 13, 31), 3);
  const redDays = (days) => { const red = []; for (let d = 1; d <= 31; d++) if (onDay(d, days).state === 'behind') red.push(d); return red; };
  assert.deepEqual(redDays([4, 8, 12, 16, 20, 24, 28, 31]), [], 'steady');
  assert.deepEqual(redDays(Array(8).fill(21)), [], 'everything on day 21');
  assert.deepEqual(redDays([28, 28, 29, 29, 30, 30, 31, 31]), [25, 26, 27, 28, 29, 30], 'two a day in the last 4 days');
  assert.deepEqual(redDays([3, 6, 10]), [25, 26, 27, 28, 29, 30, 31], 'stopped after 3');
  const day20 = onDay(20, Array(8).fill(21));
  assert.deepEqual([day20.state, day20.month.under, day20.month.days_left], ['under pace', 4, 12]);
  assert.equal(onDay(21, Array(8).fill(21)).state, 'all done');
  assert.equal(onDay(1, []).state, 'on pace');

  const next = month({ id: 'n', number: 2, starts_on: '2027-02-01', ends_on: '2027-02-28' });
  const left = (kind, extra = {}) => summary({ ...client, ...extra }, [month({ kind }), next], [...made(['2027-01-05'], 2), ...made([], 8, 'n')], '2027-02-01');
  assert.deepEqual([left('full').state, left('full').leftovers.map((task) => task.name)], ['behind', ['Blog 2']]);
  assert.deepEqual([left('part').state, left('part').leftovers.length], ['on pace', 0], 'a part month leaves nothing owed');
  assert.equal(left('full', { status: 'Paused' }).state, 'paused', 'paused is never behind');
  assert.equal(summary(client, [month(), next], [...made([], 2), ...made(Array(8).fill('2027-02-01'), 8, 'n')], '2027-02-01').state, 'behind', 'done with this month, but not with the last');
});

test('the end date: the last month says so, one cut short is never behind, and changing it back loses nothing', () => {
  const tasks = made([]);
  const about = (end, today = '2027-01-28') => summary({ ...client, end_date: end }, [month()], tasks, today);
  assert.deepEqual([about('2027-01-31').state, about('2027-01-31').month.is_last], ['behind', true]);
  assert.deepEqual([about('2027-01-29').state, about('2027-01-29').month.is_last, about('2027-01-29').month.ends_on, about('2027-01-29').month.days_left], ['part month', true, '2027-01-29', 2]);
  assert.deepEqual([about('2027-01-20').state, about('2027-01-20').leftovers.length], ['ended', 0]);
  assert.deepEqual([about('2027-06-30').month.is_last, about('').month.ends_on], [false, '2027-01-31']);
});

test('with an end date it says which month of how many, and only while that adds up', () => {
  const on = (extra, { number = 1, starts_on = '2027-01-01', ends_on = '2027-01-31' } = {}) => summary({ ...client, ...extra }, [month({ number, starts_on, ends_on })], [], starts_on).month.of;
  const april = { number: 4, starts_on: '2027-04-01', ends_on: '2027-04-30' };
  assert.deepEqual([on({ end_date: '2027-06-30' }), on({ end_date: '2027-06-30' }, april), on({ end_date: '2027-04-10' }, april), on({ end_date: '2027-01-31' })], [6, 6, 4, 1]);
  assert.equal(on({ end_date: '2027-07-01' }, april), 7, 'one day into a month is one more month');
  assert.equal(on({}), null, 'no end date');
  // The start date was changed after this month was made, so its number counts from another day.
  assert.equal(on({ start_date: '2027-03-01', end_date: '2027-06-30' }, april), null);
  assert.equal(on({ start_date: '2027-04-15', end_date: '2027-06-30' }, april), null);
  assert.equal(summary({ ...client, start_date: '2027-01-31', end_date: '2027-04-29' }, [month({ number: 2, starts_on: '2027-02-28', ends_on: '2027-03-30' })], [], '2027-03-01').month.of, 3, 'a short month');
  // The start date moved from the 15th to the 1st: April has the same number both ways, but not the same days.
  const moved = (row, today, end = '2027-05-10') => { const { is_last, of, number } = summary({ ...client, start_date: '2027-01-01', end_date: end }, [month(row)], [], today).month; return [number, of, is_last]; };
  assert.deepEqual(moved({ number: 4, starts_on: '2027-04-15', ends_on: '2027-05-14' }, '2027-04-20'), [4, null, true]);
  assert.deepEqual(moved({ number: 4, starts_on: '2027-04-15', ends_on: '2027-05-14' }, '2027-04-20', '2027-06-10'), [4, null, false]);
  // The one after it only fills the days left, and ends where the new dates say, so it counts again.
  const rest = { number: 5, starts_on: '2027-05-15', ends_on: '2027-05-31', kind: 'part' };
  assert.deepEqual([moved(rest, '2027-05-20', '2027-05-25'), moved(rest, '2027-05-20', '2027-07-25')], [[5, 5, true], [5, 7, false]]);
});

test('"of how many" never disagrees with "Final month", whatever the dates were changed to', () => {
  const days = ['2027-01-01', '2027-01-15', '2027-01-31', '2027-02-10'];
  let shown = 0;
  for (const was of days) for (const start of days) for (const ahead of [1, 40, 75, 100]) for (let on = 0; on < 120; on += 3) {
    const today = addDays('2027-02-10', on);
    const now = summary({ ...client, start_date: start, end_date: addDays(today, ahead) }, [month(monthOn(was, today))], [], today).month;
    if (now.of === null) { assert.notEqual(was, start, 'the dates never changed, so it always counts'); continue; }
    shown++;
    assert.equal(now.is_last, now.of === now.number, `${was} to ${start}, on ${today}, ${ahead} days left`);
    assert.ok(now.of >= now.number);
  }
  assert.ok(shown > 600);
});

test('"not recorded" is said until a later month has been recorded in full', () => {
  const months = [month({ kind: 'not recorded' }), month({ id: 'n', starts_on: '2027-02-01', ends_on: '2027-02-28' }), month({ id: 'o', starts_on: '2027-03-01', ends_on: '2027-03-31' })];
  assert.equal(summary(client, months, [], '2027-02-10').not_recorded, 1);
  assert.equal(summary(client, months, [], '2027-03-01').not_recorded, 0);
});

// ---- the same, saved in the database, on any day we like ----

let database, db;
const GROWTH = [{ name: 'Blog', monthly: 2 }, { name: 'Report', monthly: 1 }];
beforeEach(async () => { database = await newDatabase('practice', true); ({ db } = database); });
afterEach(() => database.close());
const on = (today, who = 'olive') => openData(db, `${who}@example.com`, 'practice', { today });
const rows = async (text, ...values) => (await db.query(text, values)).rows;
const monthsOf = async (id) => (await rows('SELECT number, starts_on, ends_on, kind FROM months WHERE client_id = $1 ORDER BY starts_on', id)).map((m) => `${m.number} ${m.starts_on} ${m.ends_on} ${m.kind}`);
const see = async (today, id, who) => (await (await on(today, who)).listMonths()).clients.find((one) => one.id === id);
const open = async (today) => (await (await on(today)).openMonths()).opened;
const save = async (today, id, changes, who) => { const [{ version }] = await rows('SELECT version FROM clients WHERE id = $1', id); return (await on(today, who)).saveClient(id, { version, changes }); };
const plan = async (name = 'Growth', items = GROWTH, today = '2027-01-01') => (await on(today)).addPlan({ name, items });
const tick = async (today, task, changes = { done: true }) => (await on(today)).saveTask(task.id, { version: task.version, changes });
async function newClient(today, extra = {}) { return (await on(today)).addClient({ name: 'New Person', plan_id: (await plan()).id, start_date: '2027-01-15', ...extra }); }

test('a new client on their first day gets a full month, with the plan\'s tasks copied in', async () => {
  const { id } = await newClient('2027-01-15', { looked_after_by: 'team-sam' });
  const one = await see('2027-01-15', id, 'sam');
  assert.deepEqual([one.plan, one.looked_after_by, one.is_mine, one.state], ['Growth', 'Sam Staff', true, 'on pace']);
  assert.deepEqual(one.month.tasks.map((task) => task.name), ['Blog 1', 'Blog 2', 'Report']);
  assert.deepEqual(one.month.by_kind, [{ item: 'Blog', owed: 2, done: 0 }, { item: 'Report', owed: 1, done: 0 }]);
  assert.deepEqual([one.month.number, one.month.ends_on, one.month.kind, one.month.plan_name], [1, '2027-02-14', 'full', 'Growth']);
  assert.equal((await see('2027-01-15', id)).is_mine, false);
});

test('someone who has been a client for years starts with the month they are in, as a part month', async () => {
  const p = await plan();
  await save('2026-12-28', 'client-2', { plan_id: p.id });
  assert.deepEqual(await monthsOf('client-2'), ['9 2026-12-15 2027-01-14 part']);
  assert.equal((await see('2027-01-14', 'client-2')).state, 'part month', 'not behind, with a day left and nothing done');
  assert.equal(await open('2027-01-15'), 1);
  assert.deepEqual([(await monthsOf('client-2'))[1], (await see('2027-01-15', 'client-2')).leftovers.length], ['10 2027-01-15 2027-02-14 full', 0]);
});

test('a start date still to come: nothing until then, and then a full month even if nobody looked on the day', async () => {
  const { id } = await newClient('2027-01-02');
  assert.deepEqual([await monthsOf(id), (await see('2027-01-14', id)).state, await open('2027-01-14')], [[], 'not started', 0]);
  assert.equal((await see('2027-01-20', id)).state, 'not opened');
  assert.equal(await open('2027-01-20'), 1);
  assert.deepEqual(await monthsOf(id), ['1 2027-01-15 2027-02-14 full']);
  assert.equal(await open('2027-01-20'), 0, 'only once');
});

test('nobody opened the app for months: those are "not recorded", nothing is owed for them, and the row says how many', async () => {
  const { id } = await newClient('2027-01-15');
  for (const task of (await see('2027-01-20', id)).month.tasks) await tick('2027-01-20', task);
  assert.equal(await open('2027-04-20'), 3);
  assert.deepEqual((await monthsOf(id)).slice(1), ['2 2027-02-15 2027-03-14 not recorded', '3 2027-03-15 2027-04-14 not recorded', '4 2027-04-15 2027-05-14 full']);
  const one = await see('2027-04-20', id);
  assert.deepEqual([one.not_recorded, one.leftovers.length, one.state], [2, 0, 'on pace']);
  await assert.rejects((await on('2027-04-20')).addTasks((await rows("SELECT id FROM months WHERE kind = 'not recorded'"))[0].id, { names: ['X'] }), /not recorded/);
});

test('work left from any earlier month stays until it is ticked or removed', async () => {
  const { id } = await newClient('2027-01-15');
  await open('2027-02-15'); await open('2027-03-15');
  let one = await see('2027-03-15', id);
  assert.deepEqual([one.state, one.leftovers.length, one.leftovers[0].starts_on, one.leftovers[5].starts_on], ['behind', 6, '2027-01-15', '2027-02-15']);
  await tick('2027-03-15', one.leftovers[0]);
  for (const task of one.leftovers.slice(1)) await tick('2027-03-15', task, { removed: true });
  one = await see('2027-03-15', id);
  assert.deepEqual([one.state, one.leftovers.length], ['on pace', 0]);
});

test('ticking, undoing, removing and adding, with who and when, and the same tick twice', async () => {
  const { id } = await newClient('2027-01-15');
  const { month: m } = await see('2027-01-16', id);
  const sam = await on('2027-01-16', 'sam');
  const done = await sam.saveTask(m.tasks[0].id, { version: 1, changes: { done: true } });
  assert.deepEqual([done.done_on, done.done_by, done.version, done.account_id], ['2027-01-16', 'Sam Staff', 2, undefined]);
  assert.deepEqual([(await tick('2027-01-17', done)).version, (await tick('2027-01-17', done)).done_on], [2, '2027-01-16'], 'already done, so nothing changes');
  await assert.rejects(sam.saveTask(done.id, { version: 1, changes: { done: false } }), { status: 409 });
  const undone = await tick('2027-01-17', done, { done: false });
  assert.deepEqual([undone.done_on, undone.done_by], ['', '']);
  const gone = await tick('2027-01-17', undone, { removed: true });
  assert.deepEqual([(await see('2027-01-17', id)).month.owed, (await assert.rejects(tick('2027-01-17', gone), /removed by someone else/))], [2, undefined]);
  await tick('2027-01-17', gone, { removed: false });
  assert.deepEqual(await sam.addTasks(m.id, { names: ['Fix contact form', '  ', 'Call them'] }), { added: 2 });
  const after = (await see('2027-01-17', id)).month;
  assert.deepEqual([after.owed, after.tasks.slice(3).map((task) => [task.item, task.name])], [5, [['', 'Fix contact form'], ['', 'Call them']]]);
  assert.deepEqual((await (await on('2027-01-17')).listHistory({ type: 'task', id: done.id })).items.map((line) => [line.actor_name, line.action, line.record_name]),
    [['Olive Owner', 'put back', 'Blog 1 for New Person'], ['Olive Owner', 'removed', 'Blog 1 for New Person'], ['Olive Owner', 'reopened', 'Blog 1 for New Person'], ['Sam Staff', 'finished', 'Blog 1 for New Person']]);
  for (const names of [[], [' '], ['x'.repeat(201)], [5], 'Blog', Array(501).fill('x')]) await assert.rejects(sam.addTasks(m.id, { names }), { status: 400 });
  for (const changes of [{}, { done: true, removed: true }, { done: 'yes' }, { name: 'X' }]) await assert.rejects(sam.saveTask(done.id, { version: gone.version + 1, changes }), { status: 400 });
  await open('2027-02-15');
  await assert.rejects((await on('2027-02-15')).addTasks(m.id, { names: ['Late'] }), /month is over/);
});

test('a list\'s id that was already used for another client is refused plainly, and adds nothing', async () => {
  const one = await newClient('2027-01-15');
  const two = await (await on('2027-01-15')).addClient({ name: 'Second Person', plan_id: one.plan_id, start_date: '2027-01-15' });
  const monthOf = async ({ id }) => (await see('2027-01-16', id)).month;
  const data = await on('2027-01-16');
  const paste = crypto.randomUUID();
  await data.addTasks((await monthOf(one)).id, { paste, names: ['A'] });
  await assert.rejects(data.addTasks((await monthOf(two)).id, { paste, names: ['B'] }), { status: 409, message: /already added somewhere else/ });
  assert.equal((await monthOf(two)).owed, 3);
  await assert.rejects(data.addTasks((await monthOf(two)).id, { paste: 'short', names: ['B'] }), { status: 400 });
});

test('changing a plan counts from next month, even when nobody had opened this one yet', async () => {
  const p = await plan();
  const { id } = await (await on('2027-01-15')).addClient({ name: 'Ann', plan_id: p.id, start_date: '2027-01-15' });
  const data = await on('2027-02-16'); // their second month began yesterday, and nobody has looked
  await data.savePlan(p.id, { version: 1, changes: { name: 'Growth Plus', items: [{ name: 'Blog', monthly: 4 }] } });
  const now = await see('2027-02-16', id);
  assert.deepEqual([now.plan, now.month.plan_name, now.month.owed, now.month.kind], ['Growth Plus', 'Growth', 3, 'full']);
  await open('2027-03-15');
  assert.deepEqual([(await see('2027-03-15', id)).month.plan_name, (await see('2027-03-15', id)).month.owed], ['Growth Plus', 4]);

  // The same for moving the client to another plan.
  const small = await plan('Small', [{ name: 'Check', monthly: 1 }]);
  await save('2027-04-16', id, { plan_id: small.id });
  assert.deepEqual([(await see('2027-04-16', id)).month.plan_name, (await see('2027-04-16', id)).month.owed], ['Growth Plus', 4]);
  await open('2027-05-15');
  assert.equal((await see('2027-05-15', id)).month.plan_name, 'Small');
});

test('a month that has not started where you are is made again when the plan changes, but never once it is touched', async () => {
  const p = await plan();
  const add = async (name) => (await (await on('2027-01-15')).addClient({ name, plan_id: p.id, start_date: '2027-01-15' })).id;
  const [quiet, ticked, removed, added] = [await add('Quiet'), await add('Ticked'), await add('Removed'), await add('Added')];
  await open('2027-02-15'); // it is already the 15th in Sydney
  const theirs = async (id) => (await see('2027-02-15', id)).month;
  await tick('2027-02-15', (await theirs(ticked)).tasks[0]);
  await tick('2027-02-15', (await tick('2027-02-15', (await theirs(removed)).tasks[0], { removed: true })), { removed: false }); // even undone
  await (await on('2027-02-15')).addTasks((await theirs(added)).id, { names: ['Extra'] });
  await (await on('2027-02-14')).savePlan(p.id, { version: 1, changes: { items: [{ name: 'Blog', monthly: 7 }] } }); // still the 14th here
  await open('2027-02-15');
  assert.deepEqual([(await theirs(quiet)).owed, (await theirs(ticked)).owed, (await theirs(ticked)).done, (await theirs(removed)).owed, (await theirs(added)).owed], [7, 3, 1, 3, 4]);
});

test('a wrong plan or start date put right the same day, before anyone ticks anything', async () => {
  const small = await plan('Small', [{ name: 'Check', monthly: 1 }]);
  const { id } = await newClient('2027-01-20', { plan_id: small.id });
  const { id: right } = await plan('Right');
  await save('2027-01-20', id, { plan_id: right });
  assert.equal((await see('2027-01-20', id)).month.plan_name, 'Right');
  await save('2027-01-20', id, { start_date: '2026-01-05' });
  assert.deepEqual(await monthsOf(id), ['13 2027-01-05 2027-02-04 part']);
  await save('2027-01-21', id, { plan_id: small.id });
  assert.equal((await see('2027-01-21', id)).month.plan_name, 'Right', 'the next day it counts from next month');
});

test('paused partway, a whole month paused, and back again: never red for it', async () => {
  const { id } = await newClient('2027-01-15');
  await save('2027-01-25', id, { status: 'Paused' });
  assert.deepEqual([(await see('2027-02-13', id)).state, await open('2027-03-20')], ['paused', 2]);
  assert.deepEqual(await monthsOf(id), ['1 2027-01-15 2027-02-14 part', '2 2027-02-15 2027-03-14 paused', '3 2027-03-15 2027-04-14 paused']);
  await assert.rejects((await on('2027-03-20')).addTasks((await see('2027-03-20', id)).month.id, { names: ['X'] }), /paused/);
  await save('2027-04-10', id, { status: 'Active' });
  const back = await see('2027-04-10', id);
  assert.deepEqual([back.state, back.month.owed, back.leftovers.length, back.not_recorded], ['part month', 3, 0, 0]);
  await open('2027-04-15');
  assert.deepEqual((await monthsOf(id)).slice(2), ['3 2027-03-15 2027-04-14 part', '4 2027-04-15 2027-05-14 full']);
  await save('2027-04-15', id, { status: 'Paused' }); // on the month's first day, before anything was done
  assert.equal((await monthsOf(id))[3], '4 2027-04-15 2027-05-14 paused');
  await save('2027-04-15', id, { status: 'Active' });
  assert.equal((await monthsOf(id))[3], '4 2027-04-15 2027-05-14 full');
});

test('past clients open no months, are not on the page, and keep the old ones', async () => {
  const { id } = await newClient('2027-01-15');
  await save('2027-02-20', id, { status: 'Past' }); // the second month opens first, as it was
  assert.deepEqual([await see('2027-05-01', id), await open('2027-05-01'), await monthsOf(id)], [undefined, 0, ['1 2027-01-15 2027-02-14 full', '2 2027-02-15 2027-03-14 part']]);
  await save('2027-05-20', id, { status: 'Active' });
  assert.deepEqual((await monthsOf(id)).slice(2).map((line) => line.split(' ').slice(3).join(' ')), ['paused', 'paused', 'part']);
  assert.equal((await see('2027-05-20', id)).not_recorded, 0);
});

test('Trash: months go along, restoring makes a part month, a slip the same day changes nothing, and no work is saved meanwhile', async () => {
  const { id } = await newClient('2027-01-15');
  const [first] = (await see('2027-01-16', id)).month.tasks;
  const trash = async (today) => (await on(today)).moveToTrash('clients', id, { version: (await rows('SELECT version FROM clients WHERE id = $1', id))[0].version });
  const restore = async (today) => (await on(today)).restore('clients', id, { version: (await rows('SELECT version FROM clients WHERE id = $1', id))[0].version });
  await trash('2027-01-16');
  assert.equal(await see('2027-01-16', id), undefined);
  await assert.rejects(tick('2027-01-16', first), /moved to Trash/);
  await assert.rejects((await on('2027-01-16')).addTasks(first.id, { names: ['X'] }), { status: 404 });
  await restore('2027-01-16');
  assert.deepEqual(await monthsOf(id), ['1 2027-01-15 2027-02-14 full']);
  await trash('2027-01-16');
  await db.query("UPDATE clients SET deleted_at = '2026-01-01T00:00:00.000Z' WHERE id = $1", [id]);
  assert.equal(await open('2027-03-20'), 0);
  await restore('2027-04-20');
  assert.deepEqual(await monthsOf(id), ['1 2027-01-15 2027-02-14 part', '2 2027-02-15 2027-03-14 not recorded', '3 2027-03-15 2027-04-14 not recorded', '4 2027-04-15 2027-05-14 part']);
  const back = await see('2027-04-20', id);
  assert.deepEqual([back.state, back.leftovers.length], ['part month', 0], 'nothing is owed for the month they went in Trash');
});

test('Trash does not excuse work from a month that was over before', async () => {
  const { id } = await newClient('2027-01-15');
  const data = await on('2027-03-01');
  await data.moveToTrash('clients', id, { version: 1 }); // opens the second month first
  await db.query("UPDATE clients SET deleted_at = '2027-03-01T12:00:00.000Z' WHERE id = $1", [id]);
  await (await on('2027-04-20')).restore('clients', id, { version: 2 });
  assert.deepEqual([(await monthsOf(id)).slice(0, 2), (await see('2027-04-20', id)).leftovers.length], [['1 2027-01-15 2027-02-14 full', '2 2027-02-15 2027-03-14 part'], 3]);
});

test('an end date that has passed, then cleared or moved: the month it cut short stays a part one. One still to come is undone with nothing lost', async () => {
  for (const end of ['', '2027-12-31']) {
    const { id } = await (await on('2027-01-15')).addClient({ name: `Ends ${end}`, plan_id: (await rows('SELECT id FROM plans'))[0]?.id ?? (await plan()).id, start_date: '2027-01-15' });
    await save('2027-01-16', id, { end_date: '2027-01-25' });
    await save('2027-01-17', id, { end_date: '' });
    assert.deepEqual(await monthsOf(id), ['1 2027-01-15 2027-02-14 full']);
    await save('2027-01-18', id, { end_date: '2027-01-25' });
    await save('2027-02-20', id, { end_date: end });
    const one = await see('2027-02-20', id);
    assert.deepEqual([(await monthsOf(id))[0], one.leftovers.length, one.state], ['1 2027-01-15 2027-02-14 part', 0, 'part month']);
  }
});

test('no task is added once their last day has passed, because nobody would see it. On the last day it still is', async () => {
  const { id } = await newClient('2027-01-15');
  const { month } = await see('2027-01-20', id);
  await save('2027-01-20', id, { end_date: '2027-01-25' });
  await (await on('2027-01-25')).addTasks(month.id, { names: ['Goodbye note'] });
  assert.equal((await see('2027-01-25', id)).month.owed, 4);
  await assert.rejects((await on('2027-01-26')).addTasks(month.id, { names: ['Too late'] }), { status: 400, message: /last day has passed/ });
  assert.equal((await rows('SELECT id FROM tasks WHERE month_id = $1', month.id)).length, 4);
  await save('2027-01-26', id, { end_date: '' });
  await (await on('2027-01-26')).addTasks(month.id, { names: ['Staying'] });
  assert.equal((await see('2027-01-26', id)).month.owed, 5);
});

test('extra tasks never change the pace, but still show, count and carry over', async () => {
  const { id } = await newClient('2027-01-15');
  const { month: m } = await see('2027-02-09', id);
  for (const task of m.tasks) await tick('2027-02-09', task);
  assert.equal((await see('2027-02-09', id)).state, 'all done');
  await (await on('2027-02-09')).addTasks(m.id, { names: ['A', 'B', 'C', 'D', 'E'] });
  let one = await see('2027-02-13', id);
  assert.deepEqual([one.state, one.month.owed, one.month.done, one.month.under, one.month.even_pace], ['on pace', 8, 3, 0, 2]);
  for (const task of one.month.tasks.slice(3)) await tick('2027-02-13', task);
  for (const task of (await see('2027-02-13', id)).month.tasks.slice(0, 3)) await tick('2027-02-13', task, { done: false });
  one = await see('2027-02-13', id);
  assert.deepEqual([one.state, one.month.done, one.month.under, one.month.even_pace], ['behind', 5, 2, 7], 'and extras don\'t stand in for the plan\'s own work');
  await tick('2027-02-13', one.month.tasks[7], { done: false });
  for (const task of one.month.tasks.slice(0, 3)) await tick('2027-02-13', task);
  await open('2027-02-15');
  one = await see('2027-02-15', id);
  assert.deepEqual([one.state, one.leftovers.map((task) => task.name)], ['behind', ['E']]);
});

test('active again before they have a plan: the paused month fills in once they get one', async () => {
  const { id, plan_id: planId } = await newClient('2027-01-15');
  await save('2027-01-20', id, { status: 'Paused' });
  await open('2027-02-16');
  await save('2027-02-17', id, { plan_id: '' });
  await save('2027-02-18', id, { status: 'Active' });
  assert.equal((await monthsOf(id))[1], '2 2027-02-15 2027-03-14 paused');
  await save('2027-02-19', id, { plan_id: planId });
  const one = await see('2027-02-19', id);
  assert.deepEqual([(await monthsOf(id))[1], one.month.owed, one.state], ['2 2027-02-15 2027-03-14 part', 3, 'part month']);
});

test('active again with a start date still to come: nothing is owed until that day, and then a full month', async () => {
  // Later than the paused month, and inside it.
  for (const [start, before, first] of [['2027-07-10', '2027-07-09', '2027-07-10 2027-08-09'], ['2027-06-20', '2027-06-19', '2027-06-20 2027-07-19']]) {
    const { id } = await (await on('2027-06-01')).addClient({ name: `Back ${start}`, status: 'Paused', plan_id: (await rows('SELECT id FROM plans'))[0]?.id ?? (await plan()).id, start_date: '2027-06-01' });
    assert.deepEqual(await monthsOf(id), ['1 2027-06-01 2027-06-30 paused']);
    await save('2027-06-10', id, { status: 'Active', start_date: start });
    assert.equal((await rows('SELECT id FROM tasks WHERE client_id = $1', id)).length, 0, start);
    for (const day of ['2027-06-10', before]) { await open(day); const one = await see(day, id); assert.deepEqual([one.state, one.month], ['not started', null], `${start}, seen on ${day}`); }
    await open(start);
    assert.deepEqual([(await monthsOf(id)).at(-1), (await see(start, id)).month.owed], [`1 ${first} full`, 3], start);
  }
  // The date was a slip: put back, they are in the month they were in, as a part one.
  const { id } = await (await on('2027-06-01')).addClient({ name: 'Slip', status: 'Paused', plan_id: (await rows('SELECT id FROM plans'))[0].id, start_date: '2027-06-01' });
  await save('2027-06-10', id, { status: 'Active', start_date: '2027-07-10' });
  await save('2027-06-11', id, { start_date: '2027-06-01' });
  assert.deepEqual([await monthsOf(id), (await see('2027-06-11', id)).month.owed], [['1 2027-06-01 2027-06-30 part'], 3]);
});

test('pausing where it is still yesterday: a month someone already ticked in, further east, is a part one too', async () => {
  const { id } = await newClient('2027-01-15');
  await open('2027-02-15');
  await tick('2027-02-15', (await see('2027-02-15', id)).month.tasks[0]);
  await save('2027-02-14', id, { status: 'Paused' });
  assert.deepEqual(await monthsOf(id), ['1 2027-01-15 2027-02-14 part', '2 2027-02-15 2027-03-14 part']);
  await save('2027-02-15', id, { status: 'Active' });
  assert.equal((await see('2027-02-15', id)).month.done, 1);
});

test('delete forever takes the months, the tasks and their words in the history, and nobody else\'s', async () => {
  const { id } = await newClient('2027-01-15');
  const { id: other } = await (await on('2027-01-15')).addClient({ name: 'Stays', plan_id: (await rows('SELECT id FROM plans'))[0].id, start_date: '2027-01-15' });
  const data = await on('2027-01-16');
  await data.addTasks((await see('2027-01-16', id)).month.id, { names: ['Secret thing'] });
  await tick('2027-01-16', (await see('2027-01-16', other)).month.tasks[0]);
  await data.moveToTrash('clients', id, { version: 1 });
  await data.erase('clients', id, { version: 2 });
  assert.deepEqual(await rows('SELECT DISTINCT client_id FROM months UNION SELECT client_id FROM tasks'), [{ client_id: other }]);
  assert.doesNotMatch(JSON.stringify(await rows('SELECT * FROM activity')), /Secret thing|New Person/);
  assert.match(JSON.stringify(await rows('SELECT * FROM activity')), /Blog 1 for Stays/);
  // Emptying Trash uses the same code. The clients there have months too.
  await data.moveToTrash('clients', other, { version: 1 });
  assert.deepEqual(await data.emptyTrash({ items: [{ type: 'clients', id: other, version: 2 }] }), { erased: 1, left: 0 });
  assert.deepEqual([(await rows('SELECT id FROM months')).length, (await rows('SELECT id FROM tasks')).length], [0, 0]);
});

test('a date that is cleared while a month is running never stops the page from opening', async () => {
  const { id } = await newClient('2027-01-15', { end_date: '2027-06-14' });
  assert.deepEqual([(await see('2027-01-20', id)).month.number, (await see('2027-01-20', id)).month.of], [1, 5]);
  await save('2027-01-20', id, { start_date: '' });
  const one = await see('2027-01-20', id);
  assert.deepEqual([one.month.number, one.month.of, one.month.owed], [1, null, 3], 'the month stays, without "of how many"');
  // Every mix of missing dates and plan, on days in the month, after it and after the end.
  const [{ plan_id: planId }] = await rows('SELECT plan_id FROM clients WHERE id = $1', id);
  for (const start of ['', '2027-01-15']) for (const end of ['', '2027-01-25', '2027-06-14']) for (const plan_id of ['', planId]) for (const status of ['Active', 'Paused']) {
    await save('2027-01-21', id, { start_date: start, end_date: end, plan_id, status });
    for (const day of ['2027-01-21', '2027-02-20', '2027-07-01']) {
      const mine = await see(day, id);
      assert.ok(mine.state, `${start} ${end} ${plan_id} ${status} ${day}`);
      if (!start && mine.month) assert.equal(mine.month.of, null);
    }
    await open('2027-01-21');
  }
});

test('the start date changed later: opened months stay, and the next one ends where the new dates say', async () => {
  const { id } = await newClient('2027-01-15');
  await save('2027-01-20', id, { start_date: '2027-01-01' });
  await open('2027-02-15'); await open('2027-03-01');
  assert.deepEqual(await monthsOf(id), ['1 2027-01-15 2027-02-14 full', '2 2027-02-15 2027-02-28 part', '3 2027-03-01 2027-03-31 full']);
  // Opened just by looking on the 16th, so a plan changed that day doesn't touch it, short or not.
  await save('2027-03-20', id, { start_date: '2027-01-10' });
  await open('2027-04-05');
  const small = await plan('Small', [{ name: 'Check', monthly: 1 }]);
  await save('2027-04-05', id, { plan_id: small.id });
  assert.deepEqual([(await monthsOf(id))[3], (await see('2027-04-05', id)).month.plan_name], ['3 2027-04-01 2027-04-09 part', 'Growth']);
});

test('nothing opens after the end date, which can\'t be before the start', async () => {
  const { id } = await newClient('2027-01-15', { end_date: '2027-03-14' });
  await open('2027-02-15');
  assert.equal((await see('2027-02-15', id)).month.is_last, true);
  assert.equal(await open('2027-03-15'), 0);
  await save('2027-03-16', id, { end_date: '' });
  assert.equal(await open('2027-03-16') + (await monthsOf(id)).length, 3, 'and it carries on if the end date is taken off');
  await assert.rejects(save('2027-03-16', id, { end_date: '2027-01-14' }), /before the start/);
  await assert.rejects(save('2027-03-16', id, { start_date: '2027-05-01', end_date: '2027-04-01' }), /before the start/);
});

test('a client with no plan or no start date is still on the page, last, and has no months', async () => {
  const p = await plan();
  await save('2027-01-20', 'client-2', { plan_id: p.id, start_date: '' });
  await save('2027-01-20', 'client-4', { plan_id: p.id });
  const { clients } = await (await on('2027-01-20')).listMonths();
  assert.deepEqual(clients.map((one) => [one.name, one.state]), [['Dev Hart', 'part month'], ['Cleo Park', 'paused'], ['Ada Lark', 'not set up'], ['Ben Moss', 'not set up']]);
});

test('plans: the owner makes and changes them, and each value is checked', async () => {
  const data = await on('2027-01-01');
  const p = await plan();
  assert.deepEqual(p.items, GROWTH);
  const refused = [{ name: 'A' }, { items: GROWTH }, { name: '', items: GROWTH }, { name: 'A', items: [] }, { name: 'A', items: [{ name: 'Blog' }] }, { name: 'A', items: [{ name: 'Blog', monthly: 0 }] },
    { name: 'A', items: [{ name: 'Blog', monthly: 1.5 }] }, { name: 'A', items: [{ name: 'Blog', monthly: 201 }] }, { name: 'A', items: [{ name: 'Blog', monthly: 1 }, { name: 'blog', monthly: 1 }] },
    { name: 'A', items: [{ name: 'Blog', monthly: 150 }, { name: 'Post', monthly: 150 }] }, { name: 'A', items: [null] }, { name: 'A', items: [{ name: 'B', monthly: 1, account_id: 'x' }] }];
  for (const bad of refused) await assert.rejects(data.addPlan(bad), { status: 400 }, JSON.stringify(bad));
  await assert.rejects(data.addPlan({ name: 'GROWTH', items: GROWTH }), { status: 409 });
  assert.equal((await data.savePlan(p.id, { version: 1, changes: { name: 'Growth', items: GROWTH } })).version, 1, 'nothing changed');
  await data.savePlan(p.id, { version: 1, changes: { active: false } });
  await assert.rejects(save('2027-01-01', 'client-2', { plan_id: p.id }), /isn't offered/);
  await data.savePlan(p.id, { version: 2, changes: { active: true, items: [{ name: 'Report', monthly: 2 }] } });
  assert.deepEqual((await data.listPlans()).map((one) => [one.name, one.active, one.items]), [['Growth', 1, [{ name: 'Report', monthly: 2 }]]]);
  const [line] = (await data.listHistory({ type: 'plan', id: p.id })).items;
  assert.deepEqual([line.before.work, line.after.work], ['Blog 2, Report 1', 'Report 2']);
});

test('a plan is saved when its tasks change but read the same in one line', async () => {
  const p = await plan('Odd names', [{ name: 'Blog 1, Photo', monthly: 2 }]);
  const items = [{ name: 'Blog', monthly: 1 }, { name: 'Photo', monthly: 2 }];
  const { id } = await (await on('2027-01-15')).addClient({ name: 'New Person', plan_id: p.id, start_date: '2027-01-15' });
  assert.deepEqual((await (await on('2027-01-20')).savePlan(p.id, { version: 1, changes: { items } })).items, items);
  assert.deepEqual((await (await on('2027-01-20')).listPlans())[0].items, items);
  await open('2027-02-15');
  assert.deepEqual((await see('2027-02-15', id)).month.tasks.map((task) => task.name), ['Blog', 'Photo 1', 'Photo 2']);
  const saved = await (await on('2027-02-16')).savePlan(p.id, { version: 2, changes: { items: items.map(({ name, monthly }) => ({ monthly, name })) } });
  assert.equal(saved.version, 2, 'the same tasks again change nothing');
});

test('the history shows a plan and a teammate by name', async () => {
  const p = await plan();
  await save('2027-01-20', 'client-2', { plan_id: p.id, looked_after_by: 'team-sam' });
  await save('2027-01-20', 'client-2', { plan_id: '', looked_after_by: 'team-olive' });
  const [latest, first] = (await (await on('2027-01-20')).listHistory({ type: 'client', id: 'client-2' })).items;
  assert.deepEqual([first.before, first.after], [{ plan: '', looked_after: '' }, { plan: 'Growth', looked_after: 'Sam Staff' }]);
  assert.deepEqual([latest.before, latest.after], [{ plan: 'Growth', looked_after: 'Sam Staff' }, { plan: '', looked_after: 'Olive Owner' }]);
});

// ---- through the published app ----

test('the published app: a member can do the work but not change plans, and another business sees and touches nothing', async () => {
  const app = await openApp();
  try {
    await app.db.query(OTHER_BUSINESS);
    const zed = await app.as('zed@example.com');
    const p = (await app.owner.post('/plans', { name: 'Growth', items: GROWTH })).body;
    assert.deepEqual([(await app.staff.post('/plans', { name: 'Mine', items: GROWTH })).status, (await app.staff.patch(`/plans/${p.id}`, { version: 1, changes: { name: 'X' } })).status, (await app.staff.get('/plans')).body.length], [403, 403, 1]);
    assert.deepEqual((await app.staff.get('/people')).body, [{ id: 'team-olive', name: 'Olive Owner' }, { id: 'team-sam', name: 'Sam Staff' }]);
    assert.equal((await app.staff.patch('/clients/client-2', { version: 1, changes: { plan_id: p.id } })).status, 200);
    const mine = (await app.staff.get('/months')).body.clients.find((one) => one.id === 'client-2');
    const [task] = mine.month.tasks;
    assert.doesNotMatch(JSON.stringify((await app.staff.get('/months')).body), /account_id|staff_notes|@example/);

    assert.deepEqual([(await zed.get('/plans')).body, (await zed.get('/people')).body.map((one) => one.name)], [[], ['Zed Other']]);
    assert.deepEqual((await zed.get('/months')).body.clients.map((one) => one.name), ['Other Client']);
    assert.equal((await zed.patch(`/tasks/${task.id}`, { version: 1, changes: { done: true } })).status, 404);
    assert.equal((await zed.post(`/months/${mine.month.id}/tasks`, { names: ['X'] })).status, 404);
    assert.equal((await zed.patch(`/plans/${p.id}`, { version: 1, changes: { name: 'X' } })).status, 404);
    assert.equal((await zed.patch('/clients/other-client', { version: 1, changes: { plan_id: p.id } })).status, 400);
    assert.equal((await zed.patch('/clients/other-client', { version: 1, changes: { looked_after_by: 'team-sam' } })).status, 400);
    assert.deepEqual([(await zed.post('/months/open', {})).body, (await app.staff.patch(`/tasks/${task.id}`, { version: 1, changes: { done: true } })).status], [{ opened: 0 }, 200]);
    assert.equal((await app.raw('/api/months')).status, 401);
  } finally { await app.close(); }
});

test('a full copy brings plans, months and tasks back exactly, an older copy still loads, and one with a piece missing is refused', async () => {
  const { id } = await newClient('2027-01-15', { looked_after_by: 'team-sam', end_date: '2027-12-31' });
  const [first, second] = (await see('2027-01-16', id)).month.tasks;
  await tick('2027-01-16', first); await tick('2027-01-16', second, { removed: true });
  await open('2027-04-20');
  const copy = await (await on('2027-04-20')).exportAll();
  assert.deepEqual([copy.counts.plans, copy.counts.plan_items, copy.counts.months, copy.counts.tasks], [1, 2, 4, 6]);
  const folder = mkdtempSync(join(tmpdir(), 'client-board-'));
  const check = (content) => {
    writeFileSync(join(folder, 'copy.json'), JSON.stringify(content));
    return spawnSync(process.execPath, ['scripts/restore-check.mjs', join(folder, 'copy.json')], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, CLIENT_BOARD_BACKUPS: folder } });
  };
  try {
    const good = check(copy);
    assert.equal(good.status, 0, good.stderr);
    assert.match(good.stdout, /months: 4 in the file, 4 restored.*\n.*tasks: 6 in the file, 6 restored/);
    const empty = await newDatabase('practice', false);
    try {
      await empty.db.query(readFileSync(join(folder, readdirSync(folder).find((name) => name.endsWith('.sql'))), 'utf8'));
      for (const table of ['plans', 'plan_items', 'months', 'tasks', 'clients']) {
        const read = async (from) => (await from.query(`SELECT * FROM ${table} ORDER BY id`)).rows;
        assert.deepEqual(await read(empty.db), await read(db), table);
      }
      const there = await openData(empty.db, 'olive@example.com', 'practice', { today: '2027-05-15' });
      assert.equal((await there.openMonths()).opened, 1, 'and the months carry on from there');
    } finally { await empty.close(); }

    // The same file with things taken out, as an older app would have made it, or as damage would leave it.
    const without = async ({ tables = false, fields = false, listed = true, ...rest }) => {
      const one = { ...structuredClone(copy), ...rest };
      if (tables) for (const table of ['plans', 'plan_items', 'months', 'tasks']) { delete one.tables[table]; delete one.counts[table]; }
      if (fields) for (const row of one.tables.clients) { delete row.plan_id; delete row.looked_after_by; delete row.end_date; }
      if (listed) return check(await seal(one));
      const { changes: _, fingerprint: __, ...older } = one;
      return check({ ...older, format: 'client-board-export-2' });
    };
    const before = copy.changes.filter((name) => name !== '0003_monthly_tasks.sql');
    assert.equal(before.length, copy.changes.length - 1);
    const loads = async (what, parts) => { const { status, stdout, stderr } = await without(parts); assert.equal(status, 0, `${what}: ${stderr}`); assert.match(stdout, /months: this copy is from before that table/, what); };
    const refuses = async (what, parts, why) => { const { status, stderr } = await without(parts); assert.equal(status, 1, what); assert.match(stderr, why, what); };
    await loads('a copy from before monthly tasks', { tables: true, fields: true, changes: before });
    await loads('one from before copies had a list', { tables: true, fields: true, listed: false });
    await refuses('its list says there should be months', { tables: true, fields: true }, /incomplete.*plans, plan_items, months, tasks/);
    await refuses('no list, but its clients have plans', { tables: true, listed: false }, /incomplete.*plans, plan_items, months, tasks/);
    await refuses('months that its list says can\'t be there', { changes: before }, /damaged/);
  } finally { rmSync(folder, { recursive: true }); }
});
