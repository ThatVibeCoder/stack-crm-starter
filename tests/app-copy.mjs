// For the tests of full copies: another copy of the app, with database changes of the owner's own, and its restore check.
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after } from 'node:test';
import { ROOT } from '../scripts/lib.mjs';
import { seal } from '../src/full-copy.js';
import { OWN_ALSO_ALLOWED, OWN_CHANGES, OWN_TABLES } from '../src/own-changes.js';

const made = [];
after(() => { for (const one of made) rmSync(one, { recursive: true, force: true }); });
const temporary = () => { made.push(mkdtempSync(join(tmpdir(), 'client-board-copy-'))); return made.at(-1); };

// `own`: file names and what is in them. `tables`: the ones they make. `allowed`: the exceptions. They come on top of any this app already has.
export function appCopy(own = {}, { tables = [], allowed = {} } = {}) {
  const folder = temporary();
  for (const name of ['scripts', 'src', 'public/content-rules.js', 'migrations', 'package.json']) cpSync(`${ROOT}${name}`, join(folder, name), { recursive: true });
  mkdirSync(join(folder, 'node_modules'));
  for (const name of readdirSync(`${ROOT}node_modules`).filter((one) => !one.startsWith('.'))) symlinkSync(`${ROOT}node_modules/${name}`, join(folder, 'node_modules', name), 'junction');
  for (const [name, sql] of Object.entries(own)) writeFileSync(join(folder, 'migrations', name), sql);
  writeFileSync(join(folder, 'src', 'own-changes.js'), `export const OWN_CHANGES = ${JSON.stringify([...OWN_CHANGES, ...Object.keys(own)])};\nexport const OWN_TABLES = ${JSON.stringify([...OWN_TABLES, ...tables])};\nexport const OWN_ALSO_ALLOWED = ${JSON.stringify({ ...OWN_ALSO_ALLOWED, ...allowed })};\n`);
  return folder;
}

// Runs the same changes on a test's own database.
export async function runOwn(db, own) {
  for (const [name, sql] of Object.entries(own)) { await db.query(sql); await db.query("INSERT INTO schema_changes (name, applied_at) VALUES ($1, '')", [name]); }
}

// A copy is changed and then gets a new fingerprint, so that the checks behind the fingerprint are the ones being tried.
export const changed = (copy, change) => { const next = structuredClone(copy); change(next); return seal(next); };
// The same rows, in the kind of file from before fingerprints and lists.
export const olderKind = ({ fingerprint: _, changes: _b, ...copy }) => ({ ...structuredClone(copy), format: 'client-board-export-2' });

export function restoreCheck(folder, copy, start = '') {
  const kept = temporary(); // never inside the app's folder
  writeFileSync(join(kept, 'copy.json'), start + JSON.stringify(copy, null, 1)); // as the app's own download is written
  const run = spawnSync(process.execPath, ['scripts/restore-check.mjs', join(kept, 'copy.json')], { cwd: folder, encoding: 'utf8', env: { ...process.env, CLIENT_BOARD_BACKUPS: kept } });
  const file = readdirSync(kept).find((name) => name.endsWith('.sql'));
  return { status: run.status, output: run.stdout + run.stderr, sql: file && readFileSync(join(kept, file), 'utf8') };
}
