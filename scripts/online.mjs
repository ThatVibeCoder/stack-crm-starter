// The only commands that touch the copies online.
//   npm run practice:db | practice:owner | practice:load | practice:deploy
//   npm run real:db     | real:owner     | real:load     | real:deploy
//   npm run practice:new-address | real:new-address: publishes, and moves the app to the database whose address is pasted
// Agents may run the first three on practice. Publishing, and everything on the real copy, is for the owner.
//
// WHAT PROTECTS THE REAL COPY is that these commands leave nothing on this computer that can open it:
//   - Its database address is a password. The owner pastes it when it's needed. It isn't shown, and it is never saved here.
//   - Publishing uses a Cloudflare sign-in of its own, deleted when it ends, even if it fails (sign-in.mjs). Practice too:
//     it is the same Cloudflare account, so a sign-in left behind by practice could change the real copy.
// The typed yes, and stopping when an agent is running this, are only there to prevent accidents. An agent that sets
// out to get past them can.
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { CHANGES } from '../src/changes.js';
import { recommended } from '../src/posting.js';
import { installPostingKey, livePostingVersion } from './posting-key.mjs';
import { afterRestore, openData, changesHad, everyRow } from '../src/data.js';
import { fullCopy } from '../src/full-copy.js';
import { atSupabase, connectionSettings, openDatabase } from '../src/db.js';
import { startingStages } from '../src/fields.js';
import { inUse, setUpHyperdrive, settingsWith, whyNotKeep } from './hyperdrive.mjs';
import { ROOT, checkContentStorage, hideAddresses, neverShow, readConfig, stopPlainly, typedWhole } from './lib.mjs';
import { keepPrivate } from './private-folder.mjs';
import { publicFiles } from './teams.mjs';
import { askCloudflare, clearOldSignIns, cloudflare, otherSignIn, signIn, signOut } from './sign-in.mjs';
import { checkList, checkStages, copyOf, migrate, pending, tablesComing } from './migrate.mjs';

process.on('uncaughtException', stopPlainly);
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '1'; // always check that a server is who it says it is, whatever this computer's settings say

const [copy, job, ...rest] = process.argv.slice(2);
const YES = 'yes, change the real one';
const stop = (message) => { console.error(`\nStopped: ${message}`); process.exit(1); };

const posting = copy === 'real' && ['posting-key','posting-off'].includes(job);
if (!posting && (!['practice', 'real'].includes(copy) || !['db', 'owner', 'load', 'deploy', 'new-address'].includes(job))) stop('Use one of the npm commands in SETUP.md.');
const isReal = copy === 'real';
const publishing = ['deploy', 'new-address'].includes(job);

// Cloudflare keeps the address between publishes, and never shows it again. So when an address is stored there, CHECKED
// remembers which database it was (scrambled, never the address itself), which database changes it had, and which Hyperdrive
// holds the address, if one does (hyperdrive.mjs). A plain publish
// that finds the same changes there doesn't ask for the address.
// Anything else may mean the database is another one now. So that leaves a note, before anything can stop this command, and
// the next publish asks. Each note is a file of its own, so another window that finishes later can't wipe out one it never saw.
const NOTES = process.env.CLIENT_BOARD_ONLINE ?? `${ROOT}.online/`; // another one only in the tests
const CHECKED = `${NOTES}${copy}.json`;
const notes = () => (existsSync(NOTES) ? readdirSync(NOTES).filter((name) => name.startsWith(`${copy}-ask-`)) : []);
function askNextTime() {
  mkdirSync(NOTES, { recursive: true });
  const note = `${copy}-ask-${randomUUID()}`;
  writeFileSync(`${NOTES}${note}`, '');
  for (const old of seen) rmSync(`${NOTES}${old}`, { force: true }); // this one says it all, and nobody else has seen it
  return note;
}
const lost = lostWords();
const extra = lost.length > 0 || rest.length > ({ owner: 3, load: 1 }[job] ?? 0) || rest.some((word) => word.startsWith('-'));
const lastCheck = () => { try { return readFileSync(CHECKED, 'utf8'); } catch { return '{}'; } }; // the first time
const checkedBefore = lastCheck();
let seen = notes();
if (!posting && (job !== 'deploy' || extra)) seen = [askNextTime()];
if (posting && (extra || process.env.POSTING_CONNECTION || process.env.POSTING_KEY || process.env.PRACTICE_DATABASE_URL)) {
  stop('Use the posting command by itself. Never put a key in a command or setting.');
}
if (rest.some((word) => /postgres(ql)?:/i.test(word)) || lost.some((name) => /postgres(ql)?:/i.test(process.env[name])) || process.env.REAL_DATABASE_URL) {
  stop('Never put a database address in a command or a setting: the computer keeps those. Run the command without it, and paste it when asked. If that was the real one, change its password now.');
}
if (extra) {
  stop(`${lost.length ? `npm kept "${lost.map((name) => name.slice(11)).join('", "')}" to itself, and this command doesn't know it` : 'There is a word after that command that it doesn\'t know'}, so nothing was changed.`
    + ` Run it again without that. To move the app to a new database, or if its password changed, run: npm run ${copy}:new-address`);
}
const pretend = pretending();
if (pretend) stop(`npm's "${pretend}" setting makes no difference here: this command would still do everything for real. So it stopped, and nothing was changed. Run it again without that.`);
if ((isReal || publishing) && (process.env.CLAUDECODE || process.env.CODEX_THREAD_ID)) {
  stop(`An agent is running this. ${isReal ? 'The real copy can only be changed' : 'Practice is published from the same Cloudflare account as the real copy, so it can only be published'} by the owner, in their own terminal window. Give the owner this command and wait.`);
}
if (isReal && (publishing || posting)) {
  const other = otherSignIn();
  if (other) stop(`This computer has another Cloudflare sign-in, and anything here, an agent too, could use it to change the real copy. Nothing was published.\n${other}`);
}
if (isReal && !(process.stdin.isTTY && process.stdout.isTTY)) {
  stop('The real copy can only be changed by the owner, in their own terminal window. If you are an agent, give the owner this command and wait.');
}

const typing = process.stdin.isTTY && process.stdout.isTTY;
let hide = false;
const screen = new Writable({ write(chunk, _, done) { if (!hide) process.stdout.write(chunk); done(); } });
const terminal = typing ? createInterface({ input: process.stdin, output: screen, terminal: true, historySize: 0 }) : null;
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
  if (!(await typedWhole(ask, YES))) stop('Nothing was changed.');
}

// `npm run real:deploy --new-address` arrives here without that word: npm takes it, and only leaves a setting behind. So
// anything npm left that isn't one of npm's own settings is a word someone typed. If npm's own list can't be read, none are known.
function lostWords() {
  let own = [];
  try { own = Object.keys(createRequire(process.env.npm_execpath)('../node_modules/@npmcli/config/lib/definitions/index.js').definitions); } catch { /* only the usual ones, then */ }
  const usual = new Set([...own, 'cache', 'global-prefix', 'globalconfig', 'init-module', 'local-prefix', 'node-gyp', 'noproxy', 'npm-version', 'prefix', 'user-agent', 'userconfig'].map((name) => `npm_config_${name.replaceAll('-', '_')}`));
  return Object.keys(process.env).filter((name) => /^npm_config_/i.test(name) && !usual.has(name.toLowerCase()));
}

// These are npm's own settings, so they aren't lost words. But someone who types one expects that nothing really happens, or that
// something is skipped. Some people always have one on, in npm's settings file. Then it says nothing about this command.
function pretending() {
  // npm takes them in capitals too, like NPM_CONFIG_DRY_RUN, and hands them on just as they were.
  const on = (name) => Object.entries(process.env).some(([key, value]) => key.toLowerCase().replaceAll('-', '_') === `npm_config_${name.replaceAll('-', '_')}` && !['', 'false'].includes(value));
  const always = (name) => [process.env.npm_config_userconfig, process.env.npm_config_globalconfig, `${ROOT}.npmrc`].some((file) => {
    try { return new RegExp(`^\\s*${name}\\s*(=|$)`, 'm').test(readFileSync(file, 'utf8')); } catch { return false; } // most people don't have that file
  });
  return on('dry-run') ? 'dry-run' : ['offline', 'package-lock-only', 'ignore-scripts', 'force'].find((name) => on(name) && !always(name));
}

// Tells two databases apart without keeping the address: scrambled, with the password left out, so a new password is still the same one.
function whichDatabase(at, salt) {
  const { hostname, port, pathname, username, searchParams } = new URL(at);
  const parts = [hostname.toLowerCase(), port || '5432', pathname, username, ...['host', 'port', 'user', 'database', 'dbname', 'options'].map((name) => searchParams.get(name))];
  return createHash('sha256').update(JSON.stringify([salt, ...parts])).digest('hex');
}

// Opens a copy's database, and makes sure it really is that copy's.
async function open(name) {
  const address = (name === 'practice' && process.env.PRACTICE_DATABASE_URL) || await askHidden(`Paste the ${name} database's address`);
  neverShow(address);
  try { connectionSettings(address); } catch { // the app's own reader decides, so what works there works here
    stop(`That isn't a whole database address${address ? '. Was it just the password?' : ': nothing was pasted'}. A whole one starts with postgresql:// and has your password inside it. SETUP.md step 3 shows where to copy it. Nothing was changed.`);
  }
  const db = openDatabase(address);
  const found = await copyOf(db);
  if (found && found !== name) stop(`That is the ${found} database, not the ${name} one. Nothing was changed.`);
  if (!found && (await db.query("SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' LIMIT 1")).rows.length) {
    stop('That database already has something else in it. Use a new, empty one.');
  }
  return { address, db, isNew: !found };
}

await clearOldSignIns();
let checked = {};
try { checked = JSON.parse(checkedBefore) ?? {}; } catch { /* cut off while it was saved, so it counts as the first time */ }
let kept = job === 'deploy' && !process.env.PRACTICE_DATABASE_URL && JSON.stringify(checked.changes) === JSON.stringify(CHANGES)
  && seen.every((note) => checked.seen?.includes(note));
let address, db, isNew, whose;
async function openThisCopy(missing = false) { // missing: Cloudflare has no address, so there is no "now" to compare with
  ({ address, db, isNew } = await open(copy));
  if (isNew && job !== 'db') stop(`The ${copy} database is new and empty. First run: npm run ${copy}:db`);
  if (publishing && (await pending(db)).length) stop(`The ${copy} database needs updating first: npm run ${copy}:db\nThen publish. The other way round, the app would be closed until the database catches up.`);
  if (!publishing) return;
  whose = await describe();
  if (job === 'deploy' && !missing && checked.database && checked.database !== whichDatabase(address, checked.salt)) {
    console.log(whose);
    stop(`That isn't the database the ${copy} app uses now, so nothing was published. If you pasted the wrong one, try again. To move the app to it, run: npm run ${copy}:new-address\nThe same database can have two addresses. If what is shown above is right, that same command is fine.`);
  }
}
async function describe() {
  const { rows: [{ business, clients, last }] } = await db.query(`SELECT (SELECT string_agg(name, ', ' ORDER BY name) FROM accounts) AS business,
    (SELECT count(*) FROM clients WHERE deleted_at IS NULL) AS clients, (SELECT max(created_at) FROM activity) AS last`);
  return `\nThe database you gave:\n  Business:    ${business ?? 'none yet'}\n  Clients:     ${clients}\n  Last change: ${last ? new Date(last).toLocaleString() : 'none yet'}`;
}
if (!kept) await openThisCopy();
const isEmpty = async () => !(await db.query('SELECT 1 FROM accounts')).rows.length;

async function temporaryLogin() {
  const problem = await signIn(async (accounts) => {
    console.log(`\nYou have more than one Cloudflare account:\n${accounts.map(({ name }, i) => `  ${i + 1}. ${name}`).join('\n')}`);
    const picked = accounts[Number(await ask('Which number is this app in? ')) - 1];
    if (!picked) stop('That is not one of the numbers. Nothing was published.');
    return picked.id;
  });
  if (problem) stop(problem);
}

if (posting) {
  const config = readConfig();
  checkContentStorage(config);
  checkList();
  const app = config.env.real;
  if (app.vars.POLICY_AUD === config.env.practice.vars.POLICY_AUD || !checked.database || !checked.salt ||
      checked.database !== whichDatabase(address,checked.salt) || JSON.stringify(checked.changes) !== JSON.stringify(CHANGES) ||
      seen.some(note=>!checked.seen?.includes(note)) || (await pending(db)).length)
    stop('Use the folder that last published this real app. Check the database and publish any waiting changes first.');
  const email = (await ask('Your owner sign-in email: ')).toLowerCase();
  const data = await openData(db,email,copy);
  if (!data) stop('Sign in as the owner on the real copy first.');
  const {count} = await data.posting();
  const code = await askHidden('Paste the setup code from Settings → Connections');
  const remove = job === 'posting-off';
  console.log('Business: '+(await data.me()).account.name);
  console.log('Posts already handed over can still go out. Check the service first. Pending here: '+count);
  await ownerSaysYes((remove ? 'remove the posting key from ' : 'set the posting key for ')+app.name+'. This updates the Worker immediately and turns automatic posting off.');
  try {
    await temporaryLogin();
    const inspect = () => {
      if (lastCheck() !== checkedBefore || notes().some(note=>!seen.includes(note))) throw new Error('Another publish started. Check Connections.');
      return livePostingVersion(app,checked,askCloudflare,whyNotKeep);
    };
    await installPostingKey({data,service:recommended.id,app,code,remove,inspect,hidden:askHidden,run:cloudflare});
    console.log(remove ? 'Key removed. Check the service for earlier bookings.' : 'Posting is off. Refresh Connections, check accounts, link one and open Automations.');
  } finally { signOut(); }
}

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
    if (isReal && !isNew) console.log(`Backup saved, with every client in it, in a folder only you can open:\n  ${await backUp(waiting)}`);
    await ownerSaysYes('update its database with the files listed above.');
    await migrate(db, copy);
    console.log(`Done. The ${copy} database is up to date.`);
  }
}

// Every row, in the same kind of file as the app's Full copy, so restore-check can read it.
async function backUp(waiting) {
  const [tables, changes] = await db.transaction(async (tx) => {
    const sql = async (text) => (await tx.query(text)).rows;
    return [await everyRow(sql, tablesComing(waiting)), await changesHad(sql)];
  });
  const now = new Date().toISOString();
  return keepPrivate(`real-${now.replace(/[:.]/g, '-')}.json`, JSON.stringify(await fullCopy(tables, changes, now)));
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
  if (!rest[0]?.endsWith('.sql')) stop(`Say which .sql file, from restore-check: npm run ${copy}:load -- "the path it printed"`);
  let sql;
  try { sql = readFileSync(rest[0], 'utf8'); } catch { stop(`Can't open ${rest[0]}.`); }
  await ownerSaysYes(`load everything in ${rest[0]}.`);
  await db.transaction(async (tx) => {
    // Postgres can put a person's details in its error, and errors are kept in a file. So only the code is.
    await tx.query(sql).catch((error) => stop(`The database refused that file (${error.code ?? 'the connection dropped'}). Nothing was changed.`));
    await checkStages(tx);
    await afterRestore(tx);
  });
  const { rows: [{ clients, leads }] } = await db.query('SELECT (SELECT count(*) FROM clients) AS clients, (SELECT count(*) FROM leads) AS leads');
  console.log(`Done. ${clients} clients and ${leads} leads, counting Trash.\nThe app uses this database after your next publish: npm run ${copy}:new-address\nThat file still has every client in it. Delete it once you don't need it: ${rest[0]}`);
}

// So there is always a way back to exactly what was published. Someone who downloaded the app may not have git.
function keepThisVersion() {
  if (existsSync(`${ROOT}.git`)) {
    const git = spawnSync('git', ['status', '--porcelain'], { cwd: ROOT, encoding: 'utf8' });
    if (git.status !== 0) stop('This folder uses git, but git did not answer. Check that git is installed.');
    if (git.stdout.trim()) stop('Save your work to git first, so you can go back to exactly this version.');
    return;
  }
  const folder = `backups/app-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  for (const name of ['src', 'public', 'migrations', 'scripts', 'tests', 'package.json', 'package-lock.json', 'wrangler.jsonc']) {
    cpSync(`${ROOT}${name}`, `${ROOT}${folder}/${name}`, { recursive: true });
  }
  console.log(`This folder doesn't use git, so a copy of this version of the app is in ${folder}. To go back to it one day, put those files back and publish again.`);
}

if (publishing) {
  const config = readConfig();
  checkContentStorage(config);
  const { env } = config;
  if (env.practice.vars.POLICY_AUD === env.real.vars.POLICY_AUD) stop('Practice and real have the same login code (POLICY_AUD). They must be different.');
  checkList();
  if (kept) console.log(`Nothing to paste: Cloudflare still has the ${copy} database's address. If it is a new database, or its password changed, stop here and run: npm run ${copy}:new-address`);
  if (isReal) {
    keepThisVersion();
    console.log('Running every test first...');
    if (spawnSync(process.execPath, ['scripts/test.mjs'], { cwd: ROOT, stdio: 'inherit' }).status !== 0) stop('A test failed, so nothing was published.');
  }
  if (!kept) console.log(whose); // here, right above the yes, because the tests print a lot
  const files = publicFiles(copy);
  if (files.note) console.log(files.note);
  await ownerSaysYes(`publish the app you have now${job === 'new-address' ? ', and use that database from now on' : ''}.`);
  await temporaryLogin();
  // What Cloudflare says counts, not only what this folder remembers: another computer may have published since.
  const uses = await inUse(copy);
  const asRemembered = uses.length === 1 && uses[0] === (checked.hyperdrive ?? 'DATABASE_URL');
  if (kept && !uses.length) {
    console.log('Cloudflare doesn\'t have the address after all.');
    kept = false;
    await openThisCopy(true);
    console.log(whose);
    await ownerSaysYes('publish the app with this database.');
  } else if (job === 'deploy' && uses.length && !(checked.database && asRemembered)) {
    stop(`The ${copy} app already has a database, and this folder doesn't know which one, so nothing was published.
If that app is another one of yours, give this one a name of its own in wrangler.jsonc first. If ${kept ? 'it is this app' : 'the database shown above is right'}, run: npm run ${copy}:new-address`);
  }
  const problemNow = kept && checked.hyperdrive && await whyNotKeep(copy, checked.hyperdrive);
  if (problemNow) stop(`${problemNow}. So nothing was published. To give the app a new one, run: npm run ${copy}:new-address`);
  const anotherWindow = `Another window was working on the ${copy} database too, so this one stopped, and nothing was published. When the other one is done, run this again.`;
  // The other window may have moved the app since we asked. Going on would put it back on the database it had.
  if (kept && lastCheck() !== checkedBefore) stop(anotherWindow);
  // The app must keep the Hyperdrive it has, so every publish names it. Left out, the app would lose its database.
  let hyperdrive = kept && checked.hyperdrive ? { id: checked.hyperdrive } : undefined;
  // Storing a new address and publishing are two steps. If either is cut off, the app may already have moved.
  const orSay = (step, options) => {
    try { return cloudflare(step, options); } catch (error) {
      if (job === 'new-address' && !hyperdrive && uses.length) {
        // Printed here, not added to the error, because hiding a database called "practice" would blank out the command too.
        console.error(`\nThis publish didn't finish, and the app may already be using the database you just gave, with the older version of the app. To finish, run npm run ${copy}:new-address again with the same address. To go back, run it with the old address.`);
      }
      throw error;
    }
  };
  if (!kept) {
    // A Supabase address goes in a new Hyperdrive instead of a secret. The app doesn't use it until it is published below.
    if (atSupabase(address)) hyperdrive = await setUpHyperdrive(copy, address, { uses, moving: job === 'new-address' });
    if (lastCheck() !== checkedBefore || notes().some((note) => !seen.includes(note))) stop(anotherWindow);
    // If this is cut off before we know whether the app has the address, it could be on either database. So forget which one it
    // was: then only new-address goes on.
    seen = [askNextTime()];
    rmSync(CHECKED, { force: true });
    if (!hyperdrive) orSay(['secret', 'put', 'DATABASE_URL', '--env', copy], { input: address }); // Cloudflare keeps it locked, only the app can read it
  }
  const remember = () => {
    const salt = randomUUID();
    writeFileSync(CHECKED, JSON.stringify({ changes: CHANGES, database: whichDatabase(address, salt), salt, hyperdrive: hyperdrive?.id, seen }));
    for (const note of seen) rmSync(`${NOTES}${note}`, { force: true });
  };
  // A secret is the app's as soon as it is stored. A Hyperdrive only once the app is published on it.
  if (!kept && !hyperdrive) remember();
  const output = orSay(['deploy', '--env', copy, ...(hyperdrive ? ['--config', settingsWith(copy, hyperdrive.id)] : []), ...files.words]);
  files.tidy();
  if (!kept && hyperdrive) {
    remember();
    await hyperdrive.tidy();
  }
  signOut();
  console.log(hideAddresses(output));
  if (!isReal && otherSignIn()) console.log('Good to know: this computer also has its own Cloudflare sign-in, from something else. This command didn\'t use it or change it. Publishing the real copy will stop until you sign out of it.\n');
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
await db?.close();
