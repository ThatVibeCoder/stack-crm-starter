// Cloudflare's sign-in, for one publish only.
//
// It lives in its own new folder, and is cancelled at Cloudflare and deleted when the script ends. So nothing it leaves on
// this computer can publish, and the person's own Cloudflare sign-in, for their other projects, is never read or changed.
// Killed outright, it can't clean up. The next online command does it then.
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, parse } from 'node:path';
import { CloudflareError, ROOT, WRANGLER, cleanEnv, neverShowWord, oneLine, settingsForTheTool } from './lib.mjs';
import { openDoor, stillRunning } from './one-at-a-time.mjs';

const PREFIX = 'client-board-sign-in-';
const OWN_FOLDER = new URL('own-folder.mjs', import.meta.url).href;
let folder;
let account;

function run(args, options = {}, home = folder) {
  const env = cleanEnv({
    CLIENT_BOARD_SIGN_IN: home,
    CLOUDFLARE_AUTH_USE_KEYRING: 'false', // the computer's keychain has one place for this, and it's the person's own
    ...(account && { CLOUDFLARE_ACCOUNT_ID: account }),
  });
  // Told to read this empty file, the tool doesn't read the .env files here. It must exist: Node reads the flag too, and stops without it.
  const empty = join(home, 'no-settings');
  writeFileSync(empty, '');
  return spawnSync(process.execPath, ['--import', OWN_FOLDER, WRANGLER, ...args, `--env-file=${empty}`], { cwd: ROOT, env, encoding: 'utf8', ...options });
}

// Runs one of Cloudflare's commands with this sign-in, and gives back what it printed.
export function cloudflare(args, options) {
  if (!folder) throw new Error('Sign in first.');
  const result = run(args, options);
  if (result.status !== 0) throw new CloudflareError(`${result.stdout ?? ''}\n${result.stderr ?? ''}\n${result.error?.message ?? ''}`);
  return result.stdout;
}

// Asks Cloudflare itself, for the steps its tool has no safe command for. The sign-in is read for each question and never kept.
export async function askCloudflare(path, method = 'GET', body = undefined) {
  const { token } = JSON.parse(cloudflare(['auth', 'token', '--json']));
  neverShowWord(token);
  let answer;
  try {
    const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}${path}`, {
      method, redirect: 'error', signal: AbortSignal.timeout(60_000),
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body),
    });
    answer = await response.json();
  } catch { throw new CloudflareError('fetch failed'); }
  if (!answer.success) throw Object.assign(new CloudflareError(`[ERROR] ${oneLine(answer.errors?.map(({ code, message }) => `${message} (${code})`).join(' ') || 'No reason given.')}`), { codes: answer.errors?.map(({ code }) => Number(code)) });
  return answer;
}

// Cancels a sign-in and deletes its folder, and says only what really happened.
function cancel(home) {
  const signedIn = existsSync(join(home, '.wrangler', 'config', 'default.toml'));
  const told = signedIn && run(['logout'], { timeout: 30_000 }, home).status === 0; // it fails unless Cloudflare says yes (own-folder.mjs)
  try { rmSync(home, { recursive: true, force: true, maxRetries: 5 }); } catch { /* checked below */ }
  if (existsSync(home)) {
    console.error(`\nIMPORTANT: this publish's Cloudflare sign-in could not be deleted, and it may still work. Delete this folder yourself: ${home}`);
    process.exitCode = 1;
  } else if (told) console.log('The Cloudflare sign-in for this publish was deleted from this computer, and Cloudflare was told to cancel it.');
  else if (signedIn) {
    console.log(`The Cloudflare sign-in for this publish was deleted from this computer, but Cloudflare did not confirm that it is cancelled.
To be sure, remove Wrangler from this list: https://dash.cloudflare.com/profile/access-management/authorization`);
  }
}

export function signOut() {
  if (!folder) return;
  const home = folder;
  folder = undefined;
  cancel(home);
}
process.on('exit', signOut);
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => process.exit(1));

// Left by a publish that was killed outright. The folder's name says how to ask if that publish is still going.
export async function clearOldSignIns() {
  for (const name of readdirSync(tmpdir()).filter((one) => one.startsWith(PREFIX))) {
    const home = join(tmpdir(), name);
    if (process.getuid && lstatSync(home, { throwIfNoEntry: false })?.uid !== process.getuid()) continue; // someone else's
    if (await stillRunning(name.slice(PREFIX.length))) continue;
    console.log('An earlier publish was cut off before it could clean up. Doing that now.');
    cancel(home);
  }
}

// `choose` is asked only when the person has more than one Cloudflare account. Gives back a problem in plain words, or nothing.
export async function signIn(choose) {
  const left = settingsForTheTool();
  const key = left.filter((name) => /^(CLOUDFLARE|CF)_API_(TOKEN|KEY)$/i.test(name));
  if (key.length) return `This computer has a Cloudflare key saved in its settings or in a .env file (${key.join(', ')}). Anything here could use it to change the real copy. Take it out, then run this again.`;
  if (left.length) {
    console.log(`\nThis computer, or a .env file here, has settings for Cloudflare's tool: ${left.join(', ')}.
This publish doesn't use them, because a setting like that can change where things are sent, or which account is used.`);
  }
  const { note } = await openDoor(); // open until this script ends
  const home = join(tmpdir(), `${PREFIX}${note}`);
  mkdirSync(home, { mode: 0o700 }); // only this person can look inside
  folder = home;
  mkdirSync(join(folder, '.wrangler'));
  // Nobody has signed in to this new folder yet. If it already works, a key is saved somewhere we don't know about.
  if (run(['whoami', '--json']).status === 0) return "This computer already has a Cloudflare sign-in or key that this publish can't leave out. Nothing was published. Ask Claude to find it, then run this again.";
  console.log('\nSigning in to Cloudflare, for this publish only. A browser page opens: choose the right account and allow it.');
  const login = run(['login', ...(process.env.NO_OPEN ? ['--browser=false'] : [])], { stdio: ['ignore', 'inherit', 'inherit'] });
  if (login.status !== 0) return 'The Cloudflare sign-in did not finish. Run the same command again.';
  const { accounts = [] } = JSON.parse(cloudflare(['whoami', '--json']));
  account = accounts.length > 1 ? await choose(accounts) : accounts[0]?.id; // from here on, both the tool and our own questions use this one
  return undefined;
}

// Is another sign-in on this computer, one that could change this app? Gives back what the person can do about it, or
// nothing. Only looks whether the files are there, never inside them. The person signs out. We never do it for them.
export function otherSignIn() {
  const { XDG_CONFIG_HOME: xdg, APPDATA: appData } = process.env;
  const places = [homedir(), xdg, join(homedir(), 'Library', 'Preferences'), join(homedir(), '.config'), join(appData ?? join(homedir(), 'AppData', 'Roaming'), 'xdg.config')];
  const files = (tool, kinds, where = places) => where.filter(Boolean).map((place) => join(place, tool, 'config')).filter((place) => existsSync(place))
    .flatMap((place) => readdirSync(place).filter((name) => kinds.test(name)).map((name) => join(place, name)));
  const wrangler = files('.wrangler', /\.(toml|enc)$/);
  const cf = files('cloudflare', /\.(json|enc)$/, places.slice(1)); // Cloudflare's newer tool keeps its own, and never straight in the home folder
  if (!wrangler.length && !cf.length) return undefined;
  const names = [...new Set(wrangler.map((file) => parse(file).name))];
  const commands = [...(names.includes('default') ? ['npx wrangler logout'] : []),
    ...names.filter((name) => name !== 'default').map((name) => `npx wrangler auth delete ${name}`), ...(cf.length ? ['cf auth logout'] : [])];
  return `Run ${commands.join(', and ')}, then try again. You'll sign in again next time another project needs it.
If it still stops here after that, delete what is left yourself: ${[...wrangler, ...cf].join(', ')}`;
}
