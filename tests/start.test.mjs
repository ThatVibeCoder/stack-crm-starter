// `npm start` when things go wrong: an install that was cut off, and two copies started at the same moment.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, constants, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { ROOT, cleanEnv, portIsFree } from '../scripts/lib.mjs';
import { claimFolder } from '../scripts/one-at-a-time.mjs';

const folder = mkdtempSync(join(tmpdir(), 'client-board-start-'));
after(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5 }));

// Runs a start script until it prints `until`, or ends. stop() ends it the way Control and C does.
async function start(script, until, env) {
  const child = spawn(process.execPath, [script], { env: cleanEnv({ NO_OPEN: '1', ...env }), stdio: ['ignore', 'pipe', 'pipe'] });
  const ended = new Promise((resolve) => child.once('close', resolve));
  const run = { output: '', stop: async (how = 'SIGTERM') => { child.kill(how); await ended; } };
  await Promise.race([ended.then((status) => { run.status = status; }), new Promise((resolve) => {
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => { run.output += data; if (until.test(run.output)) resolve(); });
  })]);
  return run;
}

test('an install that lost a piece is noticed and done again', async () => {
  // A copy of the app with only the packages the check tries, and a stand-in for npm that needs no internet.
  const copy = join(folder, 'copy');
  const packages = join(copy, 'node_modules');
  const lock = JSON.parse(readFileSync(`${ROOT}node_modules/.package-lock.json`, 'utf8')).packages;
  const engine = (scope) => readdirSync(`${ROOT}node_modules/${scope}`).find((name) => /^(workerd-)?(darwin|linux|win32|windows)/.test(name));
  const engines = [`@cloudflare/${engine('@cloudflare')}`, `@esbuild/${engine('@esbuild')}`];
  const wanted = new Set();
  const need = (name) => {
    if (wanted.has(name) || !lock[`node_modules/${name}`]) return;
    wanted.add(name);
    if (name !== 'wrangler') Object.keys(lock[`node_modules/${name}`].dependencies ?? {}).forEach(need);
  };
  ['workerd', 'esbuild', 'wrangler', 'pg', '@electric-sql/pglite', ...engines].forEach(need);
  for (const name of wanted) cpSync(`${ROOT}node_modules/${name}`, join(packages, name), { recursive: true, mode: constants.COPYFILE_FICLONE });
  for (const name of ['scripts', 'src', 'migrations', 'package.json']) cpSync(`${ROOT}${name}`, join(copy, name), { recursive: true });
  const mark = join(packages, '.package-lock.json');
  writeFileSync(mark, '{}');

  const away = join(folder, 'away');
  const bin = join(folder, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'npm.mjs'), `import { appendFileSync, renameSync } from 'node:fs';
    appendFileSync(process.env.NPM_LOG, process.argv.slice(2).join(' ') + '\\n');
    if (process.env.NPM_FIXES) renameSync(process.env.AWAY, process.env.NPM_FIXES);`);
  writeFileSync(join(bin, 'npm'), `#!/bin/sh\nexec "${process.execPath}" "${join(bin, 'npm.mjs')}" "$@"\n`);
  writeFileSync(join(bin, 'npm.cmd'), `@"${process.execPath}" "${join(bin, 'npm.mjs')}" %*\r\n`);
  chmodSync(join(bin, 'npm'), 0o755);
  const log = join(folder, 'npm.log');
  const run = async (fixes = '') => {
    rmSync(log, { force: true });
    const started = await start(join(copy, 'scripts', 'start.mjs'), /Getting the database/, {
      PATH: `${bin}${delimiter}${process.env.PATH}`, NPM_LOG: log, NPM_FIXES: fixes, AWAY: away, CLIENT_BOARD_STATE: join(folder, 'copy-data') });
    await started.stop();
    return { ...started, npm: existsSync(log) ? readFileSync(log, 'utf8') : '' };
  };

  const whole = await run();
  assert.deepEqual([whole.npm, /Getting the database/.test(whole.output)], ['', true], `nothing is missing, so nothing is installed\n${whole.output}`);
  for (const piece of ['.package-lock.json', ...engines, 'workerd', 'esbuild', 'wrangler', 'pg', '@electric-sql/pglite', '@electric-sql/pglite/dist']) {
    const place = join(packages, piece);
    mkdirSync(dirname(place), { recursive: true });
    renameSync(place, away);
    const stuck = await run(); // npm says it worked, but the piece is still missing
    assert.deepEqual([stuck.npm, stuck.status], ['ci\n', 1], piece);
    assert.match(stuck.output, /Check your internet, then run npm start again/, piece);
    assert.doesNotMatch(stuck.output, /\n\s+at |Getting the database/, piece);
    const fixed = await run(place);
    assert.deepEqual([fixed.npm, /Getting the database/.test(fixed.output)], ['ci\n', true], `${piece}\n${fixed.output}`);
  }
});

async function freePort() {
  const free = createServer();
  return new Promise((resolve) => free.listen(0, '127.0.0.1', () => { const { port } = free.address(); free.close(() => resolve(port)); }));
}

test('stopping ends everything it started, so starting again right away works the same', async () => {
  const port = await freePort();
  const again = () => start(`${ROOT}scripts/start.mjs`, /Ready: \S+/, { PORT: String(port), CLIENT_BOARD_STATE: join(folder, 'again') });
  const address = new RegExp(`Ready: http://127\\.0\\.0\\.1:${port}\\b`);
  for (const how of ['SIGTERM', 'SIGKILL', 'SIGTERM']) {
    const run = await again();
    assert.match(run.output, address);
    await run.stop(how);
    // Killed outright (on Windows, always), it can't wait for the rest. They still have to end by themselves.
    const outright = how === 'SIGKILL' || process.platform === 'win32';
    for (let tries = 0; outright && tries < 50 && !(await portIsFree(port)); tries++) await new Promise((resolve) => setTimeout(resolve, 100));
    assert.ok(await portIsFree(port), `nothing is left behind after ${how}`);
  }
  rmSync(join(folder, 'again'), { recursive: true }); // Windows refuses this while anything still has a file open
});

test('one folder, one app: something left over never locks anyone out, and a running app always does', async () => {
  const state = join(folder, 'claimed');
  mkdirSync(state);
  writeFileSync(join(state, 'in-use'), String(process.pid)); // an older version's file, with a number that is now some other program's
  const left = (note) => {
    for (const name of readdirSync(state).filter((one) => /^in-use-/.test(one))) rmSync(join(state, name), { recursive: true });
    mkdirSync(join(state, 'in-use-7'));
    if (note !== null) writeFileSync(join(state, 'in-use-7', 'door'), note);
  };
  const other = createServer((socket) => socket.end('hello')).listen(0, '127.0.0.1'); // some other program has that port now
  const paused = createServer(() => {}).listen(0, '127.0.0.1'); // answers the door but says nothing
  await Promise.all([other, paused].map((server) => new Promise((resolve) => (server.listening ? resolve() : server.once('listening', resolve)))));
  try {
    for (const old of [null, '', '0', String(process.pid), `${await freePort()}-abc`, `${other.address().port}-abc`, '99999-abc']) {
      left(old);
      const { letGo } = await claimFolder(state);
      assert.ok(letGo, `"${old}" is left over`);
      assert.ok((await claimFolder(state)).runningIn, 'now it is running');
      assert.deepEqual(readdirSync(state).sort(), ['in-use', 'in-use-8'], 'nothing piles up');
      letGo();
    }
    left(`${paused.address().port}-abc`);
    assert.ok((await claimFolder(state)).runningIn, 'may be the app, paused');
  } finally { other.close(); paused.close(); }
});

test('one folder, one app: with many starting at the same moment, over and over, only ever one gets in', async () => {
  const state = join(folder, 'crowd');
  mkdirSync(state);
  const crowd = await Promise.all([1, 2, 3, 4].map(() => new Promise((resolve) => {
    const child = spawn(process.execPath, [`${ROOT}tests/claim-worker.mjs`, state, '60'], { stdio: ['ignore', 'ignore', 'pipe'] });
    let said = '';
    child.stderr.on('data', (data) => { said += data; });
    child.once('close', (status) => resolve({ status, said }));
  })));
  assert.deepEqual(crowd, Array(4).fill({ status: 0, said: '' })); // 240 turns, each one after an app that just ended
});

test('several ports in a row turn out to be taken: it keeps trying, and stops in plain words only after 20', async () => {
  // Every port here looks free, and is taken by the time the engine asks for it. So the engine is a stand-in that says what
  // the real one says when that happens, and opens only on the port it is told to.
  const copy = join(folder, 'taken');
  for (const name of ['scripts', 'src', 'migrations', 'package.json']) cpSync(`${ROOT}${name}`, join(copy, name), { recursive: true });
  mkdirSync(join(copy, 'node_modules', 'wrangler', 'wrangler-dist'), { recursive: true });
  for (const name of readdirSync(`${ROOT}node_modules`).filter((one) => one !== 'wrangler' && !one.startsWith('.'))) symlinkSync(`${ROOT}node_modules/${name}`, join(copy, 'node_modules', name), 'junction');
  writeFileSync(join(copy, 'node_modules', '.package-lock.json'), '{}');
  writeFileSync(join(copy, 'node_modules', 'wrangler', 'package.json'), '{"name":"wrangler"}');
  writeFileSync(join(copy, 'node_modules', 'wrangler', 'wrangler-dist', 'cli.js'), `
    const port = process.argv[process.argv.indexOf('--port') + 1];
    const word = process.argv.find((one) => one.startsWith('STARTED_AS:')).slice(11);
    require('node:fs').appendFileSync(process.env.TRIED, port + ' ');
    if (process.env.BROKEN) { console.error('[ERROR] Something else is wrong.'); process.exit(3); }
    if (port !== process.env.OPENS_ON) { console.error('[ERROR] Address already in use (127.0.0.1:' + port + '). Please check that you are not already running a server on this address.'); process.exit(1); }
    require('node:http').createServer((_, response) => response.setHeader('x-started-as', word).end()).listen(port, '127.0.0.1');`);
  const first = 20_000 + ((process.pid * 41) % 19_000);
  const log = join(folder, 'tried.txt');
  const run = async (env) => {
    rmSync(log, { force: true });
    const started = await start(join(copy, 'scripts', 'start.mjs'), /Ready: \S+/, { PORT: String(first), TRIED: log, CLIENT_BOARD_STATE: join(folder, 'taken-data'), ...env });
    if (started.status === undefined) await started.stop();
    return { ...started, tried: readFileSync(log, 'utf8').trim().split(' ').map(Number) };
  };
  const last = await run({ OPENS_ON: String(first + 6) });
  assert.match(last.output, new RegExp(`Ready: http://127\\.0\\.0\\.1:${first + 6}\\b`));
  assert.equal(last.tried.at(-1), first + 6);
  assert.doesNotMatch(last.output, /ERROR/, 'losing a port is not something to worry anyone with');

  const none = await run({ OPENS_ON: 'nowhere' });
  assert.equal(none.status, 1);
  assert.ok(none.tried.length <= 20 && none.tried.length > 10, String(none.tried));
  assert.match(none.output, new RegExp(`Every port from ${first} to ${first + 19} is taken.*run npm start again`));
  assert.doesNotMatch(none.output, /ERROR|\n\s+at /);

  const broken = await run({ BROKEN: '1' });
  assert.deepEqual([broken.status, broken.tried.length], [3, 1], 'any other trouble still stops at once');
  assert.match(broken.output, /Something else is wrong/);
});

test('two copies started at once each open their own', async () => {
  const port = await freePort();
  const both = await Promise.all(['one', 'two'].map((name) => start(`${ROOT}scripts/start.mjs`, /Ready: \S+/, { PORT: String(port), CLIENT_BOARD_STATE: join(folder, name) })));
  try {
    const urls = both.map(({ output }) => /Ready: (\S+)/.exec(output)?.[1]);
    assert.ok(urls[0] && urls[1] && urls[0] !== urls[1], both.map((run) => run.output).join('\n---\n'));
    for (const { output } of both) assert.doesNotMatch(output, /ERROR|already in use/);
    // A lead added in one must not turn up in the other.
    const api = (url, path, options) => fetch(`${url}/api${path}`, { ...options, headers: { cookie: 'made_up_login=owner', 'x-client-board': '1' } }).then((r) => r.json());
    await api(urls[0], '/leads', { method: 'POST', body: JSON.stringify({ name: 'Only in one' }) });
    const names = await Promise.all(urls.map(async (url) => (await api(url, '/leads')).filter((lead) => lead.name === 'Only in one').length));
    assert.deepEqual(names, [1, 0]);
  } finally { await Promise.all(both.map((run) => run.stop())); }
});
