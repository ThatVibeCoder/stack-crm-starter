// Shared by the scripts and the tests.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { fileURLToPath } from 'node:url';
import { Refusal } from '../src/refusal.js';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const WRANGLER = `${ROOT}node_modules/wrangler/bin/wrangler.js`;
export const CLI = `${ROOT}node_modules/wrangler/wrangler-dist/cli.js`; // what WRANGLER starts. npm start runs it directly, to be able to stop it.

// A setting left in the terminal must never decide which copy a command touches.
export function cleanEnv(extra = {}) {
  const { CLOUDFLARE_ENV: _, ...env } = process.env;
  return { ...env, WRANGLER_SEND_METRICS: 'false', WRANGLER_WRITE_LOGS: 'false', ...extra };
}

export function wrangler(args, options = {}) {
  const result = spawnSync(process.execPath, [WRANGLER, ...args], { cwd: ROOT, env: cleanEnv(), encoding: 'utf8', ...options });
  if (result.status !== 0) throw new CloudflareError(`${result.stdout ?? ''}\n${result.stderr ?? ''}\n${result.error?.message ?? ''}`);
  return result.stdout;
}

// wrangler.jsonc is JSON with whole-line // comments.
export const readConfig = () => JSON.parse(readFileSync(`${ROOT}wrangler.jsonc`, 'utf8').replace(/^\s*\/\/.*$/gm, ''));

// Every way two lists of rows differ, row by row and field by field. Names the field, never its contents.
export function differences(expected, actual) {
  const found = [];
  const left = new Map(actual.map((row) => [row.id, row]));
  for (const row of expected) {
    const other = left.get(row.id);
    left.delete(row.id);
    if (!other) { found.push(`${row.id}: missing`); continue; }
    for (const key of new Set([...Object.keys(row), ...Object.keys(other)])) if (row[key] !== other[key]) found.push(`${row.id}: ${key} is different`);
  }
  for (const id of left.keys()) found.push(`${id}: extra`);
  return found;
}

export class CloudflareError extends Error {
  constructor(output) {
    super(plainWords(output));
    this.output = output;
  }
}

// Turns what Cloudflare's tool printed into one thing to do next.
export function plainWords(raw) {
  const output = raw.replace(/\x1b\[[\d;]*[A-Za-z]/g, '');
  if (/workers\.dev subdomain/i.test(output)) {
    const link = /https:\/\/dash\.cloudflare\.com\/\S*workers\/onboarding/.exec(output)?.[0] ?? 'https://dash.cloudflare.com/?to=/:account/workers-and-pages';
    return `Your Cloudflare account doesn't have a workers.dev name yet, so there is no address to publish to.\nOpen ${link} and choose one (SETUP.md, step 3), then run the same command again.`;
  }
  if (/not logged in|not authenticated|wrangler login|CLOUDFLARE_API_TOKEN|Authentication error/i.test(output)) return 'This computer isn\'t connected to Cloudflare. Run: npx wrangler login\nThen run the same command again.';
  if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ETIMEDOUT|fetch failed/i.test(output)) return 'Couldn\'t reach Cloudflare. Check your internet, then run the same command again.';
  const line = output.split('\n').map((text) => text.trim()).find((text) => /\bERROR\b/.test(text));
  return `Cloudflare's tool could not finish.${line ? ` It said: ${line.replace(/^.*?ERROR\]?\s*/, '')}` : ''}`;
}

// For the last line of defence in a script: say it plainly, and keep the full text for Claude to read.
// A database address holds the password, so it must never be printed or kept in a file.
export const hideAddresses = (text) => String(text).replace(/postgres(ql)?:\/\/[^\s'"`]+/gi, '(database address hidden)');

export function stopPlainly(error) {
  mkdirSync(`${ROOT}.tmp`, { recursive: true });
  writeFileSync(`${ROOT}.tmp/last-error.txt`, hideAddresses(`${error.stack ?? error}\n\n${error.output ?? ''}`));
  console.error(`\nStopped: ${hideAddresses(error instanceof CloudflareError || error instanceof Refusal ? error.message : `Something unexpected went wrong. ${error.message}`)}\nThe full details are in .tmp/last-error.txt. Claude can read that file.`);
  process.exit(1);
}

// Is any app already answering on this port? It may be listening on only one of the computer's two
// kinds of address, and "localhost" could open either, so knock on both.
export async function portIsFree(port) {
  const knock = (host) => new Promise((resolve) => {
    const socket = connect({ port, host });
    const done = (answered) => { socket.destroy(); resolve(answered); };
    socket.setTimeout(1000, () => done(true)).once('connect', () => done(true)).once('error', () => done(false));
  });
  return !(await Promise.all([knock('127.0.0.1'), knock('::1')])).includes(true);
}
