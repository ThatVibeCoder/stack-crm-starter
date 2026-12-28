// Starts the app with a fresh database and opens it in the Chrome or Edge on this computer, for the screen tests.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { ROOT, cleanEnv } from '../scripts/lib.mjs';

export const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
// Its own port each run, so several test files, and several copies of this project, can run at the same time.
// Processes started together get neighboring numbers, so spread them out: the app may also move over by one.
export const PORT = 20_000 + ((process.pid * 37) % 19_000);
export let base, browser;
let server, otherApp;
for (const channel of ['chrome', 'msedge']) browser ??= await chromium.launch({ channel }).catch(() => undefined);
export const skip = browser ? false : 'NOT CHECKED: these need Google Chrome or Microsoft Edge on this computer';
const folder = mkdtempSync(join(tmpdir(), 'client-board-'));

export async function startApp({ portTaken = false } = {}) {
  if (skip) return;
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
  if (server) { server.kill('SIGTERM'); late.push(await within('the app', server.gone)); }
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
  if (late.includes('late')) setTimeout(() => process.exit(1), 1000).unref();
}

export async function open(who, address = 'leads', options = {}) {
  const context = await browser.newContext({ viewport: { width: 1360, height: 850 }, ...options });
  context.setDefaultTimeout(8000);
  const page = await context.newPage();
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
