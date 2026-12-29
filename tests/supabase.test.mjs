// Supabase signs its databases' certificates itself. These check that the app connects to a database Supabase signed for,
// and to nothing that only claims to be one. The certificates here are made up on the spot and never saved.
import assert from 'node:assert/strict';
import { X509Certificate, createHash } from 'node:crypto';
import dns from 'node:dns';
import { after, before, mock, test } from 'node:test';
import { startDatabase } from '../scripts/local-database.mjs';
import { connectionSettings, openDatabase } from '../src/db.js';
import { SUPABASE_CERTIFICATES } from '../src/supabase-certificates.js';
import { certificate, lockedDatabase } from './locked-database.mjs';

const SUPABASE = 'aws-0-made-up.pooler.supabase.com';
const NEON = 'ep-made-up.neon.tech';
const shipped = [...SUPABASE_CERTIFICATES];

const signer = certificate({ of: 'Made-up Signer' });
const stranger = certificate({ of: 'Made-up Signer' }); // the same name, but a different key
let database;
before(async () => {
  database = await startDatabase();
  // Every name leads to this computer, so the app's own code runs with a real-looking address.
  mock.method(dns, 'lookup', (host, options, done) => (options.all ? done(null, [{ address: '127.0.0.1', family: 4 }]) : done(null, '127.0.0.1', 4)));
});
after(async () => { mock.restoreAll(); await database.close(); });

// Asks one question the way the app does. `trusted` stands in for Supabase's own certificates.
async function ask({ trusted = shipped, address = SUPABASE, host = SUPABASE, by = signer, ends }) {
  const server = await lockedDatabase({ url: database.url, by, host, ends });
  SUPABASE_CERTIFICATES.splice(0, Infinity, ...trusted);
  const db = openDatabase(`postgresql://postgres:secret-word@${address}:${server.port}/postgres?sslmode=disable`);
  const said = mock.method(console, 'error', () => {});
  try {
    const { rows } = await db.query('SELECT 1 AS one');
    return { answer: rows[0].one, heard: server.seen.heard };
  } catch (error) {
    return { refused: error.message, code: String(said.mock.calls.find(({ arguments: [words] }) => /^Could not connect/.test(words))?.arguments[1]), heard: server.seen.heard };
  } finally {
    said.mock.restore();
    SUPABASE_CERTIFICATES.splice(0, Infinity, ...shipped);
    await db.close();
    server.close();
  }
}

function assertRefused(result, code) {
  assert.match(result.refused ?? 'it connected', /couldn't prove it's the right one/);
  assert.match(result.code, code);
  assert.equal(result.heard, 0, 'it was told nothing: no name, no password');
}

test("a database with its own signer: refused without that signer's certificate, accepted with it, refused with another", async () => {
  assertRefused(await ask({}), /SELF_SIGNED|UNABLE_TO/); // only Supabase's real certificates are trusted, so this is an impostor
  const right = await ask({ trusted: [signer.text] });
  assert.equal(right.answer, 1);
  assert.ok(right.heard > 0);
  assert.equal((await ask({ trusted: [...shipped, signer.text] })).answer, 1, 'one more certificate on the list is enough when Supabase changes it');
  assertRefused(await ask({ trusted: [stranger.text] }), /CERT|UNABLE_TO/);
});

test('the right signer is not enough: the name and the dates are checked too', async () => {
  assertRefused(await ask({ trusted: [signer.text], host: 'somewhere-else.example.com' }), /ALTNAME/);
  assertRefused(await ask({ trusted: [signer.text], ends: -1 }), /EXPIRED/);
});

test("Supabase's certificates count for Supabase's addresses only", async () => {
  assertRefused(await ask({ trusted: [signer.text], address: NEON, host: NEON }), /SELF_SIGNED|UNABLE_TO/);
  const check = (host) => connectionSettings(`postgresql://me:pass@${host}/postgres?sslmode=no-verify`).ssl;
  for (const host of [SUPABASE, 'db.abcdefghijklmnopqrst.supabase.co', 'DB.ABC.SUPABASE.CO']) assert.deepEqual(check(host), { rejectUnauthorized: true, ca: shipped }, host);
  for (const host of [NEON, 'supabase.co.example.com', 'db.notsupabase.co', 'db.supabase.co.uk', 'db.supabase-co.com']) assert.deepEqual(check(host), { rejectUnauthorized: true }, host);
});

test("a setting on the computer can't turn the check off", async () => {
  const was = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
  try {
    assertRefused(await ask({}), /SELF_SIGNED|UNABLE_TO/);
    assertRefused(await ask({ address: NEON, host: NEON }), /SELF_SIGNED|UNABLE_TO/);
  } finally { if (was === undefined) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED; else process.env.NODE_TLS_REJECT_UNAUTHORIZED = was; }
});

test("the certificates in the app are Supabase's own two", () => {
  const found = shipped.map((text) => new X509Certificate(text));
  assert.deepEqual(found.map((one) => createHash('sha256').update(one.raw).digest('hex')), [
    '807025ad50d4ed219d2c9c7d299c004f824eb00cf7f65afef607d07b72e6cafa',
    '5f9b77951a7aa1303f9b58eea9bfa89e358cfdc15f9786ff10d4930a722c9ae2',
  ]);
  for (const one of found) assert.ok(one.ca && one.verify(one.publicKey) && /O=Supabase Inc/.test(one.subject), one.subject);
});
