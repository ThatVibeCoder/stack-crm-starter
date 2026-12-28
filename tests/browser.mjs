// Starts the app with a fresh database and opens it in the Chrome or Edge on this computer, for the screen tests.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { ROOT, cleanEnv, portIsFree } from '../scripts/lib.mjs';
import { startDatabase } from '../scripts/local-database.mjs';
import { migrate } from '../scripts/migrate.mjs';

export const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
// Its own port each run, so several test files, and several copies of this project, can run at the same time.
// Processes started together get neighboring numbers, so spread them out: the app may also move over by one.
export const PORT = 20_000 + ((process.pid * 37) % 19_000);
export let base, browser;
let server, otherApp;
for (const channel of ['chrome', 'msedge']) browser ??= await chromium.launch({ channel, handleSIGTERM: false, handleSIGINT: false, handleSIGHUP: false }).catch(() => undefined);
export const skip = browser ? false : 'NOT CHECKED: these need Google Chrome or Microsoft Edge on this computer';
const folder = mkdtempSync(join(tmpdir(), 'client-board-'));

// When the test runner's time limit stops this file, stop at once. Playwright's own way waits for Chrome, which may be the thing that is stuck.
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.once(signal, () => { server?.kill('SIGTERM'); process.exit(1); });

// `sql` changes the made-up data before the app first opens, for what no screen can do yet, such as renaming a stage.
export async function startApp({ portTaken = false, sql } = {}) {
  if (skip) return;
  if (sql) {
    const { db, close } = await startDatabase({ folder: join(folder, 'data') });
    await migrate(db, 'local');
    for (const step of [readFileSync(`${ROOT}scripts/made-up-data.sql`, 'utf8'), ...sql]) await db.query(step);
    await close();
  }
  if (portTaken) { // another app has the port, listening on every address
    otherApp = createServer((_, response) => response.end('another app'));
    await new Promise((resolve) => otherApp.once('error', resolve).listen(PORT, '::', resolve));
  }
  server = spawn(process.execPath, ['scripts/start.mjs'], { cwd: ROOT, env: cleanEnv({ NO_OPEN: '1', PORT: String(PORT), CLIENT_BOARD_STATE: folder }) });
  server.gone = new Promise((resolve) => server.once('close', resolve));
  let output = '';
  base = await new Promise((resolve, reject) => {
    const read = (data) => { output += data; const m = /Ready: (\S+)/.exec(output); if (m) resolve(m[1]); };
    server.stdout.on('data', read);
    server.stderr.on('data', read);
    server.on('exit', () => reject(new Error(`npm start stopped:\n${output}`)));
  });
}

// Cleaning up must never hang the whole run, so each step gets a few seconds and says so if it runs out.
const within = (what, promise) => {
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(() => { console.error(`Cleaning up: ${what} did not close in 10 seconds.`); resolve('late'); }, 10_000); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
};
export async function stopApp() {
  const late = [];
  if (browser) late.push(await within('the browser', browser.close()));
  otherApp?.close();
  if (server) {
    server.kill('SIGTERM');
    late.push(await within('the app', server.gone));
    // On Windows that ends it outright, and its engine lets go a moment later. Until then its files can't be deleted.
    let engine = !base || await portIsFree(new URL(base).port);
    for (let tries = 0; tries < 50 && !engine; tries++) { await new Promise((resolve) => setTimeout(resolve, 100)); engine = await portIsFree(new URL(base).port); }
    if (!engine) { console.error('Cleaning up: the app\'s engine was still running 5 seconds later.'); late.push('late'); }
  }
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
  if (late.includes('late')) { process.exitCode = 1; setTimeout(() => process.exit(1), 1000).unref(); }
}

// Chrome sometimes never answers when asked for a new window, and that wait has no limit of its own.
// After one stall the rest of the file fails at once, instead of waiting again for every test.
let stuck = false;
export async function newWindow(options) {
  const message = 'Chrome did not open a new window in 15 seconds, so this file was not checked. Save this output, then run it again.';
  if (stuck) throw new Error(message);
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => { stuck = true; reject(new Error(message)); }, 15_000); });
  const opening = (async () => {
    const context = await browser.newContext(options);
    context.setDefaultTimeout(8000);
    return context.newPage();
  })();
  opening.catch(() => {}); // it may still fail after we stopped waiting
  return Promise.race([opening, late]).finally(() => clearTimeout(timer));
}

export async function open(who, address = 'leads', options = {}) {
  const page = await newWindow({ viewport: { width: 1360, height: 850 }, ...options });
  page.errors = [];
  page.on('pageerror', (error) => page.errors.push(error.message));
  await page.goto(`${base}/made-up-login?as=${who}`);
  await page.goto(`${base}/#${address}`);
  await page.locator('h1').waitFor();
  return page;
}
export const api = (page, method, path, body) => page.evaluate(async ([m, p, b]) => (await fetch(`/api${p}`, { method: m, headers: { 'x-client-board': '1' }, body: b && JSON.stringify(b) })).json(), [method, path, body]);
export const day = (count) => { const d = new Date(); d.setDate(d.getDate() + count); return d.toLocaleDateString('en-CA'); };
export const count = (page, key, value) => page.locator(`nav a[data-count="${key}"] b`, { hasText: new RegExp(`^${value}$`) }).waitFor();
