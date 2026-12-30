// `npm start` when other programs keep taking the ports.
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT } from '../scripts/lib.mjs';
import { folder, start } from './start-app.mjs';

test('several ports in a row turn out to be taken: it keeps trying, and stops in plain words only after 20', async () => {
  // Every port here looks free, and is taken by the time the engine asks for it. So the engine is a stand-in that says what
  // the real one says when that happens, and opens only on the port it is told to.
  const copy = join(folder, 'taken');
  for (const name of ['scripts', 'src', 'public/content-rules.js', 'migrations', 'package.json']) cpSync(`${ROOT}${name}`, join(copy, name), { recursive: true });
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
  const first = 20_000 + ((process.pid * 41) % 12_000);
  const log = join(folder, 'tried.txt');
  const run = async (env) => {
    rmSync(log, { force: true });
    const started = await start(join(copy, 'scripts', 'start.mjs'), /Ready: \S+/, { PORT: String(first), TRIED: log, CLIENT_BOARD_STATE: join(folder, 'taken-data'), ...env });
    if (started.status === undefined) await started.stop();
    return { ...started, tried: readFileSync(log, 'utf8').trim().split(' ').map(Number) };
  };
  const last = await run({ OPENS_ON: String(first + 2) });
  assert.match(last.output, new RegExp(`Ready: http://127\\.0\\.0\\.1:${first + 2}\\b`));
  assert.match(last.output, new RegExp(`The app started on port ${first + 2}, because the ports before it weren't available\\.`));
  assert.equal(last.tried.at(-1), first + 2);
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
