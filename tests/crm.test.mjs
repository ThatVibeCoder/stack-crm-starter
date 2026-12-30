// The commands for monthly tasks, run the way Claude would run them, against the app `npm start` runs.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { ROOT, cleanEnv } from '../scripts/lib.mjs';
import { startDatabase } from '../scripts/local-database.mjs';
import { addMadeUpMonths } from '../scripts/made-up-months.mjs';
import { migrate } from '../scripts/migrate.mjs';
import { folder, freePort, start } from './start-app.mjs';

const day = (count) => { const d = new Date(); d.setDate(d.getDate() + count); return d.toLocaleDateString('en-CA'); };
const state = join(folder, 'crm');
const note = join(state, 'open-at.json');
let app;

const crm = (...words) => withInput('', ...words);
function withInput(input, ...words) {
  const child = spawn(process.execPath, [`${ROOT}scripts/crm.mjs`, ...words], { env: cleanEnv({ CLIENT_BOARD_STATE: state }) });
  child.stdin.end(input);
  let said = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => { said += data; });
  return new Promise((resolve) => child.once('close', (status) => resolve({ status, said })));
}
const works = async (...words) => { const { status, said } = await crm(...words); assert.equal(status, 0, said); return said; };
const refuses = async (about, ...words) => { const { status, said } = await crm(...words); assert.equal(status, 1, said); assert.match(said, about); };
const everything = async () => {
  const { port } = JSON.parse(readFileSync(note, 'utf8'));
  const get = (path) => fetch(`http://127.0.0.1:${port}/api/${path}`, { headers: { cookie: 'made_up_login=owner', 'x-today': day(0) } }).then((response) => response.text());
  return Promise.all(['clients', 'plans', 'months'].map(get));
};

before(async () => {
  mkdirSync(state, { recursive: true });
  const { db, close } = await startDatabase({ folder: join(state, 'data') });
  await migrate(db, 'local');
  await db.query(readFileSync(`${ROOT}scripts/made-up-data.sql`, 'utf8'));
  await addMadeUpMonths(db, 'local', day(0));
  await db.query(['twin-1', 'twin-2'].map((id) => `INSERT INTO clients (id, account_id, name, start_date, created_at, updated_at) VALUES ('${id}', 'acct-demo', 'Twin Tess', '${day(-40)}', 'x', 'x');`).join('\n'));
  await close();
  app = await start(`${ROOT}scripts/start.mjs`, /Ready: \S+/, { PORT: String(await freePort()), CLIENT_BOARD_STATE: state });
  assert.match(app.output, /Ready/);
});
after(() => app?.stop());

test('the month, whoever is behind first, and one client\'s tasks', async () => {
  assert.match(await works('month'), /^BEHIND: Ada Lark \| Growth \| 3 of 8 done, day \d+ of \d+ \| 1 from an earlier month \| Sam Staff\n/);
  assert.match(await works('month', 'ben moss'), /4 of 8 done[^]*\[x\] Blog 1 \(Olive Owner, [\d-]+\)[^]*\[ \] Blog 5\n/);
});

test('done and add, and running either one again changes nothing', async () => {
  assert.match(await works('done', 'Ben Moss', 'Blog 5'), /^Done: Ben Moss, Blog 5, /);
  assert.match(await works('add', 'Ben Moss', 'Fix contact form', 'Blog 1'), /: Fix contact form\n$/);
  assert.match(await works('month', 'Ben Moss'), /5 of 9 done[^]*\[x\] Blog 5[^]*\[ \] Fix contact form\n$/);
  const saved = await everything();
  assert.match(await works('done', 'Ben Moss', 'blog 5'), /Nothing to change/);
  assert.match(await works('add', 'Ben Moss', 'fix contact form'), /Nothing to add/);
  assert.deepEqual(await everything(), saved);
});

test('two that match, a wrong name or a wrong word: it says so and changes nothing', async () => {
  const saved = await everything();
  await refuses(/2 clients called "Twin Tess", so nothing was changed:\n  Twin Tess, started/, 'add', 'Twin Tess', 'X');
  await refuses(/2 tasks called "Google post 3", so nothing was changed:\n  Google post 3, [\d-]+ to [\d-]+\n  Google post 3, /, 'done', 'Ada Lark', 'Google post 3');
  await refuses(/no client called "Ada" here\. Did you mean:\n  Ada Lark/, 'done', 'Ada', 'Blog 4');
  await refuses(/no task called "Blog 9"/, 'done', 'Ada Lark', 'Blog 9');
  await refuses(/Cleo Park has no month to add to right now \(paused\)/, 'add', 'Cleo Park', 'X');
  for (const words of [['erase', 'Ada Lark'], ['done', 'Ada Lark'], ['add', 'Ada Lark'], ['constructor'], ['month', '--url', 'https://example.com']]) await refuses(/What you can ask for/, ...words);
  assert.deepEqual(await everything(), saved);

  const { leftovers: [old] } = JSON.parse(saved[2]).clients.find((client) => client.name === 'Ada Lark');
  assert.match(await works('done', 'Ada Lark', 'Google post 3', '--month', old.starts_on), new RegExp(`^Done: Ada Lark, Google post 3, ${old.starts_on}`));
  assert.doesNotMatch(await works('month', 'Ada Lark'), /earlier month/);
});

test('a name can\'t pass itself off as another line, or send the terminal a code', async () => {
  const { port } = JSON.parse(readFileSync(note, 'utf8'));
  const send = async (method, path, body) => {
    const response = await fetch(`http://127.0.0.1:${port}/api/${path}`, { method, headers: { cookie: 'made_up_login=owner', 'x-client-board': '1', 'x-today': day(0) }, body: body && JSON.stringify(body) });
    assert.equal(response.status, 200);
    return response.json();
  };
  const trick = 'Real\n  [x] Fake (Olive Owner)\r\u001b[2J\u009b31m\u2028\u2029\u0085\u202eend';
  const bad = /[^\P{Cc}\n]|[\u2028\u2029\u202e]/u; // any control character but the new lines we print ourselves
  const { month } = (await send('GET', 'months')).clients.find((one) => one.name === 'Faye Lund');
  await send('POST', `months/${month.id}/tasks`, { names: [`Task ${trick}`] });
  for (const id of [1, 2]) await send('POST', 'clients', { name: `Client ${trick}`, business: `Shop ${trick}`, email: `trick${id}@example.com` });

  const list = await works('month', 'Faye Lund');
  assert.doesNotMatch(list, bad);
  assert.equal(list.split('\n').filter((line) => /^\s*\[x\]/.test(line)).length, 4, 'only the four that are really done');
  assert.match(list, /\n  \[ \] Task Real {3}\[x\] Fake/);
  const all = await works('month');
  assert.doesNotMatch(all, bad);
  assert.equal(all.trim().split('\n').length, (await send('GET', 'months')).clients.length, 'one line each');

  // In the messages too: two that match, one that is close, and what was typed.
  for (const words of [['month', `Client ${trick}`], ['month', 'Client Real'], ['done', 'Faye Lund', 'Task Real'], ['done', 'Faye Lund', `Nope ${trick}`], ['month', `--${trick}`]]) {
    const { status, said } = await crm(...words);
    assert.equal(status, 1);
    assert.doesNotMatch(said, bad);
    assert.doesNotMatch(said, /^\s*\[x\]/m);
  }
  const done = await works('done', 'Faye Lund', `Task ${trick}`); // and it can still be picked
  assert.match(done, /^Done: Faye Lund, Task Real/);
  assert.doesNotMatch(done, bad);
});

test('it never follows the app to another address, and says so when it can\'t read an answer', async () => {
  let page = false;
  const real = readFileSync(note, 'utf8');
  const asked = [];
  const other = createServer((request, response) => {
    asked.push(request.url);
    if (request.url === '/made-up-login') response.setHeader('x-started-as', 'word');
    else if (!page) response.writeHead(307, { location: '/elsewhere' });
    response.end(page ? '<h1>Not JSON</h1>' : '');
  });
  await new Promise((resolve) => other.listen(0, '127.0.0.1', resolve));
  try {
    writeFileSync(note, JSON.stringify({ port: other.address().port, word: 'word' }));
    assert.equal((await crm('month')).status, 1);
    assert.deepEqual(asked, ['/made-up-login', '/api/months']);
    page = true;
    await refuses(/The app gave an answer this can't read\./, 'month');
  } finally { writeFileSync(note, real); other.closeAllConnections(); other.close(); }
});

async function asStaff(path) {
  const { port } = JSON.parse(readFileSync(note, 'utf8'));
  return (await fetch(`http://127.0.0.1:${port}/api/${path}`, { headers: { cookie: 'made_up_login=staff' } })).json();
}

test('the local examples link two clients and a lead, with one of two promises already a task', async () => {
  const calls = await asStaff('meetings');
  assert.deepEqual(calls.map((row) => row.client_id ?? row.lead_id), ['client-1', 'lead-3', 'client-2']);
  const promises = calls[0].promises.split('\n');
  assert.equal(promises.length, 2);
  assert.deepEqual(calls[0].tasked, [{ promise: promises[0], trashed: false }]);
  const { items } = await asStaff('to_dos');
  assert.deepEqual(items.map((task) => [task.name, task.meeting_id, task.client_id]), [[promises[0], calls[0].id, calls[0].client_id]]);
});

test('meeting uses one local record, names its agent and never prints the private input', async () => {
  const add = (input, ...args) => withInput(input, 'meeting', ...args);
  const privateText = 'Private line one\nPrivate line two';
  const body = JSON.stringify({ title: 'Review', staff_notes: privateText, promises: 'Call back\nSend draft' });
  for (const args of [['client', 'Twin Tess', '--agent', 'Helper'], ['lead', 'Unknown', '--agent', 'Helper'], ['client', 'Ada Lark']]) {
    assert.equal((await add(body, ...args)).status, 1);
  }
  const who = ['client', 'Ada Lark', '--agent', 'Helper'];
  const bad = await add('Private invalid input', ...who);
  assert.equal(bad.status, 1);
  assert.doesNotMatch(bad.said, /Private/);
  assert.deepEqual(await add(body, ...who), { status: 0, said: 'Meeting saved.\n' });
  assert.equal((await add(body, 'lead', 'Finn Abbott', '--agent', 'Helper')).status, 0);
  const calls = (await asStaff('meetings')).filter((row) => row.title === 'Review');
  assert.equal(calls.length, 2);
  assert.ok(calls.some((row) => row.client_id === 'client-1') && calls.some((row) => row.lead_id === 'lead-1'));
  assert.ok(calls.every((row) => row.staff_notes === privateText && row.meeting_date === day(0)));
  const history = await asStaff('history');
  assert.ok(history.items.some((line) => line.action === 'had Helper add'));
  assert.doesNotMatch(JSON.stringify(history), /Private/);
});

test('a local job pipes reports to the running app without printing its notes', async () => {
  const send = (step, body) => withInput(JSON.stringify(body), 'execution', step);
  const first = { run_id: 'week-1', name: 'Monday lead report', team: 'Sales Team', automation: 'monday-report' };
  const last = { run_id: first.run_id, result: 'Done', note: 'Private line one\nLine two' };
  for (const [step, report] of [['start', first], ['start', first], ['finish', last], ['finish', last]]) {
    assert.deepEqual(await send(step, report), { status: 0, said: 'Execution report saved.\n' });
  }
  const bad = await send('finish', { ...last, url: 'file:///private' });
  assert.equal(bad.status, 1);
  assert.doesNotMatch(bad.said, /Private/);
  assert.equal((await send('start', { ...first, account_id: 'other' })).status, 1);
  const rows = await asStaff('executions');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].note, last.note);
  assert.equal(rows[0].result, last.result);
});

test('it only talks to the app npm start is running, never to another program at that address', async () => {
  const real = readFileSync(note, 'utf8');
  const asked = [];
  const other = createServer((request, response) => { asked.push(request.url); response.end('{}'); });
  await new Promise((resolve) => other.listen(0, '127.0.0.1', resolve));
  try {
    writeFileSync(note, JSON.stringify({ port: other.address().port, word: 'old' }));
    await refuses(/The app isn't running/, 'done', 'Ben Moss', 'Google post 1');
    assert.deepEqual(asked, ['/made-up-login'], 'nothing about a client was sent');
    writeFileSync(note, JSON.stringify({ port: '80@example.com', word: 'x' }));
    await refuses(/The app isn't running/, 'month');
  } finally { writeFileSync(note, real); other.closeAllConnections(); other.close(); }
  await app.stop();
  if (process.platform !== 'win32') assert.equal(existsSync(note), false, 'the note goes when the app stops');
  await refuses(/The app isn't running/, 'month');
});
