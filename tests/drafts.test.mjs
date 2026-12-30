import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

test('local drafts use verified loopback staff access and recover the same batch', async t => {
  const entry = resolve('scripts/crm.mjs');
  const state = await mkdtemp(join(tmpdir(), 'crm-drafts-'));
  const brand = '633d2e57-c1ff-4e77-83c7-3e9dadc7bb40';
  const profile = '6e4afc8e-80b9-4bdc-85da-8c02fcfe0c6b';
  const batch = 'ba07e358-ed67-4e95-a419-16aa901836cc';
  const id = '4244383b-17de-4e6d-927f-b779b1ad3cb6';
  const draft = { batch, brand, platform: 'x', choices: [{ profile, when: null }], caption: 'A private test caption.', media: [], options: {} };
  const requests = [];
  const posts = new Map();
  let lost = true;
  const server = createServer(async (req, res) => {
    requests.push(req.url);
    if (req.url === '/made-up-login') {
      res.setHeader('x-started-as', 'the-drafts-test');
      return res.end();
    }
    assert.equal(req.headers.cookie, 'made_up_login=staff');
    assert.equal(req.headers['x-client-board'], '1');
    res.setHeader('content-type', 'application/json');
    if (req.url === '/api/content/setup') {
      assert.equal(req.method, 'GET');
      return res.end(JSON.stringify({
        brands: [{ id: brand, name: 'Kite & Grid', zone: 'UTC' }],
        profiles: [{ id: profile, brand_id: brand, platform: 'x', handle: 'kite_test' }],
        files: [], storage: true,
      }));
    }
    if (req.url === '/api/content/intake') {
      assert.equal(req.method, 'POST');
      const parts = [];
      for await (const chunk of req) parts.push(chunk);
      const body = JSON.parse(Buffer.concat(parts).toString('utf8'));
      assert.deepEqual(body, { ...draft, agent: 'Helper' });
      posts.set(body.batch, [{ id }]);
      if (lost) {
        lost = false;
        return req.socket.destroy();
      }
      return res.end(JSON.stringify(posts.get(batch)));
    }
    assert.equal(req.url, '/api/content/batches/' + batch);
    assert.equal(req.method, 'GET');
    res.end(JSON.stringify(posts.get(batch)));
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const port = server.address().port;
  const note = join(state, 'open-at.json');
  await writeFile(note, JSON.stringify({ port, word: 'the-drafts-test' }));
  function run(input, ...args) {
    const child = spawn(process.execPath, [entry, ...args], { env: { ...process.env, CLIENT_BOARD_STATE: state } });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
    let output = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { output += chunk; });
    return new Promise(resolve => child.once('close', code => resolve({ code, output })));
  }

  for (const name of ['content', 'drafts']) {
    const result = await run('', name);
    assert.equal(result.code, 0, result.output);
    assert.match(result.output, /Pretend only/);
    assert.ok(result.output.includes(profile));
    assert.match(result.output, /Example JSON/);
  }

  for (const payload of [{ ...draft, agent: 'Other' }, { ...draft, intent: 'draft' }, { ...draft, media: ['https://example.com/file.jpg'] },
    { ...draft, choices: [{ profile, command: 'pwd' }] }]) {
    const result = await run(JSON.stringify(payload), 'drafts', '--agent', 'Helper');
    assert.equal(result.code, 1, result.output);
    assert.doesNotMatch(result.output, /private test caption/);
  }
  const tooLarge = await run('x'.repeat(64_001), 'drafts', '--agent', 'Helper');
  assert.equal(tooLarge.code, 1);
  assert.match(tooLarge.output, /under 64 KB/);
  const multiline = await run(JSON.stringify(draft), 'drafts', '--agent', 'Helper\nOwner');
  assert.equal(multiline.code, 1);
  assert.ok(!requests.includes('/api/content/intake'));

  const sent = await run(JSON.stringify(draft), 'content', 'review', '--agent', 'Helper');
  assert.equal(sent.code, 0, sent.output);
  assert.ok(sent.output.includes('/#content/x/post/' + id));
  assert.doesNotMatch(sent.output, /private test caption/);
  assert.ok(requests.includes('/api/content/batches/' + batch));
  const replay = await run(JSON.stringify(draft), 'drafts', '--agent', 'Helper');
  assert.equal(replay.code, 0, replay.output);
  assert.equal(posts.size, 1);
  assert.equal(replay.output, sent.output);

  await writeFile(note, JSON.stringify({ port, word: 'a-different-run' }));
  const stale = await run('', 'content');
  assert.equal(stale.code, 1);
  assert.match(stale.output, /isn't running/);
  assert.equal(requests.at(-1), '/made-up-login');
});
