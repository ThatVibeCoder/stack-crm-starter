// Runs the numbered files in migrations/, each one once and in order. A file works completely or not at all.
import { readFileSync, readdirSync } from 'node:fs';
import { CHANGES } from '../src/changes.js';
import { OWN_ALSO_ALLOWED, OWN_TABLES } from '../src/own-changes.js';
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
    const { found, instead, why = 'A full copy with that in it might not load back in exactly, so it isn\'t allowed.' } = refused(readFileSync(`${FOLDER}/${name}`, 'utf8'), (isOwn(name) ? OWN_ALSO_ALLOWED : ALSO_ALLOWED)[name], isOwn(name)) ?? {};
    if (instead) throw new Refusal(500, `${name} has "${found}" in it. ${why} ${instead} docs/changing-the-app.md has an example that works. Nothing was changed.`);
    if (found) throw new Refusal(500, `${name} has "${found}" in it. The database is updated before the app, so the app that is online now has to keep working on it: a database change may only add. Ask Claude to rewrite it. docs/changing-the-app.md has an example that works. Nothing was changed.`);
  }
  // A full copy goes back in this order, and a table can only point at one that is there already.
  const made = adds(files).tables.filter((table) => OWN_TABLES.includes(table));
  if (OWN_TABLES.join() !== made.join()) throw new Refusal(500, `OWN_TABLES in src/own-changes.js has to name your tables in the order your database changes make them: ${made.join(', ') || 'none so far'}. Ask Claude to fix the list. Nothing was changed.`);
}

// The only statements a database change may use. This names what is allowed, not what isn't: a list of bad words can always be got
// around. They only add, and what they add is known to come back exactly from a full copy (tests/own-tables.test.mjs tries each kind).
// It can't judge what a change is for, so someone still reads each one.
const NAME = '[a-z_][a-z0-9_]*';
const NAMES = `\\( ?${NAME}(?: ?, ?${NAME})* ?\\)`;
const SIZE = ' ?\\( ?\\d+ ?\\)';
const NUMBERS = `SMALLINT|INTEGER|BIGINT|REAL|DOUBLE PRECISION|NUMERIC(?: ?\\( ?\\d+ ?(?:, ?\\d+ ?)?\\))?`;
const WORDS = `TEXT|VARCHAR(?:${SIZE})?|CHAR(?:${SIZE})?|UUID`;
const TYPE = `(?:(?:TEXT|INTEGER|BOOLEAN|JSONB)\\[\\]|${NUMBERS}|${WORDS}|BOOLEAN|DATE|TIMESTAMPTZ|TIMESTAMP|TIMETZ|TIME|INTERVAL|JSONB|JSON|BYTEA|INET|INT4RANGE|XML|BIT(?:${SIZE})?|POINT)`;
const VALUE = "(?:'\\d+'|-?\\d+(?:\\.\\d+)?|TRUE|FALSE)"; // words in quotes are a number here, see readStatements()
// NOT NULL only with a DEFAULT: the app from before doesn't know the column, so it can't fill it in.
const COLUMN = `ADD COLUMN ${NAME} ${TYPE}(?: (?:NOT NULL )?DEFAULT ${VALUE}| DEFAULT ${VALUE} NOT NULL)?`;
const KEY = `${NAME}(?: ASC| DESC)?`;
const whole = (pattern) => new RegExp(`^${pattern}$`, 'i');
const ONLY_ADDS = [
  `ALTER TABLE ${NAME} ${COLUMN}(?: ?, ?${COLUMN})*`,
  `ALTER TABLE ${NAME} ENABLE ROW LEVEL SECURITY`, // every new table needs it: see the end of 0001_start.sql
  `CREATE INDEX ${NAME} ON ${NAME} ?\\( ?${KEY}(?: ?, ?${KEY})* ?\\)`,
].map(whole);

// One of the template's that needs more (an owner's own goes in src/own-changes.js): the whole statement, word for word, and why
// nobody loses anything by it. Only the kinds in MORE can be named, because the app that is online has to live with it.
//   '0009_example.sql': [{ statement: 'CREATE UNIQUE INDEX ...', why: '...' }],
const ALSO_ALLOWED = {
  '0004_task_list.sql': [{ statement: 'CREATE UNIQUE INDEX leads_one_in_account ON leads (id, account_id)', why: 'A lead\'s id is there only once already, so this can never refuse one.' }],
};
const MORE = [`CREATE UNIQUE INDEX ${NAME} ON ${NAME} ?${NAMES}`, `ALTER TABLE ${NAME} ADD CONSTRAINT ${NAME} UNIQUE ?${NAMES}`].map(whole);

// A new table: its name, and what is in the brackets.
const NEW_TABLE = new RegExp(`^CREATE TABLE (${NAME}) ?(\\(.*\\))$`, 'i');
const NEEDS = ['id TEXT PRIMARY KEY', 'account_id TEXT NOT NULL REFERENCES accounts (id)']; // the same as the app's own tables
// A link's rows are deleted along with the row they point at. Any other way, a client with such a row couldn't be deleted forever, or their details would stay behind.
const POINTS_AT = `REFERENCES (${NAME}) ?${NAMES} ON DELETE CASCADE`;
const LINK = whole(`FOREIGN KEY ?${NAMES} ${POINTS_AT}`);
// The app deletes the rows of these and makes them again, with new ids. So an owner can't add a field to them or point at them.
const MADE_AGAIN = /(?:\bREFERENCES|^ALTER TABLE) (months|tasks|plan_items)\b/i;
const CLIENT = '"client_id TEXT REFERENCES clients (id) ON DELETE CASCADE"';
const KEEP = { months: `${CLIENT}, and the day the month starts`, tasks: `${CLIENT}, the day the month starts and the task's name`, plan_items: '"plan_id TEXT REFERENCES plans (id) ON DELETE CASCADE", and the name of the work' };
const lost = (found, table) => ({ found: found.slice(0, 120), why: `The app deletes the rows in ${table.toLowerCase()} and makes them again as it works, so what you save there would be lost, without a warning.`,
  instead: `Use a table of your own, with ${KEEP[table.toLowerCase()]}. Don't keep the id from ${table.toLowerCase()}: it changes.` });
const ONCE = whole(`UNIQUE ?${NAMES}`);
const FIELD = new RegExp(`^(${NAME}) (${TYPE})(?= |$)(.*)$`, 'i');
// What may come after a field's kind, one after another. now() is fine here: a full copy has the time itself, so it isn't asked again.
const PLAIN = new RegExp(`^(?:NOT NULL|NULL|UNIQUE|DEFAULT (?:${VALUE}|NULL|now ?\\( ?\\)))(?= |$)`, 'i');
const POINT = new RegExp(`^${POINTS_AT}(?= |$)`, 'i');
const same = (one, other) => [one, other].map((text) => text.replace(/ ?([(),]) ?/g, '$1').toLowerCase()).every((text, _, all) => text === all[0]);

const withoutName = (part) => part.replace(new RegExp(`^CONSTRAINT ${NAME} `, 'i'), '');

// The first part of a new table that isn't allowed. Undefined if there is nothing.
function badPart(table, brackets) {
  const parts = atCommas(brackets.slice(1, -1));
  const fields = parts.map((part) => FIELD.exec(part)).filter(Boolean);
  const kinds = new Map(fields.map(([, name, kind]) => [name.toLowerCase(), kind])); // what a CHECK may be about
  const another = (name) => name.toLowerCase() !== table.toLowerCase(); // in its own table, a row could go back in before the one it points at
  const fine = (part) => {
    if (NEEDS.some((need) => same(part, need))) return true;
    const rule = withoutName(part);
    if (ONCE.test(rule)) return true;
    const link = LINK.exec(rule);
    if (link) return another(link[1]);
    if (/^CHECK ?\(/i.test(rule)) return isSteady(rule.replace(/^CHECK ?/i, ''), kinds);
    const [, name, , rest] = FIELD.exec(part) ?? [];
    if (!name || NEEDS.some((need) => need.startsWith(`${name.toLowerCase()} `))) return false;
    for (let left = rest.trim(); left;) {
      const point = POINT.exec(left);
      const check = /^CHECK ?(?=\()/i.exec(left);
      const piece = PLAIN.exec(left)?.[0] ?? (point && another(point[1]) ? point[0] : check && check[0] + firstBracket(left.slice(check[0].length)));
      if (!piece || (check && !isSteady(piece.slice(check[0].length), kinds))) return false;
      left = left.slice(piece.length).trim();
    }
    return true;
  };
  const missing = NEEDS.find((need) => !parts.some((part) => same(part, need)));
  return parts.find((part) => !fine(part)) ?? (missing && `CREATE TABLE ${table}, without ${missing}`);
}

// Does this rule say the same on every day and every server? Then a row that was fine once can always go back in. It may only
// compare fields of its own table with each other or with fixed values. More and less are for numbers, because servers sort words differently.
function isSteady(rule, kinds) {
  if (!oneBracket(rule) || /[^\w\s'().,<>=!-]/.test(rule) || /\b(?!(?:AND|OR|NOT|IN)\b)[a-z_]\w* ?\(/i.test(rule) || /\b(?!(?:AND|OR|NOT|LIKE|BETWEEN)\b)[a-z_]\w* ?'/i.test(rule)) return false;
  const names = rule.replace(/'\d+'/g, ' ').match(/\b[a-z_]\w*/gi)?.map((word) => word.toLowerCase()).filter((word) => !/^(and|or|not|in|is|null|true|false|between|like)$/.test(word)) ?? [];
  const order = /[<>]/.test(rule.replace(/<>/g, '')) || /\bBETWEEN\b/i.test(rule);
  const may = whole(`(?:${NUMBERS}${order ? '' : `|${WORDS}|BOOLEAN`})`);
  return names.length > 0 && names.every((name) => may.test(kinds.get(name) ?? ''));
}

// The first thing in a database change that isn't allowed. Undefined if there is nothing.
export const takesAway = (sql, also, own) => refused(sql, also, own)?.found;

// The same, and what to write instead, if there is something to say about that. `own`: is it the owner's change, or the template's?
export function refused(sql, also = [], own = true) {
  const { statements, hides, withWords } = readStatements(sql);
  if (hides) return { found: hides, instead: /^[\w ,(]*[^\t\n\r -~]$/.test(hides) ? 'It has a letter or a space that isn\'t a plain one, maybe from a web page. Type that part again. Special letters are fine between quotes and in comments.' : undefined };
  const named = (Array.isArray(also) ? also : []).filter((one) => typeof one?.statement === 'string' && typeof one.why === 'string' && one.why.trim())
    .map(({ statement }) => readStatements(statement).statements).filter((all) => all.length === 1 && MORE.some((one) => one.test(all[0].plain)) && (!own || / ON own_|^ALTER TABLE own_/i.test(all[0].plain))).map(([one]) => one.words);
  for (const { plain, words } of statements) {
    const name = badName(plain, own);
    if (name) return name;
    if (own && /^CREATE INDEX\b/i.test(plain)) return { found: words.slice(0, 120), instead: 'Leave it out. An index only makes a big table faster, and on long text it stops notes from saving.' };
    if (own && /^ALTER TABLE \w+ ADD\b/i.test(plain) && MADE_AGAIN.test(plain)) return lost(words, MADE_AGAIN.exec(plain)[1]);
    if (ONLY_ADDS.some((allowed) => allowed.test(plain)) || named.includes(words)) continue;
    const [, table, brackets] = NEW_TABLE.exec(plain) ?? [];
    if (!oneBracket(brackets)) return { found: words.slice(0, 120), instead: /^ALTER TABLE \w+ ADD\b(?!.*\b(DROP|ALTER|RENAME|DISABLE)\b)|^INSERT\b|^CREATE UNIQUE INDEX\b/i.test(plain) ? advice(plain) : undefined };
    const remade = own && atCommas(brackets.slice(1, -1)).find((one) => MADE_AGAIN.test(one));
    if (remade) return lost(withWords(remade), MADE_AGAIN.exec(remade)[1]);
    const part = badPart(table, brackets);
    if (part) return { found: withWords(part).slice(0, 120), instead: withWords(linkAdvice(table, brackets, part) ?? advice(part)) };
  }
  // Without this line, a database with its own web address, like Supabase, can show the table to people outside the app.
  const tables = (pattern) => statements.map(({ plain }) => pattern.exec(plain)?.[1].toLowerCase()).filter(Boolean);
  const locked = tables(whole(`ALTER TABLE (${NAME}) ENABLE ROW LEVEL SECURITY`));
  const open = tables(NEW_TABLE).find((table) => !locked.includes(table));
  if (open) return { found: `CREATE TABLE ${open}, without ENABLE ROW LEVEL SECURITY`, why: 'People outside the app might be able to read that table.', instead: `Add this line to the same file: ALTER TABLE ${open} ENABLE ROW LEVEL SECURITY;` };
  return undefined;
}

// A new name that isn't a plain one, or is an owner's without own_. Postgres cuts a long name off, and a newer version of the app
// could bring the same name. An owner's own table can have any plain field names.
function badName(plain, own) {
  const [, table, brackets] = NEW_TABLE.exec(plain) ?? [];
  const onto = new RegExp(`^ALTER TABLE (${NAME})`, 'i').exec(plain)?.[1] ?? '';
  const added = [...plain.matchAll(new RegExp(`\\bADD COLUMN (${NAME})`, 'gi'))].map(([, name]) => name);
  const others = [...(brackets ? atCommas(brackets.slice(1, -1)).map((part) => FIELD.exec(part)?.[1]) : []), ...[...plain.matchAll(new RegExp(`\\b(?:CONSTRAINT|INDEX) (${NAME})`, 'gi'))].map(([, name]) => name)];
  const all = [table, ...added, ...others].filter(Boolean);
  const odd = all.find((name) => !/^[a-z][a-z0-9_]{0,62}$/.test(name));
  if (odd) return { found: odd.slice(0, 120), instead: 'A name has small letters, numbers and _ only, starts with a letter, and is at most 63 long.' };
  const without = own && [table, ...(/^own_/i.test(onto) ? [] : added)].find((name) => name && !name.startsWith('own_'));
  return without ? { found: without, instead: `Write "own_${without}". A name of your own starts with own_, so it never clashes with one the app uses.`.replace(/own_own_/, 'own_') } : undefined;
}

// What to write instead. It only helps: what is allowed is decided above.
const INSTEAD = [
  [/^INSERT\b/i, 'These rows would be made a second time when a full copy is loaded. Let the app add them.'],
  [/^ALTER TABLE \w+ ADD (?!COLUMN\b|CONSTRAINT\b)/i, 'Write ADD COLUMN, not only ADD.'],
  [/, without /i, 'Each table needs that field, as the app\'s own tables have.'],
  [/^id /i, 'Write "id TEXT PRIMARY KEY", and let the app fill it in with crypto.randomUUID(), as it does for clients.'],
  [/^account_id /i, `Write "${NEEDS[1]}". Without that, a full copy can leave rows out.`],
  [/\bPRIMARY KEY\b/i, 'Each table has "id TEXT PRIMARY KEY". For anything else that may be there only once, use UNIQUE.'],
  [/SERIAL\b|\bIDENTITY\b/i, 'A number that counts by itself starts again after a restore. Use INTEGER, and let the app fill in the next number.'],
  [/\bGENERATED\b/i, 'Leave that field out, and let the app work it out when it shows it.'],
  [/\bNOT VALID\b/i, 'Leave the rule out, and let the app check it, in src/fields.js.'],
  [/\bDEFAULT CURRENT_TIMESTAMP\b/i, 'In a new table, write DEFAULT now(). On a table that is there already, leave it out and let the app fill in the time.'],
  [/\bREFERENCES\b/i, 'Only a new table can have REFERENCES, to a table that was there before it, and with ON DELETE CASCADE after it. To point at a row in the same table, or from an older table, use a TEXT field that holds the id, without REFERENCES.'],
  [/\bCHECK\b/i, 'Only a new table can have CHECK, and it only compares that table\'s fields with each other or with fixed values: more and less for numbers, = and IN for words too. Let the app check the rest, in src/fields.js.'],
  [/\bUNIQUE\b/i, 'In a new table, write UNIQUE after the field, or UNIQUE (client_id, month). On a table of your own that is there already, it has to be in OWN_ALSO_ALLOWED in src/own-changes.js, with a reason. The app\'s own tables can\'t have one.'],
  [/./, 'A field can be TEXT, INTEGER, BIGINT, NUMERIC(12, 2), BOOLEAN, DATE, TIMESTAMPTZ, JSONB or TEXT[]. The rest of the list is TYPE in scripts/migrate.mjs. One added to a table that is there already needs a fixed DEFAULT to be NOT NULL.'],
];
// A link that is fine once it says what happens on delete: the same line, with that in it.
function linkAdvice(table, brackets, part) {
  const line = part.replace(/\b(REFERENCES \w+)(?: ?(\([^()]*\)))?(?: ON (?:DELETE|UPDATE) (?:CASCADE|RESTRICT|NO ACTION|SET NULL|SET DEFAULT))*/i, (_, link, names = '(id)') => `${link} ${names} ON DELETE CASCADE`);
  if (line === part || !brackets.includes(part) || badPart(table, brackets.replace(part, () => line)) === line) return undefined;
  return `Write "${line}", so these rows are deleted along with the one they point at. To keep them, use a TEXT field that holds the id, without REFERENCES.`;
}
const advice = (found) => INSTEAD.find(([looks]) => looks.test(found))[1];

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
// `hides` is the first thing that could hide code from this reader: $$, a comment inside a comment, an unusual quote, or a letter that isn't a plain one.
function readStatements(sql) {
  const quotes = [];
  let hides;
  const plain = sql.replace(/--[^\r\n]*|\/\*[\s\S]*?\*\/|[\w&]'|'(?:[^']|'')*'|["'$\\]|\/\*|[\w ,(]{0,40}[^\t\n\r -~]/g, (piece) => {
    if (piece.startsWith('--') || (piece.length > 2 && piece.startsWith('/*') && !piece.includes('/*', 2))) return ' ';
    if (piece.length > 1 && piece.startsWith("'") && !piece.includes('\\')) return `'${quotes.push(piece) - 1}'`;
    hides ??= piece.slice(0, 80);
    return ' ';
  });
  const withWords = (text) => text.replace(/'(\d+)'/g, (_, number) => quotes[number]);
  const statements = plain.split(';').map((one) => one.replace(/\s+/g, ' ').trim()).filter(Boolean)
    .map((one) => ({ plain: one, words: withWords(one) }));
  return { statements, hides, withWords };
}

// The first pair of brackets, with everything inside it. Nothing if it never closes.
function firstBracket(text) {
  let open = 0;
  for (let place = 0; place < text.length; place++) {
    open += { '(': 1, ')': -1 }[text[place]] ?? 0;
    if (open === 0) return text.slice(0, place + 1);
  }
  return '';
}
const oneBracket = (text = '') => text.startsWith('(') && firstBracket(text) === text;

// The parts between the commas, leaving alone the commas inside brackets.
function atCommas(text) {
  let open = 0;
  const parts = [''];
  for (const letter of text) {
    open += { '(': 1, ')': -1 }[letter] ?? 0;
    if (letter === ',' && open === 0) parts.push(''); else parts[parts.length - 1] += letter;
  }
  return parts.map((part) => part.trim());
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
