// `npm start` when an install was cut off, and stopping it and starting again.
import assert from 'node:assert/strict';
import { chmodSync, constants, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { test } from 'node:test';
import { ROOT, portIsFree } from '../scripts/lib.mjs';
import { folder, freePort, start } from './start-app.mjs';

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
  // A temporary folder may be inside another install. Block fallback to its packages
  // when we move a local piece away, including engine subpaths and package.json.
  for (const name of wanted) {
    const guard = join(folder, 'node_modules', name);
    mkdirSync(guard, { recursive: true });
    writeFileSync(join(guard, 'package.json'), '{"exports":{}}');
  }
  for (const name of wanted) cpSync(`${ROOT}node_modules/${name}`, join(packages, name), { recursive: true, mode: constants.COPYFILE_FICLONE });
  for (const name of ['scripts', 'src', 'public/content-rules.js', 'migrations', 'package.json']) cpSync(`${ROOT}${name}`, join(copy, name), { recursive: true });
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

test('stopping ends everything it started, so starting again right away works the same', async () => {
  const port = await freePort();
  const again = () => start(`${ROOT}scripts/start.mjs`, /Ready: \S+/, { PORT: String(port), CLIENT_BOARD_STATE: join(folder, 'again') });
  const address = new RegExp(`Ready: http://127\\.0\\.0\\.1:${port}\\b`);
  const api = (path, options) => fetch(`http://127.0.0.1:${port}/api${path}`, { ...options, headers: { cookie: 'made_up_login=owner', 'x-client-board': '1' } }).then((r) => r.json());
  const kept = [];
  for (const how of ['SIGTERM', 'SIGKILL', 'SIGTERM']) {
    const run = await again();
    assert.match(run.output, address);
    const content = await api('/content/setup');
    assert.equal(content.brands.length, 2, run.output);
    assert.equal(new Set(content.profiles.map(p=>p.platform)).size, 6);
    assert.equal(content.files.length, 38, 'the same originals survive every restart');
    assert.equal((await api('/content/posts?platform=x')).length, 32);
    const names = (await api('/leads')).map((lead) => lead.name);
    assert.deepEqual(kept.filter((name) => !names.includes(name)), [], 'what was saved before is still there');
    kept.push(`Saved before ${how} ${kept.length}`);
    await api('/leads', { method: 'POST', body: JSON.stringify({ name: kept.at(-1) }) });
    await run.stop(how);
    // Killed outright (on Windows, always), it can't wait for the rest. They still have to end by themselves.
    const outright = how === 'SIGKILL' || process.platform === 'win32';
    for (let tries = 0; outright && tries < 50 && !(await portIsFree(port)); tries++) await new Promise((resolve) => setTimeout(resolve, 100));
    assert.ok(await portIsFree(port), `nothing is left behind after ${how}`);
  }
  // Saving a recording of every request made pages very slow on a busy disk (issue #35).
  const saved = readdirSync(join(folder, 'again'), { recursive: true }).map(String);
  assert.ok(saved.some((name) => name.startsWith('engine')), `this looks where Cloudflare's tool saves things: ${saved.join(' ')}`);
  assert.deepEqual(saved.filter((name) => /observability|trace/i.test(name)), [], 'requests are not recorded');
  rmSync(join(folder, 'again'), { recursive: true }); // Windows refuses this while anything still has a file open
});
