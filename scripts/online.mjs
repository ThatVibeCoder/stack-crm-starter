// The only commands that touch the copies online.
//   npm run practice:db | practice:owner | practice:load | practice:deploy
//   npm run real:db     | real:owner     | real:load     | real:deploy
// Each one asks for that copy's database address. It is a password: it isn't shown, and it isn't saved here.
// The real ones only work when a person types the yes into a terminal. An agent can't.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { openDatabase } from '../src/db.js';
import { TABLES, startingStages } from '../src/fields.js';
import { ROOT, readConfig, stopPlainly, wrangler } from './lib.mjs';
import { checkStages, copyOf, migrate, pending } from './migrate.mjs';

process.on('uncaughtException', stopPlainly);

const [copy, job, ...rest] = process.argv.slice(2);
const YES = 'yes, change the real one';
const stop = (message) => { console.error(`\nStopped: ${message}`); process.exit(1); };

if (!['practice', 'real'].includes(copy) || !['db', 'owner', 'load', 'deploy'].includes(job)) stop('Use one of the npm commands in SETUP.md.');
const isReal = copy === 'real';
if (isReal && !(process.stdin.isTTY && process.stdout.isTTY)) {
  stop('The real copy can only be changed by the owner, in their own terminal window. If you are an agent, give the owner this command and wait.');
}

const typing = process.stdin.isTTY && process.stdout.isTTY;
let hide = false;
const screen = new Writable({ write(chunk, _, done) { if (!hide) process.stdout.write(chunk); done(); } });
const terminal = typing ? createInterface({ input: process.stdin, output: screen, terminal: true }) : null;
const ask = async (question) => {
  if (!terminal) stop(`This needs an answer, and nobody is typing: ${question}`);
  return (await terminal.question(question)).trim();
};
async function askHidden(question) {
  if (!terminal) stop(`Nobody is typing, so set PRACTICE_DATABASE_URL to the practice database's address, or have the owner run this. (${question})`);
  process.stdout.write(`${question} (it won't show as you paste): `);
  hide = true;
  const answer = await terminal.question('');
  hide = false;
  process.stdout.write('\n');
  return answer.trim();
}
async function ownerSaysYes(what) {
  if (!isReal) return;
  console.log(`\nThis changes the REAL copy: ${what}`);
  if ((await ask(`To go ahead, type: ${YES}\n> `)).toLowerCase() !== YES) stop('Nothing was changed.');
}

// Opens a copy's database, and makes sure it really is that copy's.
async function open(name) {
  const address = (name === 'practice' && process.env.PRACTICE_DATABASE_URL) || await askHidden(`Paste the ${name} database's address`);
  const db = openDatabase(address);
  const found = await copyOf(db);
  if (found && found !== name) stop(`That is the ${found} database, not the ${name} one. Nothing was changed.`);
  if (!found && (await db.query("SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' LIMIT 1")).rows.length) {
    stop('That database already has something else in it. Use a new, empty one.');
  }
  return { address, db, isNew: !found };
}

const { address, db, isNew } = await open(copy);
if (isNew && job !== 'db') stop(`The ${copy} database is new and empty. First run: npm run ${copy}:db`);
const isEmpty = async () => !(await db.query('SELECT 1 FROM accounts')).rows.length;

if (job === 'db') {
  const waiting = await pending(db);
  if (!waiting.length) console.log(`The ${copy} database is already up to date.`);
  else {
    if (isReal) {
      console.log('Checking that the practice copy has these changes already.');
      const practice = await open('practice');
      if (practice.isNew || (await pending(practice.db)).length) stop('Run these database changes on the practice copy first: npm run practice:db');
      await practice.db.close();
    }
    console.log(`Database changes to run:\n${waiting.map((name) => `  ${name}`).join('\n')}`);
    if (isReal && !isNew) console.log(`Backup saved: ${await backUp()}`);
    await ownerSaysYes('update its database with the files listed above.');
    await migrate(db, copy);
    console.log(`Done. The ${copy} database is up to date.`);
  }
}

// Every row, in the same kind of file as the app's Full copy, so restore-check can read it.
async function backUp() {
  const tables = await db.transaction(async (tx) => {
    await tx.query(`LOCK TABLE ${TABLES.join(', ')} IN SHARE MODE`); // nobody saves while we copy
    const found = {};
    for (const table of TABLES) found[table] = (await tx.query(`SELECT * FROM ${table} ORDER BY id`)).rows;
    return found;
  });
  const now = new Date().toISOString();
  const counts = Object.fromEntries(Object.entries(tables).map(([table, rows]) => [table, rows.length]));
  mkdirSync(`${ROOT}backups`, { recursive: true });
  const file = `backups/real-${now.replace(/[:.]/g, '-')}.json`;
  writeFileSync(`${ROOT}${file}`, JSON.stringify({ format: 'client-board-export-2', exported_at: now, counts, tables }));
  return file;
}

if (job === 'owner') {
  if (!(await isEmpty())) stop('This copy already has an owner. Add people on the Team screen.');
  const answer = async (index, label) => (rest[index] ?? await ask(`${label}: `)).trim();
  const email = (await answer(0, 'The email you will sign in with')).toLowerCase();
  const name = await answer(1, 'Your name');
  const business = await answer(2, 'Your business name');
  if (!/^[^\s@']+@[^\s@']+\.[^\s@']+$/.test(email) || !name || !business) stop('It needs a real email, your name and your business name.');
  await ownerSaysYes(`make ${email} the owner of ${business}.`);
  const now = new Date().toISOString();
  const account = crypto.randomUUID();
  await db.transaction(async (tx) => {
    await tx.query('INSERT INTO accounts (id, name, created_at) VALUES ($1, $2, $3)', [account, business, now]);
    await tx.query("INSERT INTO team (id, account_id, email, name, role, created_at, updated_at) VALUES ($1, $2, $3, $4, 'owner', $5, $5)", [crypto.randomUUID(), account, email, name, now]);
    for (const { id, name: stage, kind, color, position } of startingStages(account)) {
      await tx.query('INSERT INTO stages (id, account_id, name, kind, color, position) VALUES ($1, $2, $3, $4, $5, $6)', [id, account, stage, kind, color, position]);
    }
  });
  console.log(`Done. ${email} is the owner of the ${copy} copy.`);
}

if (job === 'load') {
  if (!(await isEmpty())) stop('This copy already has a business in it. A file only goes into an empty one.');
  if (!rest[0]?.endsWith('.sql')) stop(`Say which .sql file, from restore-check: npm run ${copy}:load -- backups/restore-....sql`);
  let sql;
  try { sql = readFileSync(rest[0], 'utf8'); } catch { stop(`Can't open ${rest[0]}.`); }
  await ownerSaysYes(`load everything in ${rest[0]}.`);
  await db.transaction(async (tx) => { await tx.query(sql); await checkStages(tx); });
  const { rows: [{ clients, leads }] } = await db.query('SELECT (SELECT count(*) FROM clients) AS clients, (SELECT count(*) FROM leads) AS leads');
  console.log(`Done. ${clients} clients and ${leads} leads, counting Trash.`);
}

if (job === 'deploy') {
  const { env } = readConfig();
  if (env.practice.vars.POLICY_AUD === env.real.vars.POLICY_AUD) stop('Practice and real have the same login code (POLICY_AUD). They must be different.');
  if ((await pending(db)).length) stop(`The ${copy} database needs updating first: npm run ${copy}:db`);
  if (isReal) {
    const git = spawnSync('git', ['status', '--porcelain'], { cwd: ROOT, encoding: 'utf8' });
    if (git.status !== 0 || git.stdout.trim()) stop('Save your work to git first, so you can go back to exactly this version.');
    console.log('Running every test first...');
    if (spawnSync(process.execPath, ['scripts/test.mjs'], { cwd: ROOT, stdio: 'inherit' }).status !== 0) stop('A test failed, so nothing was published.');
  }
  await ownerSaysYes('publish the app you have now.');
  wrangler(['secret', 'put', 'DATABASE_URL', '--env', copy], { input: address }); // Cloudflare keeps it locked, only the app can read it
  const output = wrangler(['deploy', '--env', copy]);
  console.log(output);
  const site = /https:\/\/[\w.-]+\.workers\.dev/.exec(output)?.[0];
  if (!site) stop('It published, but the address was not in the answer. Open it in a private window and check it asks you to sign in.');
  // A brand new address can take a minute to start answering.
  let visit;
  for (let tries = 0; tries < 12 && !(visit && [200, 302, 401].includes(visit.status)); tries++) {
    await new Promise((resolve) => setTimeout(resolve, Number(process.env.WAIT_MS ?? 5000)));
    visit = await fetch(`${site}/api/me`, { redirect: 'manual' }).catch(() => undefined);
  }
  if (!visit) stop(`It published, but the address isn't answering yet, so the signed-out check has NOT been done. Open ${site} in a private window in a few minutes. It must ask you to sign in.`);
  const toLogin = visit.status === 302 && /\.cloudflareaccess\.com\//.test(visit.headers.get('location') ?? '');
  if (toLogin) console.log(`Good: a signed-out visitor is sent to the login page. ${site}`);
  else if (visit.status === 401) console.log(`The app is up and refusing everyone, but the Cloudflare login is not in front of it yet. Do the login step in SETUP.md. ${site}`);
  else stop(`A signed-out visitor got an answer we did not expect (${visit.status}). Turn the app off in Cloudflare and look into it. ${site}`);
}
terminal?.close();
await db.close();
