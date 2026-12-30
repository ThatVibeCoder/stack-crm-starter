// `npm start`: runs the app on this computer with made-up clients. Nothing goes online.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 12)) {
  console.error(`This needs Node 22.12 or newer. You have ${process.versions.node}. Get the current one at nodejs.org.`);
  process.exit(1);
}
// npm writes .package-lock.json last, so without it the install was cut off. And npm can say it finished without the
// engines (Cloudflare's, and the one that builds the app), if the internet dropped. So try each part, not just look for it.
const TRY = "require('workerd'); require('esbuild').transformSync(''); require.resolve('wrangler/package.json'); require('pg'); require('@electric-sql/pglite')";
const installed = () => existsSync(`${root}node_modules/.package-lock.json`)
  && spawnSync(process.execPath, ['-e', TRY], { cwd: root }).status === 0;
if (!installed()) {
  console.log('Installing what the app needs. The first time takes a minute or two...');
  const { status } = spawnSync('npm', ['ci'], { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });
  if (status !== 0 || !installed()) {
    console.error('\nThe install did not finish. Check your internet, then run npm start again.');
    process.exit(1);
  }
}
const { CLI, cleanEnv, portIsFree, stopPlainly } = await import('./lib.mjs');
process.on('uncaughtException', stopPlainly);
const { claimFolder } = await import('./one-at-a-time.mjs');
const { startDatabase } = await import('./local-database.mjs');
const { migrate } = await import('./migrate.mjs');

const state = process.env.CLIENT_BOARD_STATE ?? `${root}.local-database`;
mkdirSync(state, { recursive: true });

const { runningIn } = await claimFolder(state);
if (runningIn) {
  console.error(`The app is already running from this folder, in another window. Use that one, or stop it first with Control and C.\nIf you're sure it isn't running, delete this and try again: ${runningIn}`);
  process.exit(1);
}

console.log('Getting the database on this computer ready...');
const database = await startDatabase({ folder: `${state}/data` });
await migrate(database.db, 'local');
const exampleNote = state + '/content-examples.json';
if (!(await database.db.query('SELECT 1 FROM accounts')).rows.length) {
  // Keep the same dates and resume only a demo we started here, even if all ports were busy.
  writeFileSync(exampleNote, JSON.stringify({ day:new Date().toLocaleDateString('en-CA'), pending:true }));
  await database.db.query(readFileSync(`${root}scripts/made-up-data.sql`, 'utf8'));
  const { addMadeUpMonths } = await import('./made-up-months.mjs');
  await addMadeUpMonths(database.db, 'local', new Date().toLocaleDateString('en-CA'));
  console.log('Added made-up clients, leads, meetings and tasks.');
}

// The Agent teams page follows your departments folder, once `npm run teams` has been told where it is.
const { updateTeams } = await import('./teams.mjs');
// A test's own copy (CLIENT_BOARD_STATE) leaves the page alone.
const notes = [];
try { if (!process.env.CLIENT_BOARD_STATE) updateTeams(undefined, { say: (note) => notes.push(note) }); } catch (error) { console.log(`Agent teams: ${error.message}`); }
if (notes.length) console.log(`Agent teams: ${notes.length} thing${notes.length === 1 ? '' : 's'} in your teams folder couldn't be shown. To see which: npm run teams`);

// Only local development includes the separate file reader. A test uses its own folder.
const library = resolve(state, 'agent-files.json');
if (!existsSync(library)) writeFileSync(library, '[]', { flag: 'wx', mode: 0o600 });
// Keep the import local to this launch. The dev server watches the JSON for changes.
const entry = '.wrangler/local-' + crypto.randomUUID() + '.js';
mkdirSync(root + '.wrangler', { recursive: true });
const importPath = relative(root + '.wrangler', library).replaceAll('\\', '/');
writeFileSync(root + entry, `import { localWithFiles } from '../src/local.js';
import files from ${JSON.stringify(importPath.startsWith('.') ? importPath : './' + importPath)};
export default localWithFiles(files);`, { flag: 'wx', mode: 0o600 });
process.once('exit', () => rmSync(root + entry, { force: true }));
let child;
let stopping = false;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// Asks it to stop, which works on Windows too (see stop-together.mjs), and insists if it hasn't after 5 seconds.
function stop(one) {
  if (!one || one.asked) return;
  one.asked = true;
  if (one.connected) one.send('shutdown', () => {}); else one.kill();
  const insist = setTimeout(() => one.kill('SIGKILL'), 5000);
  one.gone.then(() => clearTimeout(insist));
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => { stopping = true; stop(child); });

// Starts the app on a port. Gives back its address, or null if another program got that port first. Two copies of
// this app starting together both see the port free, and both answer the same way. So ours is given a random word,
// and only the server that says it back is ours.
let word;
async function startOn(port) {
  const url = `http://127.0.0.1:${port}`; // the number, not "localhost", so this can never open some other app
  word = crypto.randomUUID();
  // --persist-to: Cloudflare's tool keeps files of its own. Two copies sharing them can lock each other out as they start.
  child = spawn(process.execPath, ['--no-warnings', '--import', new URL('stop-together.mjs', import.meta.url).href, CLI, 'dev', entry, '--local', '--ip', '127.0.0.1', '--port', String(port),
    '--inspector-port', '0', '--persist-to', `${state}/engine`, '--var', 'MADE_UP_LOGIN:yes', '--var', `STARTED_AS:${word}`, '--var', 'TEAMS_FOR:olive@example.com', '--var', `DATABASE_URL:${database.url}`,
    '--show-interactive-dev-session=false', '--log-level', 'warn'],
  { cwd: root, env: cleanEnv(), stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  const ours = child;
  // Held back until we know how it went, so losing a port to someone else doesn't print a frightening error.
  let held = [];
  const showAll = () => { for (const data of held ?? []) process.stderr.write(data); held = null; };
  for (const stream of [ours.stdout, ours.stderr]) stream.on('data', (data) => { if (held) held.push(data); else process.stderr.write(data); });
  ours.gone = new Promise((resolve) => ours.once('exit', (code) => resolve(code ?? 0)));
  const saidAll = new Promise((resolve) => ours.once('close', resolve)); // the last words can arrive after it ends
  let ended = false;
  ours.gone.then(() => { ended = true; });
  for (let tries = 0; tries < 240; tries++) {
    await wait(250);
    const answer = await fetch(`${url}/made-up-login`, { signal: AbortSignal.timeout(5000) }).then((r) => r.headers.get('x-started-as') ?? 'someone else', () => null);
    if (answer === word) { showAll(); return url; }
    if (stopping) return null;
    if (answer || ended) {
      if (ended) await Promise.race([saidAll, wait(1000)]);
      // Whoever took it may have let go again already, so what the engine said counts too.
      const taken = answer || !(await portIsFree(port)) || /Address already in use/i.test(Buffer.concat(held).toString());
      stop(ours);
      const code = await ours.gone;
      if (taken) { console.log(`Something else just took port ${port}, so trying the next one.`); return null; }
      showAll();
      await database.close();
      process.exit(code || 1);
    }
  }
  showAll();
  stop(ours);
  await ours.gone;
  throw new Error('The app did not start within a minute.');
}

const firstPort = Number(process.env.PORT ?? 8787);
const lastPort = Math.min(firstPort + 19, 65_535);
let port = firstPort;
let url = null;
while (!url && !stopping && port <= lastPort) {
  if (await portIsFree(port)) url = await startOn(port);
  if (!url) port++;
}
if (!url && !stopping) {
  await database.close();
  console.error(`\nEvery port from ${firstPort} to ${lastPort} is taken by another program, so the app has nowhere to open. Close some other programs, or restart your computer, then run npm start again.`);
  process.exit(1);
}
const note = `${state}/open-at.json`; // so scripts/crm.mjs can find this app, and be sure it is this one
if (url) {
  if (existsSync(exampleNote)) {
    const example = JSON.parse(readFileSync(exampleNote,'utf8'));
    if (example.pending && !stopping) {
      try {
        const { openData } = await import('../src/data.js');
        const { seedContent } = await import('./made-up-content.mjs');
        const data = await openData(database.db,'olive@example.com','local');
        if (data?.seedPosts) {
          await seedContent(data,url,example);
          writeFileSync(exampleNote,JSON.stringify({pending:false}));
          console.log('Added made-up posts and pictures for six platforms.');
        }
      } catch {
        if (!stopping) console.log('The Content examples are incomplete. Check local file storage and restart to finish them.');
      }
    }
  }
  writeFileSync(note, JSON.stringify({ port, word }));
  if (port !== firstPort) console.log(`\nThe app started on port ${port}, because the ports before it weren't available.`);
  console.log(`\nReady: ${url}\nTo stop it, press Control and C.\n`);
  if (!process.env.NO_OPEN) {
    const opener = { darwin: 'open', win32: 'explorer' }[process.platform] ?? 'xdg-open';
    spawn(opener, [url], { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
  }
}
const code = await child?.gone;
rmSync(note, { force: true });
await database.close();
// Its engine can take a moment longer to let go of the address. Wait, so starting again right away gets the same one.
for (let tries = 0; url && tries < 50 && !(await portIsFree(port)); tries++) await wait(100);
process.exit(code ?? 0);
