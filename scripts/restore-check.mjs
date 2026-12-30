// npm run restore-check -- path/to/client-board-export.json
// Loads a full copy into a brand new empty database on this computer and checks that everything in
// the file came back the same. It can't know about someone who was never in the file, so it also
// prints the counts and the date for a person to compare with the app. Also writes a .sql file that can be loaded into an
// empty database online. That file has every client in it, so it goes in the private folder.
import { readFileSync } from 'node:fs';
import { CHANGES } from '../src/changes.js';
import { checkTables, RETIRE_POSTING } from '../src/data.js';
import { SAME_WORDS } from '../src/db.js';
import { TABLES, startingStages } from '../src/fields.js';
import { FORMAT, isWhole, mediaManifest } from '../src/full-copy.js';
import { OWN_CHANGES } from '../src/own-changes.js';
import { differences } from './lib.mjs';
import { startDatabase } from './local-database.mjs';
import { adds, checkStages, migrate } from './migrate.mjs';
import { keepPrivate } from './private-folder.mjs';

const file = process.argv[2];
if (!file) { console.error('Say which file: npm run restore-check -- path/to/file.json'); process.exit(1); }
const stop = (message, next = 'Download a new full copy from the app: Clients, Export, Full copy.') => { console.error(`Stopped: ${message}\nNothing was restored. ${next}`); process.exit(1); };
let text, copy;
try { text = readFileSync(file, 'utf8'); } catch { stop(`Can't open ${file}. Check the name and where it was saved.`); }
try { copy = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { stop('This file is cut short or damaged, or another program saved it again in a way this can\'t read, such as UTF-16.'); }
const isOld = copy?.format === 'client-board-export-1'; // from before stages had their own table
const isListed = copy?.format === FORMAT; // the two before it had no fingerprint, and no list of database changes
if (!isOld && !isListed && copy?.format !== 'client-board-export-2') stop('That file is not a full copy from this app.');
if (isListed && !(await isWhole(copy))) stop('This file is not the same as when it was made. It was cut off, edited or mixed up with another one.');
// The database changes its rows had.
const had = isListed ? copy.changes : CHANGES.slice(0, 1);
if (!Array.isArray(had) || !had.includes(CHANGES[0])) stop('This file is damaged. It doesn\'t say which database changes it had.');
const newerApp = had.filter((name) => !CHANGES.includes(name));
if (newerApp.length) stop(`This file has a database change that this version of the app doesn't know: ${newerApp.map((name) => String(name).slice(0, 60)).join(', ')}.`, 'Use the version of the app that made this file.');
const isRow = (row) => row && typeof row === 'object' && !Array.isArray(row) && row.id !== undefined;
// A table of the owner's own may be newer than this file. Only the file's list of database changes can tell that from a lost one.
const ownTables = adds(OWN_CHANGES).tables;
const laterTables = adds(CHANGES.filter((name) => !had.includes(name))).tables;
const newTables = TABLES.filter((table) => ownTables.includes(table) && copy.tables && !(table in copy.tables) && !(table in (copy.counts ?? {})));
if (newTables.length && !isListed) stop(`This file has no ${newTables.join(', ')}. It is too old to say which database changes it had, so there is no telling if that table is newer or was lost.`, 'Use the version of the app that made this file.');
// The template's own later tables, such as the monthly ones. An older kind of file has no list, so there it is all or nothing: with any
// sign of a change in the file, the rest of it has to be there too.
const isIn = (table) => table in (copy.tables ?? {}) || table in (copy.counts ?? {});
const hasSignOf = ({ tables, fields }) => tables.some(isIn) || fields.map((name) => name.split('.')).some(([table, field]) => Array.isArray(copy.tables?.[table]) && copy.tables[table].some((row) => isRow(row) && field in row));
const templateTables = CHANGES.filter((name) => !had.includes(name) && !OWN_CHANGES.includes(name)).map((name) => adds([name]))
  .filter((change) => copy.tables && copy.counts && (isListed || !hasSignOf(change))).flatMap(({ tables }) => tables).filter((table) => !isIn(table));
for (const table of [...templateTables, ...newTables.filter((name) => laterTables.includes(name))]) {
  copy.tables[table] = [];
  copy.counts[table] = 0;
  console.log(`     ${table}: this copy is from before that table, so it starts out empty`);
}
const missing = TABLES.filter((table) => !(isOld && table === 'stages')).filter((table) => !Array.isArray(copy.tables?.[table]) || !copy.tables[table].every(isRow) || !Number.isInteger(copy.counts?.[table]));
const unknown = Object.keys(copy.tables ?? {}).filter((table) => !TABLES.includes(table));
if (unknown.length) stop(`This file has a table this version of the app doesn't know: ${unknown.map((name) => name.slice(0, 60)).join(', ')}.`, 'Use the version of the app that made this file.');
if (missing.length) stop(`This file is incomplete. Missing or damaged: ${missing.join(', ')}.`);
if (!copy.tables.accounts.length || !copy.tables.team.length) stop('This file is incomplete. It has no business or no team in it.');
if (Number.isNaN(Date.parse(copy.exported_at))) stop('This file is incomplete. It doesn\'t say when it was made.');
if (isOld) bringUpToDate();
// Fields that came with a later database change than this file had. They may be missing from it, and then they start out as they
// would for anyone new. An older kind of file has no list, so there every one of these fields may be.
const later = adds(CHANGES.filter((name) => !had.includes(name))).fields.map((name) => name.split('.'));
const laterIn = (table) => later.filter(([one]) => one === table).map(([, field]) => field);
const inRows = (table, field) => copy.tables[table].some((row) => field in row);
const early = isListed && laterTables.find((table) => copy.tables[table]?.length);
if (early) stop(`This file is damaged. It has rows in ${early}, but its list of database changes says it can't.`);
if (isListed) for (const [table, field] of later) if (inRows(table, field)) stop(`This file is damaged. It has ${field} in ${table}, but its list of database changes says it can't.`);
let media;
try { media = mediaManifest(copy); } catch (error) { stop(error.message); }
if (!isListed) console.log("This copy is from before full copies had a fingerprint and a list of their database changes. So this can't tell if it was\nedited, or if a field that is missing from everyone was lost or is only newer. Each one it finds is named below.\n");

// An old copy has the stage's name on each lead. Give each business its five stages, and point the leads at them.
function bringUpToDate() {
  const { accounts, leads } = copy.tables;
  copy.tables.stages = accounts.flatMap((account) => startingStages(account.id));
  copy.counts.stages = copy.tables.stages.length;
  copy.tables.accounts = accounts.map((account) => ({ ...account, color: 'blue' }));
  copy.tables.leads = leads.map(({ stage: name, ...lead }) => {
    const stage = copy.tables.stages.find((one) => one.account_id === lead.account_id && one.name === name);
    if (!stage) stop('This file is damaged. A lead in it has a stage this app never had.');
    return { ...lead, stage_id: stage.id };
  });
}

const quote = (value) => (value === null ? 'NULL' : typeof value === 'number' ? String(value) : `'${String(value).replaceAll("'", "''")}'`);
const lines = TABLES.flatMap((table) => copy.tables[table].map((row) => `INSERT INTO ${table} (${Object.keys(row).join(', ')}) VALUES (${Object.values(row).map(quote).join(', ')});`));
// The rows bring their own history numbers, so tell the database where to carry on from.
const lastLine = copy.tables.activity.reduce((most, row) => Math.max(most, row.id), 0);
if (!Number.isSafeInteger(lastLine)) stop('This file is incomplete. Missing or damaged: activity.');
lines.push(`ALTER TABLE activity ALTER COLUMN id RESTART WITH ${lastLine + 1};`);
const sql = `${lines.join('\n')}\n`;

const database = await startDatabase();
let failed = false;
try {
  const { db } = database;
  await migrate(db, 'local').catch((error) => stop(error.message, 'The file may be fine. It is this version of the app that needs the fix.'));
  await checkTables(async (text) => (await db.query(text)).rows).catch((error) => stop(error.message, 'The file may be fine. It is this version of the app that needs the fix.'));
  // The names in the file go into the statements below, so each one has to be a field this database really has.
  const { rows: columns } = await db.query('SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = current_schema()');
  const known = new Set(columns.map((one) => `${one.table_name}.${one.column_name}`));
  const strange = [...new Set(TABLES.flatMap((table) => copy.tables[table].flatMap((row) => Object.keys(row).map((field) => `${table}.${field}`))))].filter((name) => !known.has(name));
  if (strange.length) stop(`This file has a field that this version of the app doesn't know: ${strange.map((name) => name.slice(0, 60)).join(', ')}.`, 'Use the version of the app that made this file.');
  await db.query(SAME_WORDS.replaceAll('SET LOCAL', 'SET')); // as they were when the copy was made
  // Postgres can put a person's details in its error, so only the code is shown.
  await db.query(sql).catch((error) => stop(`This file is damaged, and the database refused it (${error.code ?? 'no code'}).`));
  await checkStages(db).catch((error) => stop(error.message));
  for (const table of TABLES) {
    const { rows: results } = await db.query(`SELECT * FROM ${table} ORDER BY id`);
    // If only some rows lack a later field, the file is damaged, and that shows below.
    const newer = copy.tables[table].length ? laterIn(table).filter((field) => !inRows(table, field)) : [];
    for (const field of newer) {
      const start = results[0]?.[field] ?? '';
      console.log(`     ${table}: this copy is from before ${field}, so that starts out ${start === '' ? 'empty' : `as ${start}`} for everyone`);
    }
    const wrong = differences(copy.tables[table], results.map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => !newer.includes(key)))));
    if (results.length !== copy.counts[table]) wrong.push('the number of rows is different');
    const same = !wrong.length;
    failed ||= !same;
    console.log(`${same ? 'OK  ' : 'BAD '} ${table}: ${copy.counts[table]} in the file, ${results.length} restored${same ? ', every field the same' : ''}`);
    for (const line of wrong.slice(0, 10)) console.log(`     ${line}`);
  }
} finally { await database.close(); }
if (failed) { console.error('The restore does not match the file.'); process.exit(1); }

let out;
try { out = keepPrivate(`restore-${new Date().toISOString().replace(/[:.]/g, '-')}.sql`, sql + RETIRE_POSTING + '\n'); } catch (error) { stop(error.message); }
const count = (table) => {
  const trashed = copy.tables[table].filter((row) => row.deleted_at).length;
  return `${copy.tables[table].length - trashed}, plus ${trashed} in Trash`;
};
console.log(`
Everything in this file can be restored. That doesn't prove the file has everyone in it.
Loading turns automatic posting off and locks unfinished posts. Check earlier bookings at the service.
Database only. Save media separately.${media.files.length ? ` Check the ${media.files.length} originals with npm run check-media.` : ''}
Compare these with what the app shows:
  Made:    ${new Date(copy.exported_at).toLocaleString('en-US', { dateStyle: 'full', timeStyle: 'short' })}
  Clients: ${count('clients')}
  Leads:   ${count('leads')}

It is ready to load into a new, empty database. It has every client in it, so it is in a folder only you can open:
  ${out}
To load it:
  npm run real:load -- "${out}"
Delete it once you don't need it.`);
