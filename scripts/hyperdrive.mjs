// The way in for a published app whose database is at Supabase.
//
// Supabase signs its own certificates, and Cloudflare's direct connection can't be given one to trust. Hyperdrive, also
// Cloudflare's, can. So for a Supabase address, publishing sets up a Hyperdrive that checks the certificate in full and
// remembers no answers (someone taken off the team must be refused at once). Then the app connects through it.
//
// Cloudflare's tool has no command for one of these steps, and wants the database's password typed into another, where the
// rest of the computer can read it. So these go straight to Cloudflare, with the publish's own sign-in.
import { mkdirSync, writeFileSync } from 'node:fs';
import pg from 'pg';
import { connectionSettings } from '../src/db.js';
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
    if (!result.length || found.length >= (info?.total_count ?? 0)) break;
  }
  return found;
}

// Gives back the Hyperdrive's id. It isn't a secret: only this Cloudflare account can use it.
export async function setUpHyperdrive(copy, address) {
  const settings = connectionSettings(address);
  const ca = await signerOf(settings);
  const uploaded = (await everyOne('/mtls_certificates')).find((one) => plain(one.certificates) === plain(ca));
  const { id: certificate } = uploaded ?? (await askCloudflare('/mtls_certificates', 'POST', { ca: true, certificates: ca, name: `supabase-${SUPABASE_CERTIFICATES.indexOf(ca) + 1}` })).result;

  console.log("Setting up Cloudflare's Hyperdrive, which checks Supabase's certificate for the published app. This can take a few minutes the first time.");
  for (let tries = 0; ; tries++) {
    const { result } = await askCloudflare('/hyperdrive/mtls/bind', 'POST', { mtls_certificate_id: certificate, enabled: true });
    if (result.binding_status === 'active') break;
    if (tries === 60) throw new CloudflareError("[ERROR] Supabase's certificate isn't ready at Cloudflare yet. Nothing was published. Run the same command again in a few minutes.");
    await wait();
  }

  const { name } = readConfig().env[copy]; // the published app's own name, so two apps in one Cloudflare account never share one
  const wanted = {
    name,
    origin: { scheme: 'postgresql', host: settings.host, port: settings.port, database: settings.database, user: settings.user, password: settings.password },
    caching: { disabled: true },
    mtls: { ca_certificate_id: certificate, sslmode: 'verify-full' },
    origin_connection_limit: 10, // half of what Cloudflare's free plan allows. Supabase has a limit too, and these commands need a few.
  };
  const existing = (await everyOne('/hyperdrive/configs')).find((one) => one.name === name);
  const { result: saved } = await askCloudflare(`/hyperdrive/configs${existing ? `/${existing.id}` : ''}`, existing ? 'PUT' : 'POST', wanted);
  // Never publish on a Hyperdrive that isn't what we asked for.
  if (saved.caching?.disabled !== true || saved.mtls?.sslmode !== 'verify-full' || saved.mtls?.ca_certificate_id !== certificate || saved.origin?.host !== settings.host) {
    throw new CloudflareError("[ERROR] Cloudflare didn't save the Hyperdrive the way it was asked to. Nothing was published.");
  }
  return saved.id;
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
