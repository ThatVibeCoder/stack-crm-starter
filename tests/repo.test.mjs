// Keeps real clients out of git. .gitignore blocks files by name. The last test also looks inside
// every file git has or would add, because a renamed full copy gets past any list of names.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { ROOT } from '../scripts/lib.mjs';
import { openApp } from './helpers.mjs';

// Git's own settings from outside (a hook, another folder) must not point these tests at the wrong place.
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
function git(folder, ...args) {
  const { status, stdout, stderr, error } = spawnSync('git', args, { cwd: folder, env, encoding: 'utf8', maxBuffer: 1e8 });
  if (error || status !== 0) throw new Error(`git ${args[0]} did not work: ${error?.message ?? stderr}`);
  return stdout;
}
const names = (output) => [...new Set(output.split('\0').filter(Boolean))].sort();
const noGit = spawnSync('git', ['--version'], { env }).status !== 0 && 'git is not on this computer';
const inGit = () => spawnSync('git', ['rev-parse', '--is-inside-work-tree'], { cwd: ROOT, env }).status === 0;

function throwaway(t) {
  const folder = mkdtempSync(join(tmpdir(), 'client-board-git-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
}
function put(folder, name, contents = 'x') {
  mkdirSync(dirname(join(folder, name)), { recursive: true });
  writeFileSync(join(folder, name), contents);
}

// A full copy says what it is at the top. If that part is gone, its rows still give it away. Either
// way there must be a real row, with the date it was made, so a list of field names is fine.
// A zip can't be read here, so every zip counts, whatever its name. Excel files are zips too.
function couldHoldClients(contents) {
  const raw = contents.toString('latin1');
  if (/^PK(\x03\x04|\x05\x06|\x07\x08)/.test(raw)) return true;
  const text = raw.replaceAll('\0', ''); // also reads files saved as UTF-16
  return /"created_at"\s*:\s*"\d{4}-/.test(text)
    && (/"format"\s*:\s*"client-board-export/.test(text) || (/"account_id"\s*:\s*"/.test(text) && /"staff_notes"\s*:\s*"/.test(text)));
}

// Everything git has saved or staged, plus everything the next save would pick up.
function clientFilesIn(folder, scratch) {
  git(folder, 'checkout-index', '--all', '--force', `--prefix=${scratch.replaceAll('\\', '/')}/`);
  const files = names(git(folder, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'));
  return files.filter((name) => [scratch, folder].some((place) => {
    const path = join(place, name);
    return lstatSync(path, { throwIfNoEntry: false })?.isFile() && couldHoldClients(readFileSync(path));
  }));
}

const BLOCKED = [
  'client-board-2026-12-28.json', 'client-board-2026-12-28 (1).json', 'client-board-2026-12-29.JSON',
  'client-board-2026-12-28.json.crdownload', 'client-board-2026-12-28.json.part', 'client-board-2026-12-28.json.zip',
  'CLIENT-BOARD-2026-12-28 (1).JSON', 'clients-2026-12-28.json', 'clients-2026-12-28.csv.TMP', 'Clients-2026-12-29.CSV.bak',
  'one.csv', 'two.CSV', 'three.Csv', 'one.tsv', 'two.TSV', 'one.tab', 'one.xls', 'two.XLS', 'one.xlsx', 'two.XLSX', 'one.xlsm', 'one.xlsb',
  'one.xlt', 'one.xltx', 'one.xltm', 'one.ods', 'two.ODS', 'one.fods', 'one.ots', 'one.numbers', 'two.Numbers',
  'one.zip', 'two.ZIP', 'one.7z', 'one.rar', 'one.tar', 'one.tar.gz', 'one.tgz', 'Unconfirmed 123.crdownload', 'one.download', 'one.part', 'one.partial', 'one.tmp',
  'public/clients.csv', 'notes/deep/clients.XLSX', 'backups/anything.sql',
];
const ALLOWED = ['public/example-clients.csv', 'package.json', 'wrangler.jsonc', 'scripts/made-up-data.sql', 'migrations/0002_next.sql', 'public/logo.png', 'CHANGES.md'];

for (const ignoreCase of ['false', 'true']) {
  test(`git leaves out client files, and keeps the app's own (core.ignorecase ${ignoreCase})`, { skip: noGit }, (t) => {
    const folder = throwaway(t);
    git(folder, 'init', '-q', '--template=');
    git(folder, 'config', 'core.ignorecase', ignoreCase);
    git(folder, 'config', 'core.excludesFile', join(folder, '.git', 'none')); // only our own list counts
    copyFileSync(join(ROOT, '.gitignore'), join(folder, '.gitignore'));
    for (const name of [...BLOCKED, ...ALLOWED]) put(folder, name);
    git(folder, 'add', '--all');
    assert.deepEqual(names(git(folder, 'ls-files', '-z')), ['.gitignore', ...ALLOWED].sort());
  });
}

test('a full copy or a zip is found whatever it is called', { skip: noGit }, async (t) => {
  const app = await openApp();
  let copy;
  try { copy = (await app.owner.post('/export', {})).body; } finally { await app.close(); }
  assert.ok(copy.tables.clients.length, 'the app made a real full copy to test with');
  const text = JSON.stringify(copy, null, 1);
  const folder = throwaway(t);
  git(folder, 'init', '-q', '--template=');
  const found = {
    'committed.json': text,
    'renamed.txt': text,
    'one-line.md': JSON.stringify(copy),
    'cut-short.json': text.slice(0, text.length / 2),
    'only-clients.json': JSON.stringify(copy.tables.clients),
    'utf-16.txt': Buffer.from(text, 'utf16le'),
    'staged-then-emptied.json': text,
    'zipped.txt': Buffer.from('PK\x03\x04 and the rest'),
  };
  for (const [name, contents] of Object.entries(found)) put(folder, name, contents);
  const fields = ['account_id', 'staff_notes', 'created_at'];
  put(folder, 'fine-1.json', JSON.stringify(Object.fromEntries(fields.map((name) => [name, { type: 'string' }]))));
  put(folder, 'fine-2.json', JSON.stringify({ format: copy.format, ...Object.fromEntries(fields.map((name) => [name, 'TEXT'])) }));
  put(folder, 'fine-3.txt', 'PK is short for primary key');
  git(folder, 'add', '--all');
  put(folder, 'staged-then-emptied.json', '');
  put(folder, 'not-added-yet.json', text);
  assert.deepEqual(clientFilesIn(folder, throwaway(t)), [...Object.keys(found), 'not-added-yet.json'].sort());
});

test('no real clients are in this folder\'s git', { skip: noGit }, (t) => {
  if (!inGit()) return; // Downloaded without git, so there is nothing for git to save.
  const help = 'Move these files out of the app folder. If one was already saved to git, do not push. Older saves still hold it, '
    + 'so ask Claude to take it out of those too. If it was already pushed, treat it as seen by anyone who can open that repo.';
  const byName = names(git(ROOT, 'ls-files', '-z', '--cached', '--ignored', '--exclude-per-directory=.gitignore'));
  assert.equal(byName.length, 0, `Git is keeping files that could hold real clients: ${byName.join(', ')}\n${help}`);
  const byContents = clientFilesIn(ROOT, throwaway(t));
  assert.equal(byContents.length, 0, `These are in git, or about to be, and look like a full copy of your clients or a zip that could hold one: ${byContents.join(', ')}\n${help}`);
});

// Claude Code reads .claude/skills and Codex reads .agents/skills. Someone who fixes one could forget the other.
test('Codex gets the same skills as Claude', () => {
  const codex = readdirSync(join(ROOT, '.agents', 'skills'));
  assert.ok(codex.includes('update'));
  for (const name of codex) assert.equal(...['.agents', '.claude'].map((tool) => readFileSync(join(ROOT, tool, 'skills', name, 'SKILL.md'), 'utf8')), name);
});
