// For the tests of publishing with a Supabase database: a copy of the app with a stand-in for Cloudflare, so they show what we ask
// it for, not what it does. Nothing goes online. Several test files use it, because each file gets 90 seconds in all.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { after, before, beforeEach } from 'node:test';
import { ROOT, cleanEnv } from '../scripts/lib.mjs';
import { newDatabase } from './helpers.mjs';
import { certificate, lockedDatabase } from './locked-database.mjs';

export const HOST = 'aws-0-made-up.pooler.supabase.com';
export const CERTIFICATE = '2458ce5a-0c35-4c7f-82c7-8e9487d3ff60';
export const folder = mkdtempSync(join(tmpdir(), 'client-board-hyperdrive-'));
const temporary = join(folder, 'temporary');
const [asked, commands] = [join(folder, 'asked.txt'), join(folder, 'commands.txt')];
export const live = join(folder, 'live.json'); // the bindings of each version that people are using now
export const older = certificate({ of: 'Made-up Older Signer' });
export const signer = certificate({ of: 'Made-up Signer' });
export let database, server;

before(async () => {
  database = await newDatabase('practice', true);
  server = await lockedDatabase({ url: database.url, by: signer, host: HOST });
  for (const name of ['scripts', 'src', 'public/content-rules.js', 'migrations', 'package.json', 'wrangler.jsonc']) cpSync(`${ROOT}${name}`, join(folder, name), { recursive: true });
  // Two made-up signers in place of Supabase's own. This database uses the second.
  writeFileSync(join(folder, 'src', 'supabase-certificates.js'), `export const SUPABASE_CERTIFICATES = ${JSON.stringify([older.text, signer.text])};`);
  mkdirSync(temporary);
  mkdirSync(join(folder, 'node_modules', 'wrangler', 'bin'), { recursive: true });
  for (const name of readdirSync(`${ROOT}node_modules`).filter((one) => one.startsWith('pg') || ['postgres-array', 'postgres-bytea', 'postgres-date', 'postgres-interval', 'xtend', 'split2'].includes(one))) {
    symlinkSync(`${ROOT}node_modules/${name}`, join(folder, 'node_modules', name), 'junction');
  }
  // Cloudflare's tool: writes down each command, and is signed in once it has been asked to.
  writeFileSync(join(folder, 'node_modules', 'wrangler', 'bin', 'wrangler.js'), `
    const fs = require('node:fs');
    const args = process.argv.slice(2).filter((word) => !word.startsWith('--env-file='));
    const state = process.env.CLIENT_BOARD_SIGN_IN + '/.wrangler/config/default.toml';
    fs.appendFileSync(${JSON.stringify(commands)}, args.join(' ') + '\\n');
    if (args[0] === 'login') { fs.mkdirSync(require('node:path').dirname(state), { recursive: true }); fs.writeFileSync(state, ''); }
    if (args[0] === 'whoami') { if (!fs.existsSync(state)) process.exit(1); console.log('{"accounts":[{"id":"account-one","name":"One"}]}'); }
    if (args[0] === 'auth') console.log('{"type":"oauth","token":"publish-only"}');
    if (args[0] === 'logout') fs.rmSync(state, { force: true });
    if (args[0] === 'deploy' && process.env.FAIL) { console.error('[ERROR] No luck with deploy'); process.exit(1); }
    // Like the real one: a secret stays with the app until it's changed, and anything else is only what this publish names.
    const now = fs.existsSync(${JSON.stringify(live)}) ? JSON.parse(fs.readFileSync(${JSON.stringify(live)})).flat() : [];
    const secret = { type: 'secret_text', name: 'DATABASE_URL' };
    const save = (bindings) => fs.writeFileSync(${JSON.stringify(live)}, JSON.stringify([bindings]));
    if (args[1] === 'put') save([...now.filter((one) => one.type === 'hyperdrive'), secret]);
    if (args[0] === 'deploy') {
      const named = args.includes('--config') ? JSON.parse(fs.readFileSync(args[args.indexOf('--config') + 1])).env.practice.hyperdrive : [];
      save([...now.filter((one) => one.type === 'secret_text'), ...named.map(({ binding, id }) => ({ type: 'hyperdrive', name: binding, id }))]);
      console.log('https://made-up.workers.dev');
    }`);
  // Cloudflare itself: writes down each question, and answers in the shape its own API pages show.
  writeFileSync(join(folder, 'cloudflare.mjs'), `
    import dns from 'node:dns';
    import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
    dns.lookup = (host, options, done) => (options.all ? done(null, [{ address: '127.0.0.1', family: 4 }]) : done(null, '127.0.0.1', 4));
    const START = 'https://api.cloudflare.com/client/v4/accounts/account-one';
    const { HAS = '[]', REFUSE, FULL, DEPLOYMENTS, NOT_FOUND, CHANGE, HOLD, NEW = 'a-new-one' } = process.env;
    let binds = 0;
    globalThis.fetch = async (url, { method, headers, body } = {}) => {
      if (!String(url).startsWith(START)) return new Response('', { status: 401 });
      const path = String(url).slice(START.length);
      const said = body && JSON.parse(body);
      appendFileSync(${JSON.stringify(asked)}, JSON.stringify({ method, path, said, signedIn: headers.authorization === 'Bearer publish-only', checks: process.env.NODE_TLS_REJECT_UNAUTHORIZED !== '0' }) + '\\n');
      const answer = (result) => Response.json({ success: true, errors: [], messages: [], result, ...(Array.isArray(result) && { result_info: { total_count: result.length } }) });
      if (REFUSE && path.startsWith(REFUSE)) return Response.json({ success: false, errors: [{ code: 2008, message: 'No luck with secret-word at ${HOST} for publish-only: ' + body + encodeURIComponent(said?.origin?.password ?? '') }], messages: [], result: null }, { status: 400 });
      if (FULL && method === 'POST' && path === '/hyperdrive/configs') return Response.json({ success: false, errors: [{ code: 1, message: 'Too many' }], messages: [], result: null }, { status: 400 });
      if (NOT_FOUND && path.startsWith('/workers/scripts/')) return Response.json({ success: false, errors: JSON.parse(NOT_FOUND).map((code) => ({ code, message: 'Something else' })) }, { status: 404 });
      if (DEPLOYMENTS && path.endsWith('/deployments')) return answer(JSON.parse(DEPLOYMENTS));
      if (path.startsWith('/workers/scripts/')) {
        if (!existsSync(${JSON.stringify(live)})) return Response.json({ success: false, errors: [{ code: 10007, message: 'This Worker does not exist on your account.' }] }, { status: 404 });
        const versions = JSON.parse(readFileSync(${JSON.stringify(live)}, 'utf8'));
        if (path.endsWith('/deployments')) return answer({ deployments: [{ versions: versions.map((_, i) => ({ version_id: String(i), percentage: 100 / versions.length })) }, { versions: [{ version_id: 'long-gone', percentage: 100 }] }] });
        return answer({ resources: { bindings: versions[Number(path.split('/').at(-1))] } });
      }
      if (path.startsWith('/mtls_certificates')) return answer(method === 'POST' ? { id: '${CERTIFICATE}' } : HAS !== '[]' ? [{ id: 'another', certificates: 'x' }, { id: '${CERTIFICATE}', certificates: ${JSON.stringify(signer.text.trim())} }] : []);
      if (path === '/hyperdrive/mtls/bind') return answer({ mtls_certificate_id: said.mtls_certificate_id, binding_status: ++binds < 3 ? 'pending_deployment' : 'active' });
      if (HOLD) { // this window waits here until the test lets it go on
        writeFileSync(HOLD + '-waiting', '');
        for (let tries = 0; !existsSync(HOLD) && tries < 600; tries++) await new Promise((resolve) => setTimeout(resolve, 100));
      }
      if (method === 'GET') return answer(JSON.parse(HAS));
      if (method === 'DELETE') return answer(null);
      const { password, ...origin } = said.origin;
      return answer({ ...said, id: NEW, origin, ...(CHANGE && JSON.parse(CHANGE)) });
    };`);
});
after(async () => { server.close(); await database.close(); rmSync(folder, { recursive: true, force: true }); });
beforeEach(() => { for (const file of [asked, commands, live, join(folder, '.online')]) rmSync(file, { recursive: true, force: true }); });

const lines = (file) => (existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n') : []);
export const inUse = () => JSON.parse(readFileSync(live, 'utf8')).map((bindings) => bindings.find(({ name }) => name === 'HYPERDRIVE')?.id);
// Runs one publish. What was asked and run before it is forgotten first. No address means nothing is pasted.
export async function publish(env = {}, address = `postgresql://postgres.ref:secret-word@${HOST}:${server.port}/postgres`, job = 'deploy') {
  for (const file of [asked, commands]) rmSync(file, { force: true });
  const others = readdirSync(temporary); // another window's
  const { CLAUDECODE: _d, CODEX_THREAD_ID: _e, CLIENT_BOARD_ONLINE: _f, ...clean } = cleanEnv();
  const child = spawn(process.execPath, ['--import', pathToFileURL(join(folder, 'cloudflare.mjs')).href, 'scripts/online.mjs', 'practice', job], {
    cwd: folder, stdio: ['ignore', 'pipe', 'pipe'], env: { ...clean, PRACTICE_DATABASE_URL: address, WAIT_MS: '1', NO_OPEN: '1', TMPDIR: temporary, TEMP: temporary, TMP: temporary, ...env } });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => { output += data; });
  const status = await new Promise((resolve) => child.once('close', resolve));
  assert.deepEqual(readdirSync(temporary).filter((name) => !others.includes(name)), [], 'no sign-in is left behind');
  return { status, output, questions: lines(asked).map((line) => JSON.parse(line)), commands: lines(commands) };
}

// Hyperdrives already in the account: an id, a name, and where it leads if not to this shop's database.
export const origin = () => ({ scheme: 'postgresql', host: HOST, port: server.port, database: 'postgres', user: 'postgres.ref' });
export const there = (...ones) => JSON.stringify(ones.map(([id, name, elsewhere]) => ({ id, name, caching: { disabled: true }, mtls: { ca_certificate_id: CERTIFICATE, sslmode: 'verify-full' }, origin: { ...origin(), ...elsewhere } })));
export const changes = (questions) => questions.filter((one) => one.method !== 'GET' && one.path.startsWith('/hyperdrive/configs')).map((one) => `${one.method} ${one.path}`);
export const OLDER = ['older', 'client-board-practice-20260101000000'];
export const LAST = ['last', 'client-board-practice-20260202000000'];

export const NOW = ['a-new-one', 'client-board-practice-20260303000000']; // what the first publish of a test made
export const FAILED = ['failed', 'client-board-practice-20260404000000']; // newer, but its publish failed
export const settled = async () => { const { status, output } = await publish(); assert.equal(status, 0, output); };
