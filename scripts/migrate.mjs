// Runs the numbered files in migrations/, each one once and in order. A file works completely or not at all.
import { readFileSync, readdirSync } from 'node:fs';
import { CHANGES } from '../src/changes.js';
import { OWN_ALSO_ALLOWED } from '../src/own-changes.js';
import { Refusal } from '../src/refusal.js';
import { ROOT } from './lib.mjs';

// `folder` is only ever another one in the tests.
const FOLDER = `${ROOT}migrations`;
export const migrationFiles = (folder = FOLDER) => readdirSync(folder).filter((name) => name.endsWith('.sql')).sort();

const isOwn = (name) => name >= '9'; // an owner's own start at 9001

// The app's own list has to match the folder, or the app would open on a database that is behind.
export function checkList(files = migrationFiles(), list = CHANGES) {
  const wrong = [...files.filter((name) => !list.includes(name)).map((name) => `${name} is in migrations/ but not in src/${isOwn(name) ? 'own-changes' : 'changes'}.js`),
    ...list.filter((name) => !files.includes(name)).map((name) => `${name} is in src/${isOwn(name) ? 'own-changes' : 'changes'}.js but not in migrations/`)];
  if (wrong.length) throw new Refusal(500, `The list of database changes doesn't match the files: ${wrong.join(', ')}. Ask Claude to fix the list. Nothing was changed.`);
  for (const name of files.slice(1)) {
    const found = takesAway(readFileSync(`${FOLDER}/${name}`, 'utf8'), (isOwn(name) ? OWN_ALSO_ALLOWED : ALSO_ALLOWED)[name]);
    if (found) throw new Refusal(500, `${name} has "${found}" in it. The database is updated before the app, so the app that is online now has to keep working on it: a database change may only add. Ask Claude to rewrite it. Naming it as an exception needs the whole statement and a reason, and can never let one delete, drop or overwrite anything. Nothing was changed.`);
  }
}

// The only statements a database change may use, because they only add. This names what is allowed, not what isn't: a list of
// bad words can always be got around. It can't judge what a change is for, so someone still reads each one.
const NAME = '[a-z_][a-z0-9_]*';
const TYPE = '(TEXT|INTEGER|BIGINT|BOOLEAN|DOUBLE PRECISION|NUMERIC ?\\( ?\\d+ ?(, ?\\d+ ?)?\\))';
const VALUE = "('\\d+'|-?\\d+(\\.\\d+)?|TRUE|FALSE)"; // words in quotes are a number here, see readStatements()
// NOT NULL only with a DEFAULT: the app from before doesn't know the column, so it can't fill it in.
const COLUMN = `ADD COLUMN ${NAME} ${TYPE}( (NOT NULL )?DEFAULT ${VALUE}| DEFAULT ${VALUE} NOT NULL)?`;
const KEY = `${NAME}( ASC| DESC)?`;
const ONLY_ADDS = [
  `ALTER TABLE ${NAME} ${COLUMN}( ?, ?${COLUMN})*`,
  `ALTER TABLE ${NAME} ENABLE ROW LEVEL SECURITY`, // every new table needs it: see the end of 0001_start.sql
  `CREATE INDEX ${NAME} ON ${NAME} ?\\( ?${KEY}( ?, ?${KEY})* ?\\)`,
].map((one) => new RegExp(`^${one}$`, 'i'));
const NEW_TABLE = new RegExp(`^CREATE TABLE ${NAME} ?(\\(.*\\))$`, 'i'); // what is in the brackets is about a table nobody uses yet

// One of the template's that needs more (an owner's own goes in src/own-changes.js): the whole statement, word for word, and why nobody loses anything by it.
// Never one that deletes, drops or overwrites: see MORE below.
//   '0009_example.sql': [{ statement: 'CREATE UNIQUE INDEX ...', why: '...' }],
const ALSO_ALLOWED = {};

// What a named exception may be, whoever names it: rows added, another kind of index, or one more thing on a table. None of
// the words in TAKES may be anywhere in it, so nothing is deleted, dropped or overwritten.
const MORE = [`INSERT INTO ${NAME}\\b.*`, `CREATE( UNIQUE)? INDEX ${NAME} ON .*`, `ALTER TABLE ${NAME} ADD (COLUMN(?! IF )|CONSTRAINT) .*`].map((one) => new RegExp(`^${one}$`, 'i'));
const TAKES = /\b(DELETE|DROP|TRUNCATE|UPDATE|MERGE|ALTER|RENAME|REPLACE|SETVAL)\b/i;
function mayBeNamed(plain) {
  if (!MORE.some((one) => one.test(plain)) || TAKES.test(plain.replace(/^ALTER TABLE /i, ''))) return false;
  let outside = plain; // without anything in brackets
  while (/\([^()]*\)/.test(outside)) outside = outside.replace(/\([^()]*\)/g, '');
  return !/^ALTER/i.test(plain) || !outside.includes(','); // one thing at a time, because after a comma it can be anything
}

// The first thing in a database change that isn't allowed. Undefined if there is nothing.
export function takesAway(sql, also = []) {
  const { statements, hides } = readStatements(sql);
  if (hides) return hides;
  const named = (Array.isArray(also) ? also : []).filter((one) => typeof one?.statement === 'string' && typeof one.why === 'string' && one.why.trim())
    .map(({ statement }) => readStatements(statement).statements).filter((all) => all.length === 1 && mayBeNamed(all[0].plain)).map(([one]) => one.words);
  return statements.find(({ plain, words }) => !ONLY_ADDS.some((allowed) => allowed.test(plain)) && !oneBracket(NEW_TABLE.exec(plain)?.[1]) && !named.includes(words))?.words.slice(0, 80);
}

// What these database changes add: fields like 'clients.own_last_call', and tables. A full copy from before them has neither.
export function adds(names, folder = FOLDER) {
  const statements = names.flatMap((name) => readStatements(readFileSync(`${folder}/${name}`, 'utf8')).statements).map(({ plain }) => plain);
  const named = (start) => (plain) => new RegExp(`^${start} (${NAME})\\b`, 'i').exec(plain)?.[1].toLowerCase();
  return {
    tables: statements.map(named('CREATE TABLE')).filter(Boolean),
    fields: statements.flatMap((plain) => {
      const table = named('ALTER TABLE')(plain);
      return table ? [...plain.matchAll(new RegExp(`ADD COLUMN (${NAME})`, 'gi'))].map(([, field]) => `${table}.${field.toLowerCase()}`) : [];
    }),
  };
}

// The tables that aren't there yet, because a waiting change makes them. One that an earlier change made should be there already,
// even if a waiting change would make it again.
export function tablesComing(waiting, folder = FOLDER) {
  const made = adds(migrationFiles(folder).filter((name) => !waiting.includes(name)), folder).tables;
  return adds(waiting, folder).tables.filter((table) => !made.includes(table));
}

// Splits a file into its statements, without comments. `plain` has a number for each piece of quoted text, `words` has the text.
// It reads from the start, one piece at a time, because a quote can hold what looks like a comment, and the other way round.
// `hides` is the first thing that could hide code from this reader: $$, a comment inside a comment, or an unusual quote.
function readStatements(sql) {
  const quotes = [];
  let hides;
  const plain = sql.replace(/--[^\r\n]*|\/\*[\s\S]*?\*\/|[\w&]'|'(?:[^']|'')*'|["'$\\]|\/\*/g, (piece) => {
    if (piece.startsWith('--') || (piece.length > 2 && piece.startsWith('/*') && !piece.includes('/*', 2))) return ' ';
    if (piece.length > 1 && piece.startsWith("'") && !piece.includes('\\')) return `'${quotes.push(piece) - 1}'`;
    hides ??= piece.slice(0, 80);
    return ' ';
  });
  const statements = plain.split(';').map((one) => one.replace(/\s+/g, ' ').trim()).filter(Boolean)
    .map((one) => ({ plain: one, words: one.replace(/'(\d+)'/g, (_, number) => quotes[number]) }));
  return { statements, hides };
}

// Is this one pair of brackets, with everything inside it?
function oneBracket(text = '') {
  let open = 0;
  return [...text].every((letter, place) => {
    open += { '(': 1, ')': -1 }[letter] ?? 0;
    return open > 0 || place === text.length - 1;
  }) && text !== '' && open === 0;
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
