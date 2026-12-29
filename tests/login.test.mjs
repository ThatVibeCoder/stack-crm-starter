import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { after, before, test } from 'node:test';
import { generateKeyPair } from 'jose';
import { ROOT } from '../scripts/lib.mjs';
import { AUD, TEAM, newDatabase, openApp, token } from './helpers.mjs';

let app;
before(async () => { app = await openApp(); });
after(() => app.close());
const visit = async (jwt, path = '/api/clients') => (await app.raw(path, { headers: jwt ? { 'cf-access-jwt-assertion': jwt } : {} })).status;

test('a good login gets in', async () => {
  assert.equal(await visit(await token('olive@example.com')), 200);
  assert.equal(await visit(await token('OLIVE@Example.com')), 200);
});

test('no login gets nothing, on data, pages and files', async () => {
  for (const path of ['/api/clients', '/api/me', '/api/nothing', '/', '/app.js', '/index.html', '/styles.css']) assert.equal(await visit(null, path), 401, path);
});

test('every kind of bad token is refused', async () => {
  const stranger = await generateKeyPair('RS256');
  const good = await token('olive@example.com');
  const [head, body, signature] = good.split('.');
  const changed = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url')), email: 'sam@example.com' })).toString('base64url');
  const none = `${Buffer.from('{"alg":"none"}').toString('base64url')}.${body}.`;
  const bad = {
    'signed by someone else': await token('olive@example.com', { key: stranger.privateKey }),
    'unknown key': await token('olive@example.com', { key: stranger.privateKey, kid: 'key-9' }),
    'made for another app': await token('olive@example.com', { aud: 'b'.repeat(64) }),
    'made by another team': await token('olive@example.com', { iss: 'https://other.cloudflareaccess.com' }),
    'run out': await token('olive@example.com', { exp: Math.floor(Date.now() / 1000) - 60 }),
    'never runs out': await token('olive@example.com', { exp: null }),
    'not valid yet': await token('olive@example.com', { claims: { nbf: Math.floor(Date.now() / 1000) + 600 } }),
    'no email': await token('', { drop: ['email'] }),
    'wrong type': await token('olive@example.com', { claims: { type: 'org' } }),
    'shared secret': await token('olive@example.com', { key: new TextEncoder().encode('x'.repeat(32)), alg: 'HS256' }),
    'email changed after signing': `${head}.${changed}.${signature}`,
    'signature removed': `${head}.${body}.`,
    'no algorithm': none,
    nonsense: 'hello',
  };
  for (const [name, jwt] of Object.entries(bad)) assert.equal(await visit(jwt), 401, name);
});

test('a token in a cookie or a typed-in email header is not enough', async () => {
  const headers = { cookie: `CF_Authorization=${await token('olive@example.com')}`, 'cf-access-authenticated-user-email': 'olive@example.com' };
  assert.equal((await app.raw('/api/clients', { headers })).status, 401);
});

test('signed in but not on the team, or turned off, is refused', async () => {
  assert.equal(await visit(await token('nico@example.com')), 403);
  await app.db.query("UPDATE team SET active = 0 WHERE id = 'team-sam'");
  assert.equal(await visit(await token('sam@example.com')), 403);
  assert.equal(await visit(await token('sam@example.com'), '/'), 403);
});

test('turned off while the app is open: the very next page, data or other file is refused', async () => {
  const one = await openApp();
  try {
    const headers = { 'cf-access-jwt-assertion': await token('sam@example.com') };
    const status = async (path) => (await one.raw(path, { headers })).status;
    const closed = ['/', '/index.html', '/example-clients.csv', '/a/app.js', '/app.js/', '/app.json', '/logo.svg', '/api/me', '/api/clients', '/api/leads', '/api/app.js'];
    for (const path of ['/', '/api/me', '/api/clients', '/api/leads']) assert.equal(await status(path), 200, path);
    await one.db.query("UPDATE team SET active = 0 WHERE id = 'team-sam'");
    for (const path of closed) assert.equal(await status(path), 403, path);
    // On purpose: the same scripts, styles and icon everyone gets, with no client in them.
    for (const path of ['/app.js', '/styles.css', '/icon.svg']) assert.equal(await status(path), 200, path);
  } finally { await one.close(); }
});

test('opening a page asks the database about the person once, not again for every file', async () => {
  // Every request that needs the database opens its own connection, so stand in between and count them.
  const database = await newDatabase('practice', true);
  let asked = 0;
  const between = createServer((caller) => {
    asked++;
    const real = connect(new URL(database.url).port, '127.0.0.1');
    caller.pipe(real).pipe(caller);
    for (const [one, other] of [[caller, real], [real, caller]]) one.on('error', () => {}).on('close', () => other.destroy());
  });
  await new Promise((resolve) => between.listen(0, '127.0.0.1', resolve));
  const counted = await openApp({ vars: { DATABASE_URL: `postgresql://postgres@127.0.0.1:${between.address().port}/postgres` } });
  try {
    const headers = { 'cf-access-jwt-assertion': await token('olive@example.com') };
    const questions = async (path) => { const before = asked; assert.equal((await counted.raw(path, { headers })).status, 200, path); return asked - before; };
    const files = readdirSync(`${ROOT}public`).filter((name) => !/\.(html|csv|json)$/.test(name));
    assert.ok(files.length >= 19 && files.includes('app.js'), files.join(' '));
    for (const name of files) assert.equal(await questions(`/${name}`), 0, name);
    // The list of agent teams is about the owner's own business, so it asks like the data does.
    for (const path of ['/', '/agent-teams-example.json', '/api/me', '/api/leads']) assert.equal(await questions(path), 1, path);
  } finally { await counted.close(); between.close(); await database.close(); }
});

test('with the login settings missing or wrong, it is closed to everyone', async () => {
  for (const vars of [{ POLICY_AUD: '' }, { TEAM_DOMAIN: '' }, { POLICY_AUD: 'PASTE-PRACTICE-AUD' }, { TEAM_DOMAIN: 'https://evil.example' }]) {
    const closed = await openApp({ vars });
    try {
      const jwt = await token('olive@example.com', { aud: vars.POLICY_AUD || AUD, iss: vars.TEAM_DOMAIN || TEAM });
      assert.equal((await closed.raw('/api/clients', { headers: { 'cf-access-jwt-assertion': jwt } })).status, 401);
    } finally { await closed.close(); }
  }
});

test('if the login keys cannot be fetched, it refuses', async () => {
  const cut = await openApp({ certs: () => { throw new Error('down'); } });
  try {
    const status = (await cut.raw('/api/clients', { headers: { 'cf-access-jwt-assertion': await token('olive@example.com') } })).status;
    assert.ok(status === 503 || status === 401, String(status));
  } finally { await cut.close(); }
});

test('the made-up login does not exist in what gets published', async () => {
  for (const folder of ['practice', 'real']) {
    const built = readFileSync(`${ROOT}.tmp/${folder}/index.js`, 'utf8');
    assert.doesNotMatch(built, /made.up.login|olive@|only-this-computer|generateKeyPair/i, folder);
  }
  assert.match(readFileSync(`${ROOT}.tmp/local/local.js`, 'utf8'), /made_up_login/, 'the search above would notice it');

  // Even with its switch turned on and the address pretending to be this computer.
  for (const folder of ['practice', 'real']) {
    const published = await openApp({ folder, vars: { MADE_UP_LOGIN: 'yes', COPY: 'local' } });
    try {
      for (const address of ['http://localhost', 'http://127.0.0.1', 'https://app.example']) {
        const got = await published.mf.dispatchFetch(`${address}/api/clients`, { headers: { cookie: 'made_up_login=owner' } });
        assert.equal(got.status, 401, address);
        assert.equal((await published.mf.dispatchFetch(`${address}/made-up-login?as=owner`, { redirect: 'manual' })).headers.get('set-cookie'), null);
      }
    } finally { await published.close(); }
  }
});

test('if the made-up login were published by mistake, it still refuses', async () => {
  const headers = { cookie: 'made_up_login=owner' };
  const cases = [
    ['https://client-board.example.workers.dev', { MADE_UP_LOGIN: 'yes', COPY: 'local' }, 403],
    ['http://localhost', { COPY: 'local' }, 403],
    ['http://localhost', { MADE_UP_LOGIN: 'yes', COPY: 'real' }, 403],
    ['http://localhost', { MADE_UP_LOGIN: 'yes', COPY: 'local' }, 200],
  ];
  for (const [address, vars, expected] of cases) {
    const local = await openApp({ folder: 'local', entry: 'local.js', vars });
    try { assert.equal((await local.mf.dispatchFetch(`${address}/api/clients`, { headers })).status, expected, address); } finally { await local.close(); }
  }
});

test('answers are never cached, framed or saved from another website', async () => {
  const jwt = await token('olive@example.com');
  const good = await app.raw('/', { headers: { 'cf-access-jwt-assertion': jwt } });
  assert.match(good.headers.get('cache-control'), /no-store/);
  assert.match(good.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  const forged = await app.raw('/api/clients', { method: 'POST', headers: { 'cf-access-jwt-assertion': jwt }, body: '{"name":"Forged"}' });
  assert.equal(forged.status, 403);
});
