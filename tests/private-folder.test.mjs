// Files with real clients in them go outside the app's folder, where only the owner can open them.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { ROOT } from '../scripts/lib.mjs';
import { openApp } from './helpers.mjs';

const home = mkdtempSync(join(tmpdir(), 'client-board-home-'));
after(() => rmSync(home, { recursive: true, force: true }));
const inside = (folder) => (existsSync(folder) ? readdirSync(folder, { recursive: true }).sort() : []);

// Runs it the way the scripts do, with a made-up home folder.
function keep(env = {}) {
  const { CLIENT_BOARD_BACKUPS: _, ...clean } = process.env;
  const code = `import { keepPrivate } from ${JSON.stringify(pathToFileURL(`${ROOT}scripts/private-folder.mjs`).href)};
    try { console.log(keepPrivate('real-' + crypto.randomUUID() + '.json', 'Robin')); } catch (error) { console.log('Stopped: ' + error.message); }`;
  const { stdout, stderr } = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', env: { ...clean, HOME: home, USERPROFILE: home, ...env } });
  assert.equal(stderr, '');
  return stdout.trim();
}

function onlyTheOwner(path, mode) {
  if (process.platform !== 'win32') return assert.equal(statSync(path).mode & 0o777, mode, path);
  // One line for each name on Windows's list, like: C:\folder NAME\me:(OI)(CI)(F)
  const list = spawnSync('icacls.exe', [path], { encoding: 'utf8' }).stdout;
  const names = list.replace(path, '').split(/\r?\n/).map((line) => /^\s*(.+?):\(/.exec(line)?.[1]).filter(Boolean);
  const me = spawnSync(join(process.env.SystemRoot, 'System32', 'whoami.exe'), { encoding: 'utf8' }).stdout.trim();
  return assert.deepEqual(names.map((name) => name.toLowerCase()), [me.toLowerCase()], list);
}

test('a backup is saved in the home folder, says where, and only the owner can open it, even in a folder that was open to all', () => {
  const folder = join(home, 'client-board-backups');
  mkdirSync(folder);
  if (process.platform !== 'win32') chmodSync(folder, 0o777);
  const file = keep();
  assert.ok(file.includes('client-board-backups') && file.startsWith('/') === (process.platform !== 'win32'), file);
  assert.equal(readFileSync(file, 'utf8'), 'Robin');
  assert.equal(inside(folder).length, 1);
  onlyTheOwner(folder, 0o700);
  onlyTheOwner(file, 0o600);
});

test('the restore check puts its file there too, and leaves nothing in the app\'s folder', async () => {
  const app = await openApp();
  const copy = join(home, 'copy.json');
  try { writeFileSync(copy, JSON.stringify((await app.owner.post('/export', {})).body)); } finally { await app.close(); }
  const { CLIENT_BOARD_BACKUPS: _, ...clean } = process.env;
  const was = inside(join(ROOT, 'backups'));
  const { status, stdout, stderr } = spawnSync(process.execPath, ['scripts/restore-check.mjs', copy], { cwd: ROOT, encoding: 'utf8', env: { ...clean, HOME: home, USERPROFILE: home } });
  assert.equal(status, 0, stderr);
  const file = /npm run real:load -- "(.+)"/.exec(stdout)?.[1];
  assert.ok(file?.includes('client-board-backups'), stdout);
  assert.match(readFileSync(file, 'utf8'), /INSERT INTO clients/);
  onlyTheOwner(file, 0o600);
  assert.deepEqual(inside(join(ROOT, 'backups')), was);
});

test('a Mac folder that was shared with others is closed to them', { skip: process.platform !== 'darwin' && 'only a Mac keeps this list' }, () => {
  const shared = join(home, 'shared');
  mkdirSync(shared);
  const list = (path) => spawnSync('/bin/ls', ['-lde', path], { encoding: 'utf8' }).stdout.trim().split('\n').length - 1;
  assert.equal(spawnSync('/bin/chmod', ['+a', 'everyone allow list,search,read,file_inherit,directory_inherit', shared]).status, 0);
  assert.equal(list(shared), 1, 'it is shared, so this test means something');
  const file = keep({ CLIENT_BOARD_BACKUPS: shared });
  assert.equal(readFileSync(file, 'utf8'), 'Robin', file);
  assert.deepEqual([list(shared), list(file)], [0, 0]);
});

test('a drive that says yes to making it private, but does not do it, gets nothing', () => {
  // A USB stick can be like this. The stand-in below is loaded first, and makes the change look done without doing it.
  const drive = join(home, 'usb-stick');
  mkdirSync(drive);
  if (process.platform !== 'win32') chmodSync(drive, 0o700); // what a Mac shows everyone on such a drive
  const pretend = join(home, 'pretend.cjs');
  writeFileSync(pretend, process.platform === 'win32'
    ? `const child = require('node:child_process'); const real = child.spawnSync;
       child.spawnSync = (program, args, options) => (!/icacls/.test(program) ? real(program, args, options)
         : { status: 0, stdout: args.length === 1 ? args[0] + ' No permissions are set. All users have full control.\\r\\n' : 'processed file: ' + args[0] });
       require('node:module').syncBuiltinESMExports();`
    : "require('node:fs').chmodSync = () => {}; require('node:module').syncBuiltinESMExports();");
  assert.match(keep({ CLIENT_BOARD_BACKUPS: drive, NODE_OPTIONS: `--require "${pretend.replaceAll('\\', '/')}"` }), /^Stopped: .*wouldn't make .*usb-stick private to you, so nothing was saved/);
  assert.deepEqual(inside(drive), []);
});

test('it is never saved inside the app\'s folder, not even through a shortcut', () => {
  const trap = join(ROOT, '.tmp', 'trap');
  mkdirSync(trap, { recursive: true });
  const shortcut = join(home, 'shortcut');
  symlinkSync(trap, shortcut, 'junction');
  try {
    for (const place of [trap, shortcut]) assert.match(keep({ CLIENT_BOARD_BACKUPS: place }), /^Stopped: .*can't be kept inside the app's folder.*Nothing was saved/, place);
    assert.deepEqual(inside(trap), []);
  } finally { rmSync(trap, { recursive: true, force: true }); }
});

test('nothing else in the scripts writes real clients anywhere', () => {
  const online = readFileSync(`${ROOT}scripts/online.mjs`, 'utf8');
  const restore = readFileSync(`${ROOT}scripts/restore-check.mjs`, 'utf8');
  assert.deepEqual(online.match(/writeFileSync\(.*/g), ["writeFileSync(`${NOTES}${note}`, '');", 'writeFileSync(CHECKED, JSON.stringify({ changes: CHANGES, database: whichDatabase(address, salt), salt, hyperdrive: hyperdrive?.id, seen }));']);
  assert.doesNotMatch(restore, /writeFileSync/);
  for (const text of [online, restore]) assert.match(text, /keepPrivate\(/);
});
