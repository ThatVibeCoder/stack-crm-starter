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

const FREE_PLAN = 10; // how many Hyperdrives it allows
const wait = () => new Promise((resolve) => setTimeout(resolve, Number(process.env.WAIT_MS ?? 5000)));
const stamp = (time) => new Date(time).toISOString().replace(/\D/g, '').slice(0, 14);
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

// What the published app reaches its database with now: its Hyperdrive's id, or DATABASE_URL. Nothing if it was never published
// or has neither. It asks for the version people are using, which isn't always the newest: someone may have gone back to an
// earlier one, or split visitors between two.
export async function inUse(copy) {
  const app = `/workers/scripts/${readConfig().env[copy].name}`;
  let live;
  try { [live] = (await askCloudflare(`${app}/deployments`)).result.deployments; } catch (error) {
    if (error instanceof CloudflareError && /\(10007\)/.test(error.output)) return []; // Cloudflare's code for: no such app in this account
    throw error;
  }
  const uses = new Set();
  for (const { version_id: version } of live?.versions ?? []) {
    const { result: { resources: { bindings } } } = await askCloudflare(`${app}/versions/${version}`);
    if (!Array.isArray(bindings)) throw new CloudflareError("[ERROR] It didn't say what the published app uses, so nothing was changed or published.");
    const door = bindings.find(({ type, name }) => type === 'hyperdrive' && name === 'HYPERDRIVE');
    if (door) uses.add(door.id); // the app takes this one first (src/app.js)
    else if (bindings.some(({ name }) => name === 'DATABASE_URL')) uses.add('DATABASE_URL');
  }
  return [...uses];
}

// Gives Cloudflare Supabase's certificate, if it doesn't have it yet, and waits until Hyperdrive may use it.
async function readyCertificate(ca) {
  const uploaded = (await everyOne('/mtls_certificates')).find((one) => plain(one.certificates) === plain(ca));
  const { id: certificate } = uploaded ?? (await askCloudflare('/mtls_certificates', 'POST', { ca: true, certificates: ca, name: `supabase-${SUPABASE_CERTIFICATES.indexOf(ca) + 1}` })).result;
  for (let tries = 0; ; tries++) {
    const { result } = await askCloudflare('/hyperdrive/mtls/bind', 'POST', { mtls_certificate_id: certificate, enabled: true });
    if (result.binding_status === 'active') return certificate;
    if (tries === 60) throw new Refusal(503, "Supabase's certificate isn't ready at Cloudflare yet. Nothing was published. Run the same command again in a few minutes.");
    await wait();
  }
}

// The ones publishing made for this app: its name, then when.
const madeFor = (app) => ({ name }) => name?.startsWith(`${app}-`) && /^\d{14}$/.test(name.slice(app.length + 1));
export const isThere = async (copy, id) => (await everyOne('/hyperdrive/configs')).filter(madeFor(readConfig().env[copy].name)).some((one) => one.id === id);

const remove = (id) => askCloudflare(`/hyperdrive/configs/${id}`, 'DELETE').then(() => true, () => false);

// Two Supabase projects can share a server and a database name, and differ only in the user.
const sameDatabase = (origin, settings) => origin?.host?.toLowerCase() === settings.host.toLowerCase() && Number(origin.port) === settings.port
  && origin.database === settings.database && origin.user === settings.user;

// Gives back the new Hyperdrive's id, which isn't a secret: only this Cloudflare account can use it. And `tidy`, for once the
// app is published on it. `uses` is what the app uses now, and `moving` means the owner asked for another database.
export async function setUpHyperdrive(copy, address, { uses, moving }) {
  const settings = connectionSettings(address);
  const { name: app } = readConfig().env[copy];
  const all = await everyOne('/hyperdrive/configs');
  const earlier = all.filter(madeFor(app));
  const now = all.filter(({ id }) => uses.includes(id));
  // Left from before this app moved, they're no trouble: then the one it uses now leads to this same database.
  const isThisApp = now.length > 0 && now.every((one) => sameDatabase(one.origin, settings));
  if (!moving && !isThisApp && earlier.some((one) => !sameDatabase(one.origin, settings))) {
    throw new Refusal(409, `Nothing was changed or published. In this Cloudflare account, the name ${app} is already used by an app with a different database.
If that is another app: give this one a name of its own, in place of "${app}" in wrangler.jsonc. Then run the same command again.
If you moved this app to a new database, run: npm run ${copy}:new-address`);
  }

  const spare = earlier.filter((one) => sameDatabase(one.origin, settings) && !uses.includes(one.id));

  const ca = await signerOf(settings);
  console.log("Setting up Cloudflare's Hyperdrive, which checks Supabase's certificate for the published app. This can take a few minutes the first time.");
  const certificate = await readyCertificate(ca).catch((error) => {
    if (!(error instanceof CloudflareError)) throw error;
    throw Object.assign(new Refusal(502, `${error.message}
It stopped at the step that gets Supabase's certificate ready. Nothing was published, and an app that's already online wasn't changed.
Run the same command again, and on Cloudflare's page leave every permission on. If it stops here again, this sign-in can't do that step: show this message to whoever helps you with the app.`), { output: error.output });
  });

  const name = `${app}-${stamp(Date.now())}`;
  const { result: made } = await askCloudflare('/hyperdrive/configs', 'POST', {
    name,
    origin: { scheme: 'postgresql', host: settings.host, port: settings.port, database: settings.database, user: settings.user, password: settings.password },
    caching: { disabled: true },
    mtls: { ca_certificate_id: certificate, sslmode: 'verify-full' },
    origin_connection_limit: 5, // the fewest Cloudflare allows. For a while after a publish the last one still holds some too, and Supabase's small plans have few.
  }).catch((error) => {
    if (!(error instanceof CloudflareError) || all.length < FREE_PLAN) throw error;
    const names = (ones) => ones.map((one) => one.name).join(', ');
    throw Object.assign(new Refusal(409, `${error.message}
Nothing was published, and an app that's already online wasn't changed. This Cloudflare account has ${all.length} Hyperdrives, and its free plan allows ${FREE_PLAN}, so that may be why.
${now.length ? `Never delete this one, the app that's online uses it: ${names(now)}\n` : ''}${spare.length ? `These are left from earlier publishes, and this app doesn't use them. In Cloudflare, open Hyperdrive, delete them, then run the same command again: ${names(spare)}` : 'None of them is a spare one of this app. Before you delete any, find out which app uses it.'}`), { output: error.output });
  });
  // Never publish on a Hyperdrive that isn't what we asked for.
  if (!made?.id || made.caching?.disabled !== true || made.mtls?.sslmode !== 'verify-full' || made.mtls?.ca_certificate_id !== certificate || !sameDatabase(made.origin, settings)) {
    const gone = made?.id && await remove(made.id);
    throw new Refusal(502, `Cloudflare didn't save the new Hyperdrive the way it was asked to. Nothing was published, and an app that's already online wasn't changed.${gone ? '' : `\nIn Cloudflare, open Hyperdrive and delete ${name}. Nothing uses it.`}`);
  }

  // The one the app used until now stays, so there's a way back to the last version that worked. Others that lead to this same
  // database go, also those of publishes that failed. Not one from the last hour: another window may be about to publish on it.
  // One that leads anywhere else is never touched. And if we never saw the one in use, nothing goes at all.
  const tidy = async () => {
    if (!now.length) return;
    const hourAgo = stamp(Date.now() - 3_600_000);
    for (const old of spare.filter((one) => one.name.slice(-14) < hourAgo)) if (!(await remove(old.id))) console.log(`Good to know: an old Hyperdrive, ${old.name}, couldn't be deleted. This app doesn't use it. The next publish tries again.`);
    for (const old of now.filter((one) => !sameDatabase(one.origin, settings))) console.log(`Good to know: ${old.name}, the Hyperdrive this app used until now, still leads to the old database. Nothing here deletes it. Once you're sure you won't go back, delete it in Cloudflare, under Hyperdrive.`);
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
