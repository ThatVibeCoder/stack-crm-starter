// Shared by the scripts and the tests.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { Refusal } from '../src/refusal.js';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const WRANGLER = `${ROOT}node_modules/wrangler/bin/wrangler.js`;
export const CLI = `${ROOT}node_modules/wrangler/wrangler-dist/cli.js`; // what WRANGLER starts. npm start runs it directly, to be able to stop it.

// A setting left in the terminal must never decide which copy or account a command touches, or where it sends things. So every
// setting for Cloudflare's tool is left out, also one it only learns later, and a script adds the ones it needs. The ones that say
// where Cloudflare is, and the check that a server is who it says it is, are set, not only left out, because the tool also reads
// a .env file, and what is set here goes before that.
const FOR_THE_TOOL = /^(CLOUDFLARE|CF|WRANGLER)_\w+$/i;
// X_LOCAL_OBSERVABILITY: Cloudflare's tool saves a recording of every request to disk. Nothing here reads it, and on a
// busy disk it made pages take over 5 seconds (issue #35).
const ALWAYS = { WRANGLER_SEND_METRICS: 'false', WRANGLER_WRITE_LOGS: 'false', X_LOCAL_OBSERVABILITY: 'false' };
const LOGIN = 'dash.cloudflare.com';
const CLOUDFLARE = {
  CLOUDFLARE_API_BASE_URL: 'https://api.cloudflare.com/client/v4', WRANGLER_API_ENVIRONMENT: 'production', CLOUDFLARE_COMPLIANCE_REGION: 'public',
  WRANGLER_AUTH_DOMAIN: LOGIN, WRANGLER_AUTH_URL: `https://${LOGIN}/oauth2/auth`, WRANGLER_TOKEN_URL: `https://${LOGIN}/oauth2/token`, WRANGLER_REVOKE_URL: `https://${LOGIN}/oauth2/revoke`,
};
export function cleanEnv(extra = {}) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !FOR_THE_TOOL.test(name)));
  return { ...env, ...ALWAYS, ...extra, ...CLOUDFLARE, NODE_TLS_REJECT_UNAUTHORIZED: '1' };
}
// The names of the ones that were set, in the terminal or in a .env file the tool would read. Never what they are set to. An empty
// one, like CLOUDFLARE_API_TOKEN= with nothing after it, isn't set.
export function settingsForTheTool() {
  const ours = { ...ALWAYS, ...CLOUDFLARE };
  const inFiles = ['.env', '.env.local', '.env.practice', '.env.practice.local', '.env.real', '.env.real.local'].flatMap((name) => {
    try { return Object.entries(parseEnv(readFileSync(`${ROOT}${name}`, 'utf8'))); } catch { return []; } // no such file
  });
  return [...new Set([...Object.entries(process.env), ...inFiles].filter(([name, value]) => FOR_THE_TOOL.test(name) && value.trim() && value !== ours[name]).map(([name]) => name))];
}

// wrangler.jsonc is JSON with whole-line // comments.
export const readConfig = () => JSON.parse(readFileSync(`${ROOT}wrangler.jsonc`, 'utf8').replace(/^\s*\/\/.*$/gm, ''));

// File storage is optional online. A practice app must never read or write the real copy's bucket.
export function checkContentStorage(config) {
  const content = (part) => (part?.r2_buckets ?? []).filter((bucket) => bucket.binding === 'CONTENT_FILES');
  const copies = [config, config.env?.practice, config.env?.real].map(content);
  if (copies.some((list) => list.length > 1 || list.some((bucket) => !bucket.bucket_name?.trim() || bucket.remote))) {
    throw new Refusal(400, 'Give each copy at most one CONTENT_FILES bucket, with remote development off.');
  }
  const names = copies.flat().map(({ bucket_name }) => bucket_name.trim());
  if (new Set(names).size !== names.length) throw new Refusal(400, 'Use a different CONTENT_FILES bucket for each copy.');
}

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
    // Cloudflare's tool prints a link of its own here, to a page that is gone.
    return `Your Cloudflare account doesn't have a workers.dev name yet, so there is no address to publish to.\nOpen https://dash.cloudflare.com/?to=/:account/workers-and-pages and choose one (SETUP.md, step 3). Opening that page makes one if there is none. Then run the same command again.`;
  }
  if (/not logged in|not authenticated|wrangler login|CLOUDFLARE_API_TOKEN|Authentication error/i.test(output)) return 'Cloudflare didn\'t accept the sign-in. Run the same command again, and allow it when the browser page opens.';
  if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ETIMEDOUT|fetch failed/i.test(output)) return 'Couldn\'t reach Cloudflare. Check your internet, then run the same command again.';
  const line = output.split('\n').map((text) => text.trim()).find((text) => /\bERROR\b/.test(text));
  return `Cloudflare's tool could not finish.${line ? ` It said: ${line.replace(/^.*?ERROR\]?\s*/, '')}` : ''}`;
}

// For the last line of defence in a script: say it plainly, and keep the full text for Claude to read.
// A database address holds the password, so it must never be printed or kept in a file.
// Other tools' errors can name just a piece of it, so a script that has an address says so with neverShow().
const pieces = new Set();
export function neverShow(address) {
  let url;
  try { url = new URL(address); } catch { return; }
  for (const piece of [url.password, url.hostname, url.username, url.pathname.slice(1)]) {
    let plain = piece;
    try { plain = decodeURIComponent(piece); } catch { /* a stray % sign: hide it as it is */ }
    // A password with a quote or a % in it is written differently inside JSON and inside a web address.
    for (const text of [piece, plain, JSON.stringify(plain).slice(1, -1), encodeURIComponent(plain)]) if (text && !['postgres', 'localhost', '127.0.0.1'].includes(text)) pieces.add(text);
  }
}
export const neverShowWord = (word) => { if (word) pieces.add(word); };
// Text from outside can hold terminal codes, or characters that turn the text around it. They're taken out, but our own new lines stay.
const clean = (text) => text.replace(/\x1b\[[\d;?]*[A-Za-z]/g, '').replaceAll('\r\n', '\n').replace(/(?![\n\t])[\p{Cc}\p{Zl}\p{Zp}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, ' ');
export const oneLine = (text) => clean(String(text)).replace(/\s+/g, ' ');
const hidden = (text) => [...pieces].sort((a, b) => b.length - a.length).reduce((safe, piece) => safe.replaceAll(piece, '(hidden)'),
  text.replace(/postgres(ql)?:\/\/[^\s'"`]+/gi, '(database address hidden)'));
export function hideAddresses(text) {
  const safe = hidden(clean(String(text)));
  // JSON may also write any letter as \u and its number, and / as \/. Written the usual way again, is there something to hide?
  // Those are cleaned too, and a new line written that way becomes a space, so it can't pass for one of our own lines.
  const usual = clean(safe.replace(/\\u([\da-f]{4})/gi, (_, code) => String.fromCharCode(parseInt(code, 16)).replace(/\s/, ' ')).replaceAll('\\/', '/'));
  return hidden(usual) === usual ? safe : hidden(usual);
}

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

// Many people type just "yes" when it asks for a whole line. Ask for the rest once, so they don't have to start over.
export async function typedWhole(ask, line) {
  let answer = (await ask(`To go ahead, type: ${line}\n> `)).trim().toLowerCase();
  if (/^y(es)?[.!]?$/.test(answer)) answer = (await ask(`Almost. Type the whole line: ${line}\n> `)).trim().toLowerCase();
  return answer === line;
}
