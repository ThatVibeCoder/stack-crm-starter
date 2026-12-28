// Cloudflare's sign-in, for one publish only.
//
// It lives in its own new folder, and is cancelled at Cloudflare and deleted when the script ends. So nothing left on this
// computer can publish, and the person's own Cloudflare sign-in, for their other projects, is never read or changed.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { CloudflareError, ROOT, WRANGLER, cleanEnv } from './lib.mjs';

const PREFIX = 'client-board-sign-in-';
const OWN_FOLDER = new URL('own-folder.mjs', import.meta.url).href;
let folder;
let account;

function run(args, options = {}, home = folder) {
  const { CLOUDFLARE_AUTH_PROFILE: _, ...env } = cleanEnv({
    CLIENT_BOARD_SIGN_IN: home,
    CLOUDFLARE_AUTH_USE_KEYRING: 'false', // the computer's keychain has one place for this, and it's the person's own
    ...(account && { CLOUDFLARE_ACCOUNT_ID: account }),
  });
  return spawnSync(process.execPath, ['--import', OWN_FOLDER, WRANGLER, ...args], { cwd: ROOT, env, encoding: 'utf8', ...options });
}

// Runs one of Cloudflare's commands with this sign-in, and gives back what it printed.
export function cloudflare(args, options) {
  if (!folder) throw new Error('Sign in first.');
  const result = run(args, options);
  if (result.status !== 0) throw new CloudflareError(`${result.stdout ?? ''}\n${result.stderr ?? ''}\n${result.error?.message ?? ''}`);
  return result.stdout;
}

const cancel = (home) => { run(['logout'], { timeout: 30_000 }, home); rmSync(home, { recursive: true, force: true, maxRetries: 5 }); };

export function signOut() {
  if (!folder) return;
  const home = folder;
  folder = undefined;
  cancel(home);
  console.log(existsSync(home) ? `\nIMPORTANT: this Cloudflare sign-in could not be deleted. Delete this folder yourself: ${home}` : 'The Cloudflare sign-in for this publish is gone from this computer.');
}
process.on('exit', signOut);
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => process.exit(1));

// If an earlier publish was killed outright, it couldn't clean up. Its process number is in the folder's name.
function clearOldOnes() {
  for (const name of readdirSync(tmpdir()).filter((one) => one.startsWith(PREFIX))) {
    const id = Number(name.slice(PREFIX.length).split('-')[0]);
    try { process.kill(id, 0); } catch (error) { if (error.code === 'ESRCH') cancel(join(tmpdir(), name)); }
  }
}

// `choose` is asked only when the person has more than one Cloudflare account. Gives back a problem in plain words, or nothing.
export async function signIn(choose) {
  clearOldOnes();
  folder = mkdtempSync(join(tmpdir(), `${PREFIX}${process.pid}-`));
  mkdirSync(join(folder, '.wrangler'));
  // Nobody has signed in to this new folder yet. If it already works, a key is saved somewhere on this computer.
  if (run(['whoami', '--json']).status === 0) {
    return 'This computer has a Cloudflare key saved in its settings or in a .env file (CLOUDFLARE_API_TOKEN or CLOUDFLARE_API_KEY). Anything here could use it to change the real copy. Take it out, then run this again.';
  }
  console.log('\nSigning in to Cloudflare, for this publish only. A browser page opens: choose the right account and allow it.');
  const login = run(['login', ...(process.env.NO_OPEN ? ['--browser=false'] : [])], { stdio: ['ignore', 'inherit', 'inherit'] });
  if (login.status !== 0) return 'The Cloudflare sign-in did not finish. Run the same command again.';
  const { accounts = [] } = JSON.parse(cloudflare(['whoami', '--json']));
  if (accounts.length > 1 && !process.env.CLOUDFLARE_ACCOUNT_ID) account = await choose(accounts);
  return undefined;
}

// Is the person's own sign-in on this computer too? Only looks whether the file is there, never inside it.
export function otherSignIn() {
  const { XDG_CONFIG_HOME: xdg, APPDATA: appData } = process.env;
  const places = [homedir(), xdg, join(homedir(), 'Library', 'Preferences'), join(homedir(), '.config'), join(appData ?? join(homedir(), 'AppData', 'Roaming'), 'xdg.config')];
  return places.filter(Boolean).map((place) => join(place, '.wrangler', 'config'))
    .some((place) => existsSync(place) && readdirSync(place).some((name) => /\.(toml|enc)$/.test(name)));
}
