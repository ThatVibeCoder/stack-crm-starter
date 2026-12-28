// Shared by the scripts and the tests.
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const WRANGLER = `${ROOT}node_modules/wrangler/bin/wrangler.js`;

// A setting left in the terminal must never decide which copy a command touches.
export function cleanEnv(extra = {}) {
  const { CLOUDFLARE_ENV: _, ...env } = process.env;
  return { ...env, WRANGLER_SEND_METRICS: 'false', ...extra };
}

export function wrangler(args, options = {}) {
  const result = spawnSync(process.execPath, [WRANGLER, ...args], { cwd: ROOT, env: cleanEnv(), encoding: 'utf8', ...options });
  if (result.status !== 0) throw new Error(`wrangler ${args.slice(0, 3).join(' ')} failed.\n${result.stdout ?? ''}${result.stderr ?? ''}`);
  return result.stdout;
}

// wrangler.jsonc is JSON with whole-line // comments.
export const readConfig = () => JSON.parse(readFileSync(`${ROOT}wrangler.jsonc`, 'utf8').replace(/^\s*\/\/.*$/gm, ''));

export const migrationFiles = () => readdirSync(`${ROOT}migrations`).filter((name) => name.endsWith('.sql')).sort();

// Splits a SQL file into statements. A ; inside quotes or a comment doesn't count.
export function statements(sql) {
  const out = [];
  let current = '';
  for (const [piece] of sql.matchAll(/--[^\n]*|'(?:[^']|'')*'|;|[^;'-]+|-/g)) {
    if (piece.startsWith('--')) continue;
    if (piece === ';') { if (current.trim()) out.push(current.trim()); current = ''; } else current += piece;
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

export async function loadSql(db, sql) {
  const list = statements(sql).map((statement) => db.prepare(statement));
  for (let i = 0; i < list.length; i += 200) await db.batch(list.slice(i, i + 200));
}

export async function loadMigrations(db) {
  for (const name of migrationFiles()) await loadSql(db, readFileSync(`${ROOT}migrations/${name}`, 'utf8'));
}

// Every way two lists of rows differ, row by row and field by field. Names the field, never its contents.
export function differences(expected, actual) {
  const found = [];
  const left = new Map(actual.map((row) => [row.id, row]));
  for (const row of expected) {
    const other = left.get(row.id);
    left.delete(row.id);
    if (!other) { found.push(`${row.id}: missing`); continue; }
    for (const key of new Set([...Object.keys(row), ...Object.keys(other)])) if (row[key] !== other[key]) found.push(`${row.id}: ${key} is different`);
  }
  for (const id of left.keys()) found.push(`${id}: extra`);
  return found;
}
