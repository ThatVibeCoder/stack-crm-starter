// The way in for a published app whose database is at Supabase.
//
// Supabase signs its own certificates, and Cloudflare's direct connection can't be given one to trust. Hyperdrive, also
// Cloudflare's, can. So for a Supabase address, publishing sets up a Hyperdrive that checks the certificate in full and
// remembers no answers (someone taken off the team must be refused at once). Then the app connects through it.
//
// Cloudflare's tool has no command for one of these steps, and wants the database's password typed into another, where the
// rest of the computer can read it. So these go straight to Cloudflare, with the publish's own sign-in.
//
// A Hyperdrive that's already there may be in use, by this app or another one, so it is NEVER changed. Each publish makes a new
// one, checks it, and only then publishes on it.
import { mkdirSync, writeFileSync } from 'node:fs';
import pg from 'pg';
import { connectionSettings } from '../src/db.js';
import { Refusal } from '../src/refusal.js';
import { SUPABASE_CERTIFICATES } from '../src/supabase-certificates.js';
import { CloudflareError, ROOT, readConfig } from './lib.mjs';
import { askCloudflare } from './sign-in.mjs';

const wait = () => new Promise((resolve) => setTimeout(resolve, Number(process.env.WAIT_MS ?? 5000)));
const plain = (text = '') => text.replace(/\s/g, '');

// Hyperdrive takes one certificate, and our list may have more than one some day. So find the one this database's own is signed with.
async function signerOf(settings) {
  let problem;
  for (const ca of SUPABASE_CERTIFICATES) {
    const client = new pg.Client({ ...settings, ssl: { ...settings.ssl, ca } });
    client.on('error', () => {});
    try { await client.connect(); } catch (error) { problem = error; continue; }
    await client.end().catch(() => {});
    return ca;
  }
  throw new CloudflareError(`[ERROR] The database didn't answer (${problem.code ?? 'no code'}).`);
}

async function everyOne(path) {
  const found = [];
  for (let page = 1; page <= 20; page++) {
    const { result, result_info: info } = await askCloudflare(`${path}?page=${page}&per_page=50`);
    found.push(...result);
    if (!result.length || found.length >= (info?.total_count ?? (result.length < 50 ? 0 : Infinity))) break;
  }
  return found;
}

const remove = (id) => askCloudflare(`/hyperdrive/configs/${id}`, 'DELETE').then(() => true, () => false);

// Two Supabase projects can share a server and a database name, and differ only in the user.
const sameDatabase = (origin, settings) => origin?.host?.toLowerCase() === settings.host.toLowerCase() && Number(origin.port) === settings.port
  && origin.database === settings.database && origin.user === settings.user;

// Gives back the new Hyperdrive's id, which isn't a secret: only this Cloudflare account can use it. And `tidy`, for once the
// app is published on it.
export async function setUpHyperdrive(copy, address) {
  const settings = connectionSettings(address);
  const { name: app } = readConfig().env[copy];
  // The ones earlier publishes made: the app's name, then when.
  const earlier = (await everyOne('/hyperdrive/configs')).filter(({ name }) => name?.startsWith(`${app}-`) && /^\d{14}$/.test(name.slice(app.length + 1)))
    .sort((a, b) => (a.name < b.name ? 1 : -1));
  const elsewhere = earlier.filter((one) => !sameDatabase(one.origin, settings)).map((one) => one.name);
  if (elsewhere.length) {
    throw new Refusal(409, `Nothing was changed or published. In this Cloudflare account, the name ${app} is already used by an app with a different database.
If that is another app: give this one a name of its own, in place of "${app}" in wrangler.jsonc. Then run the same command again.
If you moved this app to a new database: its old connection has to go first, and the app that's online stops working until this command has finished. In Cloudflare, open Hyperdrive, delete ${elsewhere.join(' and ')}, then run the same command again.`);
  }

  const ca = await signerOf(settings);
  const uploaded = (await everyOne('/mtls_certificates')).find((one) => plain(one.certificates) === plain(ca));
  const { id: certificate } = uploaded ?? (await askCloudflare('/mtls_certificates', 'POST', { ca: true, certificates: ca, name: `supabase-${SUPABASE_CERTIFICATES.indexOf(ca) + 1}` })).result;

  console.log("Setting up Cloudflare's Hyperdrive, which checks Supabase's certificate for the published app. This can take a few minutes the first time.");
  for (let tries = 0; ; tries++) {
    const { result } = await askCloudflare('/hyperdrive/mtls/bind', 'POST', { mtls_certificate_id: certificate, enabled: true });
    if (result.binding_status === 'active') break;
    if (tries === 60) throw new Refusal(503, "Supabase's certificate isn't ready at Cloudflare yet. Nothing was published. Run the same command again in a few minutes.");
    await wait();
  }

  const name = `${app}-${new Date().toISOString().replace(/\D/g, '').slice(0, 14)}`;
  const { result: made } = await askCloudflare('/hyperdrive/configs', 'POST', {
    name,
    origin: { scheme: 'postgresql', host: settings.host, port: settings.port, database: settings.database, user: settings.user, password: settings.password },
    caching: { disabled: true },
    mtls: { ca_certificate_id: certificate, sslmode: 'verify-full' },
    origin_connection_limit: 5, // the fewest Cloudflare allows. For a while after a publish the last one still holds some too, and Supabase's small plans have few.
  });
  // Never publish on a Hyperdrive that isn't what we asked for.
  if (!made?.id || made.caching?.disabled !== true || made.mtls?.sslmode !== 'verify-full' || made.mtls?.ca_certificate_id !== certificate || !sameDatabase(made.origin, settings)) {
    const gone = made?.id && await remove(made.id);
    throw new Refusal(502, `Cloudflare didn't save the new Hyperdrive the way it was asked to. Nothing was published, and an app that's already online wasn't changed.${gone ? '' : `\nIn Cloudflare, open Hyperdrive and delete ${name}. Nothing uses it.`}`);
  }

  // The newest earlier one stays, so there's a way back to the last version. Older ones go: Cloudflare's free plan allows ten.
  const tidy = async () => {
    for (const old of earlier.slice(1)) if (!(await remove(old.id))) console.log(`Good to know: an old Hyperdrive, ${old.name}, couldn't be deleted. Nothing uses it. The next publish tries again.`);
  };
  return { id: made.id, tidy };
}

// The app's settings with the Hyperdrive in them, for this publish. It's a copy, so the owner's own file never changes.
export function settingsWith(copy, id) {
  const { $schema: _, ...config } = readConfig();
  config.main = `../${config.main}`;
  config.assets.directory = `../${config.assets.directory}`;
  config.env[copy].hyperdrive = [{ binding: 'HYPERDRIVE', id }];
  const file = `.tmp/publish-${copy}.json`;
  mkdirSync(`${ROOT}.tmp`, { recursive: true });
  writeFileSync(`${ROOT}${file}`, JSON.stringify(config, null, 2));
  return file;
}
