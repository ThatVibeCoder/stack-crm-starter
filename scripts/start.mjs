// `npm start`: runs the app on this computer with made-up clients. Nothing goes online.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 12)) {
  console.error(`This needs Node 22.12 or newer. You have ${process.versions.node}. Get the current one at nodejs.org.`);
  process.exit(1);
}
if (!existsSync(`${root}node_modules/wrangler`)) {
  console.log('First time here, so installing what the app needs...');
  if (spawnSync('npm', ['ci'], { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' }).status !== 0) process.exit(1);
}
const { WRANGLER, cleanEnv, wrangler } = await import('./lib.mjs');

const state = process.env.CLIENT_BOARD_STATE ?? `${root}.wrangler/state`;
const local = ['--local', '--persist-to', state];
console.log('Getting the database on this computer ready...');
wrangler(['d1', 'migrations', 'apply', 'client-board-local', ...local]);
const [{ results: [{ total }] }] = JSON.parse(wrangler(['d1', 'execute', 'client-board-local', ...local, '--json', '--command', 'SELECT count(*) AS total FROM accounts']));
if (!total) {
  wrangler(['d1', 'execute', 'client-board-local', ...local, '--yes', '--file', 'scripts/made-up-data.sql']);
  console.log('Added made-up clients and leads.');
}

const isFree = (port) => new Promise((resolve) => {
  const server = createServer().once('error', () => resolve(false)).once('listening', () => server.close(() => resolve(true)));
  server.listen(port, '127.0.0.1');
});
let port = Number(process.env.PORT ?? 8787);
while (!(await isFree(port))) port++;

const url = `http://localhost:${port}`;
const child = spawn(process.execPath, [WRANGLER, 'dev', 'src/local.js', '--local', '--ip', '127.0.0.1', '--port', String(port),
  '--inspector-port', '0', '--persist-to', state, '--var', 'MADE_UP_LOGIN:yes', '--show-interactive-dev-session=false', '--log-level', 'warn'],
{ cwd: root, env: cleanEnv(), stdio: ['ignore', 'inherit', 'inherit'] });
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => child.kill('SIGTERM'));
child.on('exit', (code) => process.exit(code ?? 0));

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
