// The commands for monthly tasks, run the way Claude would run them, against the app `npm start` runs.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { ROOT, cleanEnv } from '../scripts/lib.mjs';
import { startDatabase } from '../scripts/local-database.mjs';
import { migrate } from '../scripts/migrate.mjs';
import { folder, freePort, start } from './start-app.mjs';

const day = (count) => { const d = new Date(); d.setDate(d.getDate() + count); return d.toLocaleDateString('en-CA'); };
const state = join(folder, 'crm');
const note = join(state, 'open-at.json');
let app;

function crm(...words) {
  const child = spawn(process.execPath, [`${ROOT}scripts/crm.mjs`, ...words], { env: cleanEnv({ CLIENT_BOARD_STATE: state }) });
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
  const { db, close } = await startDatabase({ folder: join(state, 'data') });
  await migrate(db, 'local');
  await db.query(readFileSync(`${ROOT}scripts/made-up-data.sql`, 'utf8'));
  const person = (id, name) => `INSERT INTO clients (id, account_id, name, start_date, created_at, updated_at) VALUES ('${id}', 'acct-demo', '${name}', '${day(-40)}', 'x', 'x');`;
  const month = (id, number, from, to) => `INSERT INTO months (id, account_id, client_id, number, starts_on, ends_on, kind, plan_name, touched) VALUES ('${id}', 'acct-demo', 'olga', ${number}, '${day(from)}', '${day(to)}', 'full', 'Growth', 1);
    INSERT INTO tasks (id, account_id, client_id, month_id, item, name, position, created_at, updated_at) VALUES ('${id}-t', 'acct-demo', 'olga', '${id}', 'Blog', 'Blog 1', 1, 'x', 'x');`;
  await db.query([person('olga', 'Owing Olga'), person('twin-1', 'Twin Tess'), person('twin-2', 'Twin Tess'), month('old', 1, -40, -10), month('now', 2, -9, 21)].join('\n'));
  await close();
  app = await start(`${ROOT}scripts/start.mjs`, /Ready: \S+/, { PORT: String(await freePort()), CLIENT_BOARD_STATE: state });
  assert.match(app.output, /Ready/);
});
after(() => app?.stop());

test('a plan, a client on it, and their tasks. Running the same command again changes nothing', async () => {
  assert.match(await works('plan', 'Growth', 'Blog=2', 'Google post=1'), /New plan\. Growth: 2 Blog, 1 Google post a month/);
  assert.match(await works('client', 'ben moss', '--plan', 'growth', '--with', 'Sam Staff', '--start', day(0)), /Saved\.\nPART MONTH: Ben Moss \| Growth \| 0 of 3 done, day 1 of \d\d \| Sam Staff|Saved\.\nON PACE: Ben Moss \| Growth \| 0 of 3 done/);
  assert.match(await works('done', 'Ben Moss', 'Blog 2'), /^Done: Ben Moss, Blog 2, /);
  assert.match(await works('add', 'Ben Moss', 'Fix contact form', 'Blog 1'), /: Fix contact form\n$/);
  assert.match(await works('remove', 'Ben Moss', 'Google post 1'), /^Removed/);
  const list = await works('month', 'Ben Moss');
  assert.match(list, /1 of 3 done/);
  assert.match(list, /\[ \] Blog 1\n  \[x\] Blog 2 \(Olive Owner, [\d-]+\)\n  \[ \] Fix contact form\n$/);

  const saved = await everything();
  assert.match(await works('plan', 'growth', 'Blog=2', 'Google post=1'), /Nothing to change/);
  assert.match(await works('client', 'Ben Moss', '--plan', 'Growth', '--start', day(0)), /Nothing to change/);
  assert.match(await works('done', 'Ben Moss', 'blog 2'), /Nothing to change/);
  assert.match(await works('add', 'Ben Moss', 'fix contact form'), /Nothing to add/);
  await refuses(/no task called "Google post 1"/, 'remove', 'Ben Moss', 'Google post 1');
  assert.deepEqual(await everything(), saved);

  assert.match(await works('undo', 'Ben Moss', 'Blog 2'), /^Not done any more/);
  assert.match(await works('plan', 'Growth', 'Blog=4'), /was 2 Blog, 1 Google post\. Now 4 Blog a month, from each client's next month/);
  assert.match(await works('client', 'Ben Moss', '--status', 'Paused'), /This month stops counting/);
});

test('whoever is behind comes first', async () => {
  assert.match(await works('month'), /^BEHIND: Owing Olga \| Growth \| 0 of 1 done, day 10 of 31 \| 1 from an earlier month\n/);
});

test('two that match, a wrong name or a wrong word: it says so and changes nothing', async () => {
  const saved = await everything();
  await refuses(/2 clients called "Twin Tess", so nothing was changed:\n  Twin Tess, started/, 'client', 'Twin Tess', '--status', 'Past');
  await refuses(new RegExp(`2 tasks called "Blog 1", so nothing was changed:\\n  Blog 1, ${day(-9)} to ${day(21)}\\n  Blog 1, ${day(-40)} to ${day(-10)}`), 'done', 'Owing Olga', 'Blog 1');
  await refuses(/no client called "Olga" here\. Did you mean:\n  Owing Olga/, 'done', 'Olga', 'Blog 1');
  await refuses(/no plan called "Nope"/, 'client', 'Owing Olga', '--plan', 'Nope');
  await refuses(/Status must be one of/, 'client', 'Owing Olga', '--status', 'Gone');
  await refuses(/must be a real date/, 'client', 'Owing Olga', '--start', '2026-02-31');
  await refuses(/should look like "Blog=5"/, 'plan', 'Other', 'Blog');
  for (const words of [['erase', 'Owing Olga'], ['done', 'Owing Olga'], ['month', 'Owing Olga', '--status', 'Past'], ['constructor'], ['client', 'Owing Olga', '--url', 'https://example.com']]) await refuses(/What you can ask for/, ...words);
  assert.deepEqual(await everything(), saved);

  assert.match(await works('done', 'Owing Olga', 'Blog 1', '--month', day(-40)), new RegExp(`^Done: Owing Olga, Blog 1, ${day(-40)}`));
  assert.doesNotMatch(await works('month', 'Owing Olga'), /earlier month/);
});

test('it only talks to the app npm start is running, never to another program at that address', async () => {
  const real = readFileSync(note, 'utf8');
  const asked = [];
  const other = createServer((request, response) => { asked.push(request.url); response.end('{}'); });
  await new Promise((resolve) => other.listen(0, '127.0.0.1', resolve));
  try {
    writeFileSync(note, JSON.stringify({ port: other.address().port, word: 'old' }));
    await refuses(/The app isn't running/, 'client', 'Ben Moss', '--status', 'Past');
    assert.deepEqual(asked, ['/made-up-login'], 'nothing about a client was sent');
    writeFileSync(note, JSON.stringify({ port: '80@example.com', word: 'x' }));
    await refuses(/The app isn't running/, 'month');
  } finally { writeFileSync(note, real); other.closeAllConnections(); other.close(); }
  await app.stop();
  if (process.platform !== 'win32') assert.equal(existsSync(note), false, 'the note goes when the app stops');
  await refuses(/The app isn't running/, 'month');
});
