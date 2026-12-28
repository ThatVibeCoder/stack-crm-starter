// `npm start`: runs the app on this computer with made-up clients. Nothing goes online.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 12)) {
  console.error(`This needs Node 22.12 or newer. You have ${process.versions.node}. Get the current one at nodejs.org.`);
  process.exit(1);
}
if (!['wrangler', 'pg', '@electric-sql/pglite-socket'].every((name) => existsSync(`${root}node_modules/${name}`))) {
  console.log('First time here, so installing what the app needs...');
  if (spawnSync('npm', ['ci'], { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' }).status !== 0) process.exit(1);
}
const { WRANGLER, cleanEnv, portIsFree, stopPlainly } = await import('./lib.mjs');
process.on('uncaughtException', stopPlainly);
const { startDatabase } = await import('./local-database.mjs');
const { migrate } = await import('./migrate.mjs');

const state = process.env.CLIENT_BOARD_STATE ?? `${root}.local-database`;
mkdirSync(state, { recursive: true });

// Two apps writing to one database folder would ruin it, so the first one leaves its process number here.
const inUse = `${state}/in-use`;
const running = (id) => { try { process.kill(id, 0); return true; } catch (error) { return error.code === 'EPERM'; } };
const claim = () => writeFileSync(inUse, String(process.pid), { flag: 'wx' });
try { claim(); } catch (error) {
  if (error.code !== 'EEXIST') throw error;
  if (running(Number(readFileSync(inUse, 'utf8')) || 0)) {
    console.error('The app is already running from this folder, in another window. Use that one, or stop it first with Control and C.');
    process.exit(1);
  }
  rmSync(inUse); // left behind by a crash or a restart
  claim();
}
process.on('exit', () => rmSync(inUse, { force: true }));

console.log('Getting the database on this computer ready...');
const database = await startDatabase({ folder: `${state}/data` });
await migrate(database.db, 'local');
if (!(await database.db.query('SELECT 1 FROM accounts')).rows.length) {
  await database.db.query(readFileSync(`${root}scripts/made-up-data.sql`, 'utf8'));
  console.log('Added made-up clients and leads.');
}

let port = Number(process.env.PORT ?? 8787);
while (!(await portIsFree(port))) port++;

// The number, not "localhost", so this can never open some other app.
const url = `http://127.0.0.1:${port}`;
const child = spawn(process.execPath, [WRANGLER, 'dev', 'src/local.js', '--local', '--ip', '127.0.0.1', '--port', String(port),
  '--inspector-port', '0', '--var', 'MADE_UP_LOGIN:yes', '--var', `DATABASE_URL:${database.url}`, '--show-interactive-dev-session=false', '--log-level', 'warn'],
{ cwd: root, env: cleanEnv(), stdio: ['ignore', 'inherit', 'inherit'] });
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => child.kill('SIGTERM'));
child.on('exit', async (code) => { await database.close(); process.exit(code ?? 0); });

for (let tries = 0; tries < 120; tries++) {
  await new Promise((resolve) => setTimeout(resolve, 250));
  const ready = await fetch(`${url}/made-up-login`).then((r) => r.ok, () => false);
  if (!ready) continue;
  console.log(`\nReady: ${url}\nTo stop it, press Control and C.\n`);
  if (!process.env.NO_OPEN) {
    const opener = { darwin: 'open', win32: 'explorer' }[process.platform] ?? 'xdg-open';
    spawn(opener, [url], { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
  }
  break;
}
