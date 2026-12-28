// Starts the app with a fresh database and opens it in the Chrome or Edge on this computer, for the screen tests.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { ROOT, cleanEnv } from '../scripts/lib.mjs';

export const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
export let base;
let browser, server;
for (const channel of ['chrome', 'msedge']) browser ??= await chromium.launch({ channel }).catch(() => undefined);
export const skip = browser ? false : 'NOT CHECKED: these need Google Chrome or Microsoft Edge on this computer';
const folder = mkdtempSync(join(tmpdir(), 'client-board-'));

export async function startApp() {
  if (skip) return;
  // Its own port each run, so two copies of this project can be tested at the same time.
  server = spawn(process.execPath, ['scripts/start.mjs'], { cwd: ROOT, env: cleanEnv({ NO_OPEN: '1', PORT: String(20_000 + (process.pid % 20_000)), CLIENT_BOARD_STATE: folder }) });
  let output = '';
  base = await new Promise((resolve, reject) => {
    const read = (data) => { output += data; const m = /Ready: (\S+)/.exec(output); if (m) resolve(m[1]); };
    server.stdout.on('data', read);
    server.stderr.on('data', read);
    server.on('exit', () => reject(new Error(`npm start stopped:\n${output}`)));
  });
}
export async function stopApp() {
  await browser?.close();
  if (server) { const gone = new Promise((resolve) => server.once('close', resolve)); server.kill('SIGTERM'); await gone; }
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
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
