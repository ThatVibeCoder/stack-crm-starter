// Where files with real clients in them are kept: a folder in the person's own home, never inside the app's folder, because
// that one gets zipped, shared and read by agents. Only this person can open it. If that can't be made true, nothing is saved.
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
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

function onlyMe(folder) {
  if (process.platform !== 'win32') {
    try { chmodSync(folder, 0o700); return true; } catch { return false; } // it may have been made earlier, open to others
  }
  // Windows keeps a list of who may open a folder, and new files in it get the same list. Ours has one name on it.
  const tool = (program, ...args) => spawnSync(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', program), args, { encoding: 'utf8', windowsHide: true });
  const me = /S-1-[\d-]+/.exec(tool('whoami.exe', '/user', '/fo', 'csv', '/nh').stdout)?.[0];
  return Boolean(me) && tool('icacls.exe', folder, '/reset').status === 0
    && tool('icacls.exe', folder, '/inheritance:r', '/grant:r', `*${me}:(OI)(CI)F`).status === 0;
}
