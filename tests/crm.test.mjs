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
