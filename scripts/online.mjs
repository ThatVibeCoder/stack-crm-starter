// The only commands that touch the copies online.
//   npm run practice:db | practice:owner | practice:deploy
//   npm run real:db     | real:owner     | real:deploy
// The real ones only work when a person types the yes into a terminal. An agent can't.
import { existsSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { ROOT, readConfig, stopPlainly, wrangler } from './lib.mjs';

process.on('uncaughtException', stopPlainly);

const [copy, job, ...rest] = process.argv.slice(2);
const YES = 'yes, change the real one';
const stop = (message) => { console.error(`\nStopped: ${message}`); process.exit(1); };

if (!['practice', 'real'].includes(copy) || !['db', 'owner', 'deploy'].includes(job)) stop('Use one of the npm commands in SETUP.md.');
const isReal = copy === 'real';
if (isReal && !(process.stdin.isTTY && process.stdout.isTTY)) {
  stop('The real copy can only be changed by the owner, in their own terminal window. If you are an agent, give the owner this command and wait.');
}

const { env } = readConfig();
const database = env[copy].d1_databases[0];
const idOf = (name) => env[name].d1_databases[0].database_id;
if (!/^[0-9a-f-]{36}$/.test(database.database_id)) stop(`Paste the ${copy} database's id into wrangler.jsonc first. SETUP.md shows where.`);
if (idOf('practice') === idOf('real')) stop('The practice copy and the real copy point at the same database. They must be different.');
if (env.practice.vars.POLICY_AUD === env.real.vars.POLICY_AUD) stop('Practice and real have the same login code (POLICY_AUD). They must be different.');

const on = (name) => ['--env', name, '--remote'];
const query = (sql) => JSON.parse(wrangler(['d1', 'execute', database.database_name, ...on(copy), '--json', '--command', sql]))[0].results;
const pending = (name) => {
  const output = wrangler(['d1', 'migrations', 'list', env[name].d1_databases[0].database_name, ...on(name)]);
  return output.includes('No migrations to apply') ? null : output;
};

const terminal = isReal || (job === 'owner' && rest.length < 3) ? createInterface({ input: process.stdin, output: process.stdout }) : null;
async function ownerSaysYes(what) {
  if (!isReal) return;
  console.log(`\nThis changes the REAL copy: ${what}`);
  if ((await terminal.question(`To go ahead, type: ${YES}\n> `)).trim().toLowerCase() !== YES) stop('Nothing was changed.');
}

if (job === 'db') {
  const waiting = pending(copy);
  if (!waiting) { console.log(`The ${copy} database is already up to date.`); process.exit(0); }
  if (isReal && pending('practice')) stop('Run these database changes on the practice copy first: npm run practice:db');
  console.log(waiting);
  if (isReal && query("SELECT name FROM sqlite_schema WHERE name = 'clients'").length) {
    mkdirSync(`${ROOT}backups`, { recursive: true });
    const file = `backups/real-${new Date().toISOString().replace(/[:.]/g, '-')}.sql`;
    wrangler(['d1', 'export', database.database_name, ...on(copy), '--output', file]);
    if (!existsSync(`${ROOT}${file}`)) stop('The backup did not save, so nothing was changed.');
    console.log(`Backup saved: ${file}`);
    console.log(wrangler(['d1', 'time-travel', 'info', database.database_name, '--env', copy]));
  }
  await ownerSaysYes('update its database with the files listed above.');
  console.log(wrangler(['d1', 'migrations', 'apply', database.database_name, ...on(copy)]));
}

if (job === 'owner') {
  if (query('SELECT id FROM accounts').length) stop('This copy already has an owner. Add people on the Team screen.');
  const answer = async (index, label) => (rest[index] ?? await terminal.question(`${label}: `)).trim();
  const email = (await answer(0, 'The email you will sign in with')).toLowerCase();
  const name = await answer(1, 'Your name');
  const business = await answer(2, 'Your business name');
  if (!/^[^\s@']+@[^\s@']+\.[^\s@']+$/.test(email) || !name || !business) stop('It needs a real email, your name and your business name.');
  await ownerSaysYes(`make ${email} the owner of ${business}.`);
  const quote = (value) => `'${value.replaceAll("'", "''")}'`;
  const now = quote(new Date().toISOString());
  const account = quote(crypto.randomUUID());
  query(`INSERT INTO accounts (id, name, created_at) VALUES (${account}, ${quote(business)}, ${now});
    INSERT INTO team (id, account_id, email, name, role, created_at, updated_at) VALUES (${quote(crypto.randomUUID())}, ${account}, ${quote(email)}, ${quote(name)}, 'owner', ${now}, ${now});`);
  console.log(`Done. ${email} is the owner of the ${copy} copy.`);
}

if (job === 'deploy') {
  if (isReal) {
    const git = spawnSync('git', ['status', '--porcelain'], { cwd: ROOT, encoding: 'utf8' });
    if (git.status !== 0 || git.stdout.trim()) stop('Save your work to git first, so you can go back to exactly this version.');
    console.log('Running every test first...');
    if (spawnSync(process.execPath, ['scripts/test.mjs'], { cwd: ROOT, stdio: 'inherit' }).status !== 0) stop('A test failed, so nothing was published.');
  }
  if (pending(copy)) stop(`The ${copy} database needs updating first: npm run ${copy}:db`);
  await ownerSaysYes('publish the app you have now.');
  const output = wrangler(['deploy', '--env', copy]);
  console.log(output);
  const address = /https:\/\/[\w.-]+\.workers\.dev/.exec(output)?.[0];
  if (!address) stop('It published, but the address was not in the answer. Open it in a private window and check it asks you to sign in.');
  // A brand new address can take a minute to start answering.
  let visit;
  for (let tries = 0; tries < 12 && !(visit && [200, 302, 401].includes(visit.status)); tries++) {
    await new Promise((resolve) => setTimeout(resolve, Number(process.env.WAIT_MS ?? 5000)));
    visit = await fetch(`${address}/api/me`, { redirect: 'manual' }).catch(() => undefined);
  }
  if (!visit) stop(`It published, but the address isn't answering yet, so the signed-out check has NOT been done. Open ${address} in a private window in a few minutes. It must ask you to sign in.`);
  const toLogin = visit.status === 302 && /\.cloudflareaccess\.com\//.test(visit.headers.get('location') ?? '');
  if (toLogin) console.log(`Good: a signed-out visitor is sent to the login page. ${address}`);
  else if (visit.status === 401) console.log(`The app is up and refusing everyone, but the Cloudflare login is not in front of it yet. Do the login step in SETUP.md. ${address}`);
  else stop(`A signed-out visitor got an answer we did not expect (${visit.status}). Turn the app off in Cloudflare and look into it. ${address}`);
}
terminal?.close();
