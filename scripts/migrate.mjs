// Runs the numbered files in migrations/, each one once and in order. A file works completely or not at all.
import { readFileSync, readdirSync } from 'node:fs';
import { CHANGES } from '../src/changes.js';
import { Refusal } from '../src/refusal.js';
import { ROOT } from './lib.mjs';

// `folder` is only ever another one in the tests.
const FOLDER = `${ROOT}migrations`;
export const migrationFiles = (folder = FOLDER) => readdirSync(folder).filter((name) => name.endsWith('.sql')).sort();

// The app's own list has to match the folder, or the app would open on a database that is behind.
export function checkList(files = migrationFiles(), list = CHANGES) {
  const wrong = [...files.filter((name) => !list.includes(name)).map((name) => `${name} is in migrations/ but not in src/changes.js`),
    ...list.filter((name) => !files.includes(name)).map((name) => `${name} is in src/changes.js but not in migrations/`)];
  if (wrong.length) throw new Refusal(500, `The list of database changes doesn't match the files: ${wrong.join(', ')}. Ask Claude to fix the list. Nothing was changed.`);
  for (const name of files.slice(1)) {
    const found = takesAway(readFileSync(`${FOLDER}/${name}`, 'utf8'));
    if (found) throw new Refusal(500, `${name} has "${found}" in it. The database is updated before the app, so the app that is online now has to keep working on it: a database change may only add. Ask Claude to rewrite it. Nothing was changed.`);
  }
}

// The first thing in a database change that could break the app from before it, or lose data. Undefined if it only adds.
// This catches accidents. It can't catch everything, so someone still reads each change.
export function takesAway(sql) {
  const plain = onlyCode(sql).replace(/\s+/g, ' ');
  const found = /\b(DROP|RENAME|TRUNCATE|MERGE|(?<!\bON )(UPDATE|DELETE)|ALTER COLUMN|SET NOT NULL)\b/i.exec(plain)?.[0];
  if (found) return found;
  // The app from before doesn't know the new column, so it can't fill it in.
  let clauses = plain;
  while (/\([^()]*\)/.test(clauses)) clauses = clauses.replace(/\([^()]*\)/g, '');
  return clauses.split(/[,;]/).find((clause) => /\bADD (?!CONSTRAINT|CHECK|UNIQUE|FOREIGN|PRIMARY).*\bNOT NULL\b/i.test(clause) && !/\b(DEFAULT|GENERATED)\b/i.test(clause))?.trim();
}

// The same SQL without its comments and without the words inside quotes. Read from the start, one piece at a time, because
// a quote can hold what looks like a comment, and the other way round. What is between $$ and $$ can be code, so it stays.
function onlyCode(sql) {
  return sql.replace(/--[^\r\n]*|\/\*[\s\S]*?\*\/|(?<!\w)E'(?:[^'\\]|''|\\[\s\S])*'|'(?:[^']|'')*'|"(?:[^"]|"")*"|(?<!\w)\$(\w*)\$([\s\S]*?)\$\1\$/gi,
    (piece, _, code) => (code !== undefined ? ` ${onlyCode(code)} ` : piece[0] === '-' || piece[0] === '/' ? ' ' : piece[0] === '"' ? 'quoted' : "''"));
}

export async function pending(db, folder = FOLDER) {
  if (folder === FOLDER) checkList();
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

export async function migrate(db, copy, folder = FOLDER) {
  if (folder === FOLDER) checkList();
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
