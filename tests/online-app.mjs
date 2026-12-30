// For the tests of publishing: a copy of the app with a stand-in for Cloudflare's tool. Nothing here goes online.
// Those tests are in several files because each file gets 90 seconds in all, and Cloudflare's real tool is slow to start.
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { after, before, beforeEach } from 'node:test';
import { ROOT, WRANGLER, cleanEnv } from '../scripts/lib.mjs';
import { newDatabase } from './helpers.mjs';

export const folder = mkdtempSync(join(tmpdir(), 'client-board-online-'));
export const temporary = join(folder, 'temporary'); // where the sign-in's own folder is made
export const leftBehind = () => readdirSync(temporary);
export const log = join(folder, 'log.txt');
export const given = join(folder, 'given.txt'); // the settings each command of the tool was given
export let database;
before(async () => {
  database = await newDatabase('practice', true);
  for (const name of ['scripts', 'src', 'public/content-rules.js', 'migrations', 'package.json', 'wrangler.jsonc']) cpSync(`${ROOT}${name}`, join(folder, name), { recursive: true });
  mkdirSync(temporary);
  mkdirSync(join(folder, 'node_modules', 'wrangler', 'bin'), { recursive: true });
  for (const name of readdirSync(`${ROOT}node_modules`).filter((one) => one.startsWith('pg') || ['postgres-array', 'postgres-bytea', 'postgres-date', 'postgres-interval', 'xtend', 'split2'].includes(one))) {
    symlinkSync(`${ROOT}node_modules/${name}`, join(folder, 'node_modules', name), 'junction');
  }
  // It keeps "signed in" as a file in the folder it was given, writes down each command, and can be told to fail one.
  // With REAL_TOOL, signing in and out is done by the real one, and it writes down which sign-in publishing would use.
  writeFileSync(join(folder, 'node_modules', 'wrangler', 'bin', 'wrangler.js'), `
    const fs = require('node:fs');
    const noEnvFile = process.argv.slice(2).filter((word) => word.startsWith('--env-file='));
    const args = process.argv.slice(2).filter((word) => !noEnvFile.includes(word));
    // Only here, in the tests' own copy, is the real tool sent to a stand-in. The scripts have no way to do that.
    const { STAND_IN: at } = process.env;
    const env = { ...process.env, ...(at && { WRANGLER_AUTH_URL: at + '/auth', WRANGLER_TOKEN_URL: at + '/token', WRANGLER_REVOKE_URL: at + '/revoke', CLOUDFLARE_API_BASE_URL: at + '/api' }) };
    const real = (stdio, ...more) => require('node:child_process').spawnSync(process.execPath, [...process.execArgv, ${JSON.stringify(WRANGLER)}, ...more, ...noEnvFile], { stdio, encoding: 'utf8', env });
    fs.appendFileSync(${JSON.stringify(given)}, JSON.stringify({ step: args[0], envFiles: noEnvFile.map((word) => fs.readFileSync(word.slice(11), 'utf8')), settings: Object.fromEntries(Object.entries(process.env).filter(([name]) => /^(CLOUDFLARE|CF|WRANGLER)_/i.test(name))) }) + '\\n');
    const note = (line) => fs.appendFileSync(${JSON.stringify(log)}, line + '\\n');
    const state = process.env.CLIENT_BOARD_SIGN_IN + '/.wrangler/config/default.toml';
    note(args.join(' '));
    if (process.env.FAIL && args.join(' ').startsWith(process.env.FAIL)) {
      console.error('[ERROR] No luck with ' + (args[0] === 'secret' ? fs.readFileSync(0, 'utf8') : args[0]));
      process.exit(1);
    }
    const wait = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
    if (process.env.SLOW === args[0]) wait(5000);
    for (let tries = 0; process.env.HOLD === args[0] && !fs.existsSync(${JSON.stringify(join(folder, 'go-on'))}) && tries < 300; tries++) wait(100);
    if (process.env.REAL_TOOL) {
      if (['login', 'whoami', 'logout', 'auth'].includes(args[0])) process.exit(real('inherit', ...args, ...(args[0] === 'login' ? ['--callback-host', '127.0.0.1', '--callback-port', process.env.BACK_TO] : [])).status);
      if (process.env.DROP) { // the connection goes away in the middle of this step
        require('node:child_process').spawnSync(process.execPath, ['-e', 'fetch(process.env.DROP).catch(() => {})']);
        console.error('[ERROR] fetch failed');
        process.exit(1);
      }
      note('used ' + JSON.parse(real('pipe', 'auth', 'token', '--json').stdout).token);
    } else {
      if (args[0] === 'whoami') { if (!fs.existsSync(state)) process.exit(1); console.log('{"accounts":[{"id":"1","name":"One"}]}'); }
      if (args[0] === 'login') { fs.mkdirSync(require('node:path').dirname(state), { recursive: true }); fs.writeFileSync(state, ''); }
      if (args[0] === 'logout') { fs.rmSync(state, { force: true }); require('node:diagnostics_channel').channel('undici:request:headers').publish({ request: { path: '/oauth2/revoke' }, response: { statusCode: 200 } }); }
      if (['secret', 'deploy'].includes(args[0]) && !fs.existsSync(state)) process.exit(1);
    }
    if (args[0] === 'auth' && !process.env.REAL_TOOL) console.log('{"type":"oauth","token":"publish-only"}');
    if (args[1] === 'put') fs.writeFileSync(${JSON.stringify(join(folder, 'stored'))}, '');
    if (args.includes('--assets')) note('files ' + fs.readdirSync(args[args.indexOf('--assets') + 1]).sort().join(' '));
    if (args[0] === 'deploy') console.log('https://made-up.workers.dev');`);
  // Cloudflare itself, asked what the published app uses. With REAL_TOOL the question goes on to that test's own stand-in.
  writeFileSync(join(folder, 'no-internet.mjs'), `import { existsSync } from 'node:fs';
    const real = fetch;
    const CLOUDFLARE = 'https://api.cloudflare.com/client/v4';
    globalThis.fetch = async (url, options) => {
      if (String(url).startsWith(CLOUDFLARE)) {
        const { REAL_TOOL, STAND_IN, NO_APP, NO_ADDRESS } = process.env;
        if (REAL_TOOL) return real(STAND_IN + '/api' + String(url).slice(CLOUDFLARE.length), options);
        const stored = existsSync(${JSON.stringify(join(folder, 'stored'))});
        if (NO_APP || (!stored && !NO_ADDRESS)) return Response.json({ success: false, errors: [{ code: 10007, message: 'This Worker does not exist on your account.' }] }, { status: 404 });
        return Response.json({ success: true, result: String(url).endsWith('/deployments') ? { deployments: [{ versions: [{ version_id: 'v1', percentage: 100 }] }] }
          : { resources: { bindings: NO_ADDRESS ? [] : [{ name: 'DATABASE_URL', type: 'secret_text' }] } } });
      }
      return process.env.VISIT ? real(process.env.VISIT, options) : new Response('', { status: 401 });
    };`);
});
after(async () => { await database.close(); rmSync(folder, { recursive: true, force: true }); });
beforeEach(() => { rmSync(log, { force: true }); rmSync(given, { force: true }); rmSync(join(folder, 'stored'), { force: true }); rmSync(join(folder, '.online'), { recursive: true, force: true }); });

export async function online(args, env = {}, watch = () => {}, options = {}) {
  const { CLAUDECODE: _c, CODEX_THREAD_ID: _d, CLIENT_BOARD_ONLINE: _e, ...clean } = cleanEnv();
  const child = spawn(process.execPath, ['--import', pathToFileURL(join(folder, 'no-internet.mjs')).href, 'scripts/online.mjs', ...args], {
    cwd: folder, stdio: ['ignore', 'pipe', 'pipe'], env: { ...clean, PRACTICE_DATABASE_URL: database.url, WAIT_MS: '1', NO_OPEN: '1', TMPDIR: temporary, TEMP: temporary, TMP: temporary, ...env }, ...options });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => { output += data; watch(output, child); });
  const status = await new Promise((resolve) => child.once('close', resolve));
  return { status, output, commands: existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((line) => line.split(' ')[0]) : [] };
}

// The real tool, with a stand-in for Cloudflare itself. It gives out one sign-in, and writes down everything it is sent.
export async function withRealTool(home, extra = () => ({}), secrets = undefined, revoke = 200) {
  const heard = [];
  const cloudflare = createServer(async (request, response) => {
    let body = '';
    for await (const data of request) body += data;
    heard.push(`${request.url} ${request.headers.authorization ?? ''} ${body}`);
    if (request.url === '/drop') { cloudflare.close(); cloudflare.closeAllConnections(); return; }
    const page = (result) => ({ success: true, errors: [], messages: [], result, result_info: { page: 1, per_page: 50, count: 1, total_count: 1, total_pages: 1 } });
    const answers = {
      '/token': { access_token: 'publish-only', refresh_token: 'publish-only-refresh', expires_in: 3600, scope: 'account:read user:read', token_type: 'bearer' },
      '/revoke': {}, '/api/user': page({ id: 'u', email: 'olive@example.com' }), '/api/accounts': page([{ id: 'a'.repeat(32), name: 'Olive' }]),
      '/api/memberships': page([{ id: 'm', account: { id: 'a'.repeat(32), name: 'Olive' }, roles: [] }]),
    };
    const app = `/api/accounts/${'a'.repeat(32)}/workers/scripts/client-board-practice`;
    if (request.method === 'GET' && request.url.startsWith(app)) {
      if (!secrets) response.statusCode = 404;
      Object.assign(answers, secrets ? { [`${app}/deployments`]: page({ deployments: [{ versions: [{ version_id: 'v1', percentage: 100 }] }] }), [`${app}/versions/v1`]: page({ resources: { bindings: secrets } }) }
        : { [request.url]: { success: false, errors: [{ code: 10007, message: 'This Worker does not exist on your account.' }], messages: [], result: null } });
    }
    if (request.url === '/revoke') response.statusCode = revoke;
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify(answers[request.url.split('?')[0]] ?? page({})));
  });
  await new Promise((resolve) => cloudflare.listen(0, '127.0.0.1', resolve));
  const at = `http://127.0.0.1:${cloudflare.address().port}`;
  // Its own port for the way back, so another run on this computer can't get in the way.
  const free = createServer();
  const port = await new Promise((resolve) => free.listen(0, '127.0.0.1', () => { const { port: found } = free.address(); free.close(() => resolve(found)); }));
  const env = { REAL_TOOL: '1', BACK_TO: String(port), HOME: home, USERPROFILE: home, APPDATA: join(home, 'roaming'), LOCALAPPDATA: join(home, 'local'), XDG_CONFIG_HOME: join(home, 'xdg'), XDG_CACHE_HOME: join(folder, 'cache'),
    STAND_IN: at, ...extra(at) };
  let allowed = false;
  const result = await online(['practice', 'deploy'], env, (soFar) => {
    const link = new RegExp(`(${at}/auth\\?\\S+)\\s`).exec(soFar)?.[1];
    if (!link || allowed) return;
    allowed = true; // the click on Allow: the browser goes back to the tool with a code
    const { redirect_uri: usual, state } = Object.fromEntries(new URL(link).searchParams);
    const back = `http://127.0.0.1:${port}${new URL(usual).pathname}?code=yes&state=${state}`;
    // The tool prints the link just before it starts listening, so the first knock can be too early.
    const click = (tries) => fetch(back, { redirect: 'manual' }).catch(() => tries && setTimeout(click, 100, tries - 1));
    click(100);
  });
  if (cloudflare.listening) await new Promise((resolve) => { cloudflare.close(resolve); cloudflare.closeAllConnections(); });
  return { ...result, heard };
}
export const ours = () => leftBehind().filter((name) => name.startsWith('client-board'));
