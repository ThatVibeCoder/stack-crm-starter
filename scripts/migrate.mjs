// Runs the numbered files in migrations/, each one once and in order. A file works completely or not at all.
import { readFileSync, readdirSync } from 'node:fs';
import { ROOT } from './lib.mjs';

export const migrationFiles = () => readdirSync(`${ROOT}migrations`).filter((name) => name.endsWith('.sql')).sort();
const read = (name) => readFileSync(`${ROOT}migrations/${name}`, 'utf8');

export async function pending(db) {
  const { rows: [{ started }] } = await db.query("SELECT to_regclass('schema_changes') IS NOT NULL AS started");
  const done = started ? (await db.query('SELECT name FROM schema_changes')).rows.map((row) => row.name) : [];
  return migrationFiles().filter((name) => !done.includes(name));
}

// Which copy this database belongs to: 'local', 'practice', 'real', or null for a new one.
export async function copyOf(db) {
  const { rows: [{ started }] } = await db.query("SELECT to_regclass('this_copy') IS NOT NULL AS started");
  return started ? (await db.query('SELECT max(copy) AS copy FROM this_copy')).rows[0].copy : null;
}

export async function migrate(db, copy) {
  await db.query('CREATE TABLE IF NOT EXISTS schema_changes (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
  await db.query('ALTER TABLE schema_changes ENABLE ROW LEVEL SECURITY');
  await db.transaction(async (tx) => {
    await tx.query('LOCK TABLE schema_changes IN EXCLUSIVE MODE'); // two people running this at once take turns
    for (const name of await pending(tx)) {
      await tx.query(read(name));
      await tx.query('INSERT INTO schema_changes (name, applied_at) VALUES ($1, $2)', [name, new Date().toISOString()]);
    }
    await tx.query('INSERT INTO this_copy (copy) SELECT CAST($1 AS TEXT) WHERE NOT EXISTS (SELECT 1 FROM this_copy)', [copy]);
  });
}
