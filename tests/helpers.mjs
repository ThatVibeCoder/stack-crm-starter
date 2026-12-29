// Runs the built app, exactly as it would be published, against its own Postgres in memory.
// Cloudflare's login is stood in for by a key pair made here, served from the same address the app asks.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';
import { Miniflare, Response, convertV4MiniflareOptions } from 'miniflare';
import { ROOT } from '../scripts/lib.mjs';
import { startDatabase } from '../scripts/local-database.mjs';
import { migrate } from '../scripts/migrate.mjs';

// Commands the tests run may not leave anything in the app's own .online folder: a real publish runs the tests first.
const notes = mkdtempSync(join(tmpdir(), 'client-board-notes-'));
process.env.CLIENT_BOARD_ONLINE = `${notes}/`;
process.on('exit', () => rmSync(notes, { recursive: true, force: true }));

export const TEAM = 'https://made-up-team.cloudflareaccess.com';
export const AUD = 'a'.repeat(64);
const keys = await generateKeyPair('RS256');
const publicKey = { ...(await exportJWK(keys.publicKey)), kid: 'key-1', alg: 'RS256', use: 'sig' };

export async function token(email, { claims = {}, key = keys.privateKey, kid = 'key-1', alg = 'RS256', aud = AUD, iss = TEAM, exp = '5m', drop = [] } = {}) {
  const payload = { email, type: 'app', ...claims };
  for (const name of drop) delete payload[name];
  const jwt = new SignJWT(payload).setProtectedHeader({ alg, kid }).setIssuedAt().setIssuer(iss).setAudience(aud);
  if (exp) jwt.setExpirationTime(exp);
  return jwt.sign(key);
}

// Each kind of starting database is made once per test file. Every test then gets its own copy, which is quicker.
const starts = {};
export async function newDatabase(copy, madeUpData) {
  const from = await (starts[`${copy} ${madeUpData}`] ??= (async () => {
    const first = await startDatabase();
    await migrate(first.db, copy);
    if (madeUpData) await first.db.query(readFileSync(`${ROOT}scripts/made-up-data.sql`, 'utf8'));
    const saved = await first.copy();
    await first.close();
    return saved;
  })());
  return startDatabase({ from });
}

// `hyperdrive`: it reaches the database through Cloudflare's Hyperdrive, as a published app with a Supabase address does.
export async function openApp({ hyperdrive = false, folder = 'practice', entry = 'index.js', vars = {}, madeUpData = true, certs = () => Response.json({ keys: [publicKey] }) } = {}) {
  const database = await newDatabase(vars.COPY ?? 'practice', madeUpData);
  const mf = new Miniflare(convertV4MiniflareOptions({
    modules: [{ type: 'ESModule', path: 'app.js', contents: readFileSync(`${ROOT}.tmp/${folder}/${entry}`, 'utf8') }],
    compatibilityDate: '2026-12-01',
    compatibilityFlags: ['nodejs_compat'],
    bindings: { COPY: 'practice', TEAM_DOMAIN: TEAM, POLICY_AUD: AUD, ...(!hyperdrive && { DATABASE_URL: database.url }), ...vars },
    ...(hyperdrive && { hyperdrives: { HYPERDRIVE: database.url.replace('//postgres@', '//postgres:made-up@') } }),
    serviceBindings: { ASSETS: () => new Response('a page') },
    outboundService: (request) => (request.url === `${TEAM}/cdn-cgi/access/certs` ? certs() : new Response('no', { status: 500 })),
  }));
  const { db } = database;
  const raw = (path, options = {}) => mf.dispatchFetch(`https://app.example${path}`, options);
  const as = async (email) => {
    const jwt = await token(email);
    const call = (method) => async (path, body) => {
      const response = await raw(`/api${path}`, {
        method,
        headers: { 'cf-access-jwt-assertion': jwt, ...(body ? { 'x-client-board': '1' } : {}) },
        body: body && JSON.stringify(body),
      });
      return { status: response.status, body: await response.json() };
    };
    return { get: call('GET'), post: call('POST'), patch: call('PATCH') };
  };
  return { mf, db, url: database.url, raw, as, owner: await as('olive@example.com'), staff: await as('sam@example.com'), close: async () => { await mf.dispose(); await database.close(); } };
}

// A second business in the same database, to prove the two can't see each other.
export const OTHER_BUSINESS = `
INSERT INTO accounts (id, name, created_at) VALUES ('acct-2', 'Other Studio', '2026-01-01T00:00:00.000Z');
INSERT INTO stages VALUES ('other-new', 'acct-2', 'Other New', 'open', 'blue', 1), ('other-won', 'acct-2', 'Other Won', 'won', 'green', 2), ('other-lost', 'acct-2', 'Other Lost', 'lost', 'gray', 3);
INSERT INTO team (id, account_id, email, name, role, created_at, updated_at) VALUES ('team-zed', 'acct-2', 'zed@example.com', 'Zed Other', 'owner', 'x', 'x');
INSERT INTO clients (id, account_id, name, email, created_at, updated_at) VALUES ('other-client', 'acct-2', 'Other Client', 'other@example.com', 'x', 'x');
INSERT INTO clients (id, account_id, name, created_at, updated_at, deleted_at, deleted_by) VALUES ('other-trashed', 'acct-2', 'Other Trashed', 'x', 'x', '2026-01-01T00:00:00.000Z', 'Zed');
INSERT INTO leads (id, account_id, name, stage_id, position, created_at, updated_at) VALUES ('other-lead', 'acct-2', 'Other Lead', 'other-new', 5, 'x', 'x');`;
