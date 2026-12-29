// Where files with real clients in them are kept: a folder in the person's own home, never inside the app's folder, because
// that one gets zipped, shared and read by agents. Only this person can open it. If that can't be made true, nothing is saved.
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, relative } from 'node:path';
import { Refusal } from '../src/refusal.js';
import { ROOT } from './lib.mjs';

// Saves a new file there, and gives back its whole path.
export function keepPrivate(name, text) {
  const wanted = process.env.CLIENT_BOARD_BACKUPS ?? join(homedir(), 'client-board-backups'); // another one only in the tests
  mkdirSync(wanted, { recursive: true, mode: 0o700 });
  const folder = realpathSync.native(wanted); // where it really is, if it's a shortcut to somewhere else
  const fromApp = relative(realpathSync.native(ROOT), folder);
  if (!fromApp.startsWith('..') && !isAbsolute(fromApp)) {
    throw new Refusal(500, `Files with real clients can't be kept inside the app's folder, and ${folder} is. Move the app to a folder of its own. Nothing was saved or changed.`);
  }
  if (!onlyMe(folder)) throw new Refusal(500, `This computer wouldn't make ${folder} private to you, so nothing was saved or changed.`);
  const file = join(folder, name);
  writeFileSync(file, text, { mode: 0o600, flag: 'wx' });
  return file;
}

// Some drives, like most USB sticks, can't keep who may open what, and say yes anyway. So look afterwards if it really worked.
function onlyMe(folder) {
  if (process.platform !== 'win32') {
    // It may have been made earlier, open to others. A drive that can't do this shows the same answer to everyone, sometimes
    // even the right one. So change it twice, and see that it follows.
    const set = (mode) => { chmodSync(folder, mode); return (statSync(folder).mode & 0o777) === mode; };
    try { if (!set(0o500) || !set(0o700)) return false; } catch { return false; }
    // A Mac also keeps a list of who else may open a folder, which that doesn't touch. Empty it, and look if it is empty.
    // On Linux, taking the group's rights away covers its list too.
    const run = (program, ...args) => spawnSync(program, args, { encoding: 'utf8' });
    return process.platform !== 'darwin' || (run('/bin/chmod', '-N', folder).status === 0 && run('/bin/ls', '-lde', folder).stdout.trim().split('\n').length === 1);
  }
  // Windows keeps a list of who may open a folder, and new files in it get the same list. Ours has one name on it.
  const tool = (program, ...args) => spawnSync(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', program), args, { encoding: 'utf8', windowsHide: true });
  const me = /S-1-[\d-]+/.exec(tool('whoami.exe', '/user', '/fo', 'csv', '/nh').stdout)?.[0];
  if (!me || tool('icacls.exe', folder, '/reset').status !== 0
    || tool('icacls.exe', folder, '/inheritance:r', '/grant:r', `*${me}:(OI)(CI)F`).status !== 0) return false;
  // One ":(" for each name on the list. The words around it are in the computer's own language, so don't read those.
  const list = tool('icacls.exe', folder);
  return list.status === 0 && list.stdout.replace(folder, '').split(':(').length === 2;
}
