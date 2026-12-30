import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { join, relative } from 'node:path';
import { after, before, test } from 'node:test';
import { ROOT, plainWords, readConfig } from '../scripts/lib.mjs';
import { migrationFiles } from '../scripts/migrate.mjs';
import { STAFF_ONLY } from '../src/fields.js';
import { OTHER_BUSINESS, openApp, token } from './helpers.mjs';

let app, zed;
before(async () => { app = await openApp(); await app.db.query(OTHER_BUSINESS); zed = await app.as('zed@example.com'); });
after(() => app.close());

test('staff are refused everything that is for the owner, on the server', async () => {
  const trash = await app.staff.post('/clients/client-5/trash', { version: 1 });
  assert.equal(trash.status, 200);
  const tries = [
    ['post', '/export', {}], ['post', '/import/preview', { csv: 'Name\nX' }], ['post', '/import', { csv: 'Name\nX', expected: 1 }],
    ['post', '/clients/client-5/erase', { version: 2 }], ['post', '/trash/empty', { items: [] }],
    ['get', '/team'], ['get', '/connections'], ['post', '/team', { name: 'A', email: 'a@example.com', role: 'owner' }],
    ['patch', '/team/team-sam', { version: 1, changes: { role: 'owner' } }],
  ];
  for (const [method, path, body] of tries) assert.equal((await app.staff[method](path, body)).status, 403, `${method} ${path}`);
  assert.equal((await app.staff.get('/trash')).body.items.length, 1, 'nothing was erased');
  assert.equal((await app.staff.post('/clients/client-5/restore', { version: 2 })).status, 200, 'staff may restore');
});

test('one business can never see or touch another', async () => {
  const before2 = (await app.db.query("SELECT * FROM clients WHERE account_id = 'acct-2' ORDER BY id")).rows;
  for (const path of ['/clients', '/leads', '/trash', '/history', '/team']) assert.doesNotMatch(JSON.stringify((await app.owner.get(path)).body), /Other |Zed/, path);
  assert.doesNotMatch(JSON.stringify((await app.owner.post('/export', {})).body), /Other |Zed/);
  assert.deepEqual((await zed.get('/clients')).body.map((c) => c.name), ['Other Client']);

  const body = { version: 1, changes: { name: 'Taken' } };
  assert.equal((await app.owner.patch('/clients/other-client', body)).status, 404);
  assert.equal((await app.owner.patch('/leads/other-lead', body)).status, 404);
  for (const path of ['/clients/other-client', '/leads/other-lead']) assert.equal((await app.owner.post(`${path}/finish-step`, { version: 1 })).status, 404);
  assert.equal((await app.owner.patch('/team/team-zed', { version: 1, changes: { active: false } })).status, 404);
  for (const act of ['trash', 'restore', 'erase']) for (const id of ['other-client', 'other-trashed']) assert.equal((await app.owner.post(`/clients/${id}/${act}`, { version: 1 })).status, 404);
  const theirs = [1, 2, 3].map((version) => ({ type: 'clients', id: 'other-trashed', version }));
  for (const item of theirs) assert.deepEqual((await app.owner.post('/trash/empty', { items: [item] })).body, { erased: 0, left: 0 });
  assert.deepEqual((await app.owner.get('/history?type=client&id=other-client')).body.items, []);
  assert.deepEqual((await app.db.query("SELECT * FROM clients WHERE account_id = 'acct-2' ORDER BY id")).rows, before2);
});

test('only the business it belongs to gets the list of agent teams, and nobody does until its owner chose that', async () => {
  const status = async (from, email, path, method = 'GET') => (await from.raw(path, { method, headers: { 'cf-access-jwt-assertion': await token(email) } })).status;
  const list = ['/agent-teams.json', '/%61gent-teams.json', '//agent-teams.json', '/agent-teams%2Ejson', '/Agent-Teams.json'];
  const chosen = await openApp({ vars: { TEAMS_FOR: 'olive@example.com' } });
  assert.notEqual((await chosen.raw('/agent-teams.json')).status, 200, 'signed out');
  try {
    await chosen.db.query(OTHER_BUSINESS);
    assert.notEqual((await chosen.raw(list[0], { method: 'HEAD' })).status, 200);
    assert.equal(await status(chosen, 'sam@example.com', list[0], 'HEAD'), 200);
    assert.equal(await status(chosen, 'zed@example.com', list[0], 'HEAD'), 404);
    for (const email of ['olive@example.com', 'sam@example.com']) assert.equal(await status(chosen, email, list[0]), 200, email);
    for (const path of list) assert.equal(await status(chosen, 'zed@example.com', path), 404, path);
    assert.equal(await status(chosen, 'zed@example.com', '/agent-teams-example.json'), 200);
  } finally { await chosen.close(); }
  for (const path of list) assert.equal(await status(app, 'olive@example.com', path), 404, path);
});

test('the browser cannot choose the account, or any field that is not on the list', async () => {
  for (const extra of [{ account_id: 'acct-2' }, { deleted_at: 'x' }, { version: 9 }, { id: 'mine' }, { client_id: 'other-client' }, { position: 1 }]) {
    assert.equal((await app.owner.post('/clients', { name: 'Sneaky', ...extra })).status, 400);
    assert.equal((await app.owner.patch('/leads/lead-1', { version: 1, changes: extra })).status, 400);
  }
  await assert.rejects(app.db.query("UPDATE leads SET client_id = 'other-client' WHERE id = 'lead-1'"), /foreign key/, 'the database refuses it too');
});

test('only data.js talks to the database', () => {
  for (const name of readdirSync(`${ROOT}src`)) {
    const code = readFileSync(`${ROOT}src/${name}`, 'utf8');
    // An owner's own list may name a statement word for word, but it is only a list: nothing in it can run.
    if (name === 'own-changes.js') assert.doesNotMatch(code, /^\s*import\b|import\(|=>|\bfunction\b/m, name);
    else if (name !== 'data.js') assert.doesNotMatch(code, /[`'"]\s*(select|insert|update|delete)\s/i, name);
    const uses = code.match(/env\.DATABASE_URL/g)?.length ?? 0;
    assert.equal(uses, name === 'app.js' ? 1 : 0, `${name} uses env.DATABASE_URL`);
    assert.equal(/from 'pg'/.test(code), name === 'db.js', `${name} uses the database driver`);
  }
});

test('notes are marked staff only in the database itself', async () => {
  const columns = async (table) => (await app.db.query("SELECT column_name AS name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1", [table])).rows.map((c) => c.name);
  const tables = (await app.db.query("SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'public'")).rows.map((t) => t.name);
  for (const table of tables) for (const name of await columns(table)) if (/note|comment|private/i.test(name)) assert.equal(name, 'staff_notes', `${table}.${name}: say in the name that it is staff only`);
  for (const table of STAFF_ONLY.tables) assert.ok(tables.includes(table), table);
  const clientColumns = await columns('clients');
  for (const name of STAFF_ONLY.clientColumns) assert.ok(clientColumns.includes(name), name);
  assert.ok(STAFF_ONLY.clientColumns.includes('staff_notes') && STAFF_ONLY.clientColumns.includes('next_step') && STAFF_ONLY.tables.includes('activity') && STAFF_ONLY.tables.includes('leads'));
});

test('every table is closed to anyone but the app', async () => {
  const { rows } = await app.db.query("SELECT relname AS name FROM pg_class WHERE relkind = 'r' AND relnamespace = to_regnamespace('public') AND NOT relrowsecurity");
  assert.deepEqual(rows, [], 'add ENABLE ROW LEVEL SECURITY for a new table in its migration');
});

test('there is always an owner who can sign in', async () => {
  const me = (await app.owner.get('/team')).body.find((p) => p.id === 'team-olive');
  assert.equal((await app.owner.patch('/team/team-olive', { version: me.version, changes: { active: false } })).status, 400);
  assert.equal((await app.owner.patch('/team/team-olive', { version: me.version, changes: { role: 'member' } })).status, 400);
  const second = (await app.owner.post('/team', { name: 'Uma Two', email: 'UMA@example.com', role: 'owner' })).body;
  assert.equal(second.email, 'uma@example.com');
  assert.equal((await app.owner.patch('/team/team-olive', { version: me.version, changes: { role: 'member' } })).status, 200);
  assert.equal((await app.owner.get('/team')).status, 403, 'the new role counts at once');
  const uma = await app.as('uma@example.com');
  assert.equal((await uma.patch('/team/team-olive', { version: me.version + 1, changes: { role: 'owner' } })).status, 200);
  assert.equal((await uma.post('/team', { name: 'Copy', email: 'sam@example.com', role: 'member' })).status, 409);
});

test('practice and real are separate, and nothing is open by default', () => {
  const config = readConfig();
  const { practice, real } = config.env;
  assert.deepEqual([config, practice, real].map((c) => c.vars.COPY), ['local', 'practice', 'real']);
  assert.doesNotMatch(readFileSync(`${ROOT}wrangler.jsonc`, 'utf8'), /postgres(ql)?:\/\//, 'the database address is a password');
  assert.equal(new Set([config, practice, real].map((c) => c.name)).size, 3);
  assert.notEqual(practice.vars.POLICY_AUD, real.vars.POLICY_AUD);
  assert.equal(config.assets.run_worker_first, true, 'the login check must run before files');
  assert.equal(config.main, 'src/index.js');
  for (const c of [config, practice, real]) assert.equal(c.preview_urls, false);
});

test('commands for the real copy stop when no person is typing', () => {
  for (const job of ['db', 'owner', 'deploy', 'new-address']) {
    const run = spawnSync(process.execPath, ['scripts/online.mjs', 'real', job, ...(job === 'owner' ? ['a@example.com', 'A', 'B'] : [])], { cwd: ROOT, input: 'yes, change the real one\n', encoding: 'utf8' });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /only be changed by the owner/);
  }
});

// Ours go 0001, 0002 and so on, with none missing. An owner's own start at 9001, so an update never brings the same number.
function checkNumbers(names) {
  const own = names.filter((name) => /^9\d{3}_[a-z0-9_]+\.sql$/.test(name) && !name.startsWith('9000'));
  names.filter((name) => !own.includes(name)).forEach((name, i) => assert.match(name, new RegExp(`^${String(i + 1).padStart(4, '0')}_[a-z0-9_]+\\.sql$`),
    `migrations/${name}: is this your own change? Number it from 9001, like 9001_own_zz_last_call.sql. The template's own go 0001, 0002 and so on, with none missing.`));
  own.forEach((name, i) => assert.notEqual(name.slice(0, 4), own[i - 1]?.slice(0, 4), `migrations/${name}: that number is used twice. Give it the next one.`));
}
test('database changes are numbered files in order, and an owner\'s own start at 9001', () => {
  checkNumbers(migrationFiles());
  for (const good of [['0001_a.sql', '9001_own.sql'], ['0001_a.sql', '0002_b.sql', '9001_own.sql', '9004_own_zz_b.sql']]) checkNumbers(good);
  for (const bad of [['0001_a.sql', '0003_b.sql'], ['0002_a.sql'], ['0001_a.sql', '0001_b.sql'], ['0001_a.sql', '0500_own.sql'], ['0001_a.sql', '9000_own.sql'], ['0001_a.sql', '10001_own.sql']]) {
    assert.throws(() => checkNumbers(bad), /Number it from 9001/, bad.join());
  }
  assert.throws(() => checkNumbers(['0001_a.sql', '9001_a.sql', '9001_b.sql']), /used twice/);
});

test('no keys, .env files or strange packages', () => {
  // In a git repo, look at what git would save. In a plain copy of the folder, look at everything.
  const files = existsSync(`${ROOT}.git`)
    ? spawnSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8' }).stdout.trim().split('\n').filter((name) => existsSync(ROOT + name))
    : readdirSync(ROOT, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
      .map((entry) => relative(ROOT, join(entry.parentPath, entry.name)).replaceAll('\\', '/'))
      .filter((name) => !/^(node_modules|\.wrangler|\.tmp|\.online|backups)\//.test(name));
  assert.ok(files.length > 20);
  assert.deepEqual(files.filter((name) => /(^|\/)\.(env|dev\.vars)/.test(name)), []);
  for (const name of files.filter((f) => f !== 'package-lock.json')) {
    assert.doesNotMatch(readFileSync(`${ROOT}${name}`, 'utf8'), /-----BEGIN [A-Z ]*PRIVATE KEY|\b(sk|ghp|github_pat|xox[bp]|AKIA)[-_A-Za-z0-9]{16,}/, name);
  }
  const { dependencies, devDependencies } = JSON.parse(readFileSync(`${ROOT}package.json`, 'utf8'));
  assert.deepEqual(Object.keys(dependencies), ['jose', 'pg'], 'adding a package is a choice: update this list and say why in NOTES.md');
  for (const version of Object.values({ ...dependencies, ...devDependencies })) assert.match(version, /^\d/, 'versions are pinned');
});

test("Claude's block list covers the real copy, with both of Cloudflare's tools", () => {
  const { deny, ask } = JSON.parse(readFileSync(`${ROOT}.claude/settings.json`, 'utf8')).permissions;
  // Claude Code reads a rule ending in :* as plain text, so a * earlier in it never matches.
  for (const rule of [...deny, ...ask]) assert.doesNotMatch(rule, /\*.*:\*\)$/, rule);
  const rules = deny.filter((rule) => rule.startsWith('Bash(')).map((rule) => new RegExp(`^${rule.slice(5, -1).replace(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*')}$`));
  const blocked = (command) => rules.some((rule) => rule.test(command));
  for (const command of ['cf deploy', 'cf d1 query 2222 --sql="DROP TABLE clients"', 'cf d1 migrations apply 2222', 'cf d1 time-travel restore 2222', 'cloudflare deploy',
    'npx cf deploy', 'npx cf@latest d1 query 2222', 'npx --yes cf d1 list', 'npm exec cf deploy', 'npm exec -- cf deploy', './node_modules/.bin/cf deploy',
    'npx wrangler deploy --env real', 'npx wrangler deploy -e real', 'npx wrangler d1 execute client-board-real --remote', 'npm run real:deploy', 'node scripts/online.mjs real db', 'npm run practice:deploy', 'npm run practice:new-address', 'node scripts/online.mjs practice new-address', 'npm run real:new-address', 'node scripts/online.mjs practice deploy', 'CLOUDFLARE_ENV=real npx wrangler deploy']) {
    assert.ok(blocked(command), command);
  }
  for (const command of ['npm start', 'npm test', 'npm run practice:db', 'npx wrangler whoami', 'git commit -m "Tidy the Cloudflare notes"', 'git status']) assert.ok(!blocked(command), command);
});

test("problems from Cloudflare's tool come out in plain words", () => {
  const cases = [
    ['\u2718 [ERROR] You need to register a workers.dev subdomain before publishing to workers.dev\nhttps://dash.cloudflare.com/123/workers/onboarding', /choose one[\s\S]*step 3/],
    ['[ERROR] In a non-interactive environment, it\'s necessary to set a CLOUDFLARE_API_TOKEN', /accept the sign-in/],
    ['getaddrinfo ENOTFOUND api.cloudflare.com', /internet/],
    ['\u001b[31m\u2718 \u001b[41;31m[\u001b[41;97mERROR\u001b[41;31m]\u001b[0m Odd thing happened', /It said: Odd thing happened/],
  ];
  for (const [output, expected] of cases) assert.match(plainWords(output), expected);
});

test('the first database file is finished: changes go in a new one', () => {
  const hash = createHash('sha256').update(readFileSync(`${ROOT}migrations/0001_start.sql`, 'utf8').replaceAll('\r\n', '\n')).digest('hex');
  assert.equal(hash, 'bc2cb4bf324049223bdfa33415d1aab0240d1a361c41adf8974fb2073eb875e2', '0001_start.sql was edited. Put it back, and add a new numbered file instead.');
});

test('no screen paints itself white, which would glare in the dark look', () => {
  // The post previews are left out: they copy how each platform looks.
  const files = readdirSync(new URL('../public/', import.meta.url)).filter((name) => name.endsWith('.css') && name !== 'content-preview.css');
  const white = files.flatMap((name) => readFileSync(new URL('../public/' + name, import.meta.url), 'utf8').split('\n')
    .flatMap((line, i) => (/background(-color)?:\s*(white|#fff(fff)?)\b/i.test(line) ? [`public/${name}:${i + 1} use var(--card) for a box or var(--page) for the page`] : [])));
  assert.deepEqual(white, []);
});

test('a status or date is a colored word, with no tinted box behind it', () => {
  const css = ['styles.css', 'content.css'].map((name) => readFileSync(new URL(`../public/${name}`, import.meta.url), 'utf8')).join('\n');
  const boxed = [...css.matchAll(/([^{}]*\.(?:state|due|overdue)\b[^{}:]*)\{([^}]*)\}/g)]
    .filter(([, , rule]) => /background(-color)?:(?!\s*none)/.test(rule)).map(([, name]) => name.trim());
  assert.deepEqual(boxed, []);
});
