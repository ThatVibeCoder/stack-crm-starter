// Two copies started at the same moment.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT } from '../scripts/lib.mjs';
import { folder, freePort, start } from './start-app.mjs';

test('two copies started at once each open their own', async () => {
  const port = await freePort();
  const both = await Promise.all(['one', 'two'].map((name) => start(`${ROOT}scripts/start.mjs`, /Ready: \S+/, { PORT: String(port), CLIENT_BOARD_STATE: join(folder, name) })));
  try {
    for (const name of ['one', 'two']) assert.ok(existsSync(join(folder, name, 'engine', 'v3')), `${name} keeps the engine's own files to itself, so neither can lock the other out`);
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
