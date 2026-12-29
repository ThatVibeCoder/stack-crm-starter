// Runs the numbered files in migrations/, each one once and in order. A file works completely or not at all.
import { readFileSync, readdirSync } from 'node:fs';
import { TABLES } from '../src/fields.js';
import { Refusal } from '../src/refusal.js';
import { ROOT } from './lib.mjs';

// `folder` is only ever another one in the tests.
const FOLDER = `${ROOT}migrations`;
export const migrationFiles = (folder = FOLDER) => readdirSync(folder).filter((name) => name.endsWith('.sql')).sort();

export async function pending(db, folder = FOLDER) {
  const { rows: [{ started }] } = await db.query("SELECT to_regclass('schema_changes') IS NOT NULL AS started");
  const done = started ? (await db.query('SELECT name FROM schema_changes')).rows.map((row) => row.name) : [];
  return migrationFiles(folder).filter((name) => !done.includes(name));
}

// Which copy this database belongs to: 'local', 'practice', 'real', or null for a new one.
export async function copyOf(db) {
  const { rows: [{ started }] } = await db.query("SELECT to_regclass('this_copy') IS NOT NULL AS started");
  return started ? (await db.query('SELECT max(copy) AS copy FROM this_copy')).rows[0].copy : null;
}

// The part of the stage rules the database can't hold by itself. Anything that sets stages up runs this before it is kept.
export async function checkStages(tx) {
  const { rows } = await tx.query(`SELECT accounts.name FROM accounts LEFT JOIN stages ON stages.account_id = accounts.id GROUP BY accounts.id
    HAVING count(*) FILTER (WHERE kind = 'won') <> 1 OR count(*) FILTER (WHERE kind = 'lost') <> 1 OR count(*) FILTER (WHERE kind = 'open') < 1`);
  if (rows.length) throw new Refusal(400, 'A business needs exactly one won stage, exactly one lost stage, and at least one open stage. Nothing was changed.');
}

// Every row, in the same kind of file as the app's Full copy, so restore-check can read it.
export async function everyRow(db) {
  const tables = await db.transaction(async (tx) => {
    // It is made just before the database is updated, so the newest tables may not be there yet.
    const { rows } = await tx.query('SELECT name FROM unnest(CAST($1 AS TEXT[])) AS name WHERE to_regclass(name) IS NOT NULL', [TABLES]);
    const here = TABLES.filter((table) => rows.some(({ name }) => name === table));
    await tx.query(`LOCK TABLE ${here.join(', ')} IN SHARE MODE`); // nobody saves while we copy
    const found = {};
    for (const table of here) found[table] = (await tx.query(`SELECT * FROM ${table} ORDER BY id`)).rows;
    return found;
  });
  const counts = Object.fromEntries(Object.entries(tables).map(([table, rows]) => [table, rows.length]));
  return { format: 'client-board-export-2', exported_at: new Date().toISOString(), counts, tables };
}

export async function migrate(db, copy, folder = FOLDER) {
  await db.query('CREATE TABLE IF NOT EXISTS schema_changes (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
  await db.query('ALTER TABLE schema_changes ENABLE ROW LEVEL SECURITY');
  await db.transaction(async (tx) => {
    await tx.query('LOCK TABLE schema_changes IN EXCLUSIVE MODE'); // two people running this at once take turns
    for (const name of await pending(tx, folder)) {
      await tx.query(readFileSync(`${folder}/${name}`, 'utf8'));
      await tx.query('INSERT INTO schema_changes (name, applied_at) VALUES ($1, $2)', [name, new Date().toISOString()]);
    }
    await checkStages(tx);
    await tx.query('INSERT INTO this_copy (copy) SELECT CAST($1 AS TEXT) WHERE NOT EXISTS (SELECT 1 FROM this_copy)', [copy]);
  });
}
