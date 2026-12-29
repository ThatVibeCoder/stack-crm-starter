// npm run restore-check -- path/to/client-board-export.json
// Loads a full copy into a brand new empty database on this computer and checks that everything in
// the file came back the same. It can't know about someone who was never in the file, so it also
// prints the counts and the date for a person to compare with the app. Also writes a .sql file that can be loaded into an
// empty database online. That file has every client in it, so it goes in the private folder.
import { readFileSync } from 'node:fs';
import { checkTables } from '../src/data.js';
import { TABLES, startingStages } from '../src/fields.js';
import { OWN_CHANGES } from '../src/own-changes.js';
import { differences } from './lib.mjs';
import { startDatabase } from './local-database.mjs';
import { checkStages, migrate, ownFields } from './migrate.mjs';
import { keepPrivate } from './private-folder.mjs';

const file = process.argv[2];
if (!file) { console.error('Say which file: npm run restore-check -- path/to/file.json'); process.exit(1); }
const stop = (message, next = 'Download a new full copy from the app: Clients, Export, Full copy.') => { console.error(`Stopped: ${message}\nNothing was restored. ${next}`); process.exit(1); };
let text, copy;
try { text = readFileSync(file, 'utf8'); } catch { stop(`Can't open ${file}. Check the name and where it was saved.`); }
try { copy = JSON.parse(text); } catch { stop('This file is cut short or damaged, so it can\'t be read.'); }
const isOld = copy?.format === 'client-board-export-1'; // from before stages had their own table
if (!isOld && copy?.format !== 'client-board-export-2') stop('That file is not a full copy from this app.');
const isRow = (row) => row && typeof row === 'object' && !Array.isArray(row) && row.id !== undefined;
const missing = TABLES.filter((table) => !(isOld && table === 'stages')).filter((table) => !Array.isArray(copy.tables?.[table]) || !copy.tables[table].every(isRow) || !Number.isInteger(copy.counts?.[table]));
const unknown = Object.keys(copy.tables ?? {}).filter((table) => !TABLES.includes(table));
if (unknown.length) stop(`This file has a table this version of the app doesn't know: ${unknown.map((name) => name.slice(0, 60)).join(', ')}.`, 'Use the version of the app that made this file.');
if (missing.length) stop(`This file is incomplete. Missing or damaged: ${missing.join(', ')}.`);
if (!copy.tables.accounts.length || !copy.tables.team.length) stop('This file is incomplete. It has no business or no team in it.');
if (Number.isNaN(Date.parse(copy.exported_at))) stop('This file is incomplete. It doesn\'t say when it was made.');
// The database changes its rows had. A copy from before these were written down doesn't say, so then anything could be newer.
const had = copy.changes ?? [];
if (!Array.isArray(had) || !had.every((name) => typeof name === 'string')) stop('This file is damaged. Its list of database changes can\'t be read.');
if (isOld) bringUpToDate();
// A copy from before these existed. If only some rows lack them, the file is damaged, and the check below says so.
if (!had.includes('0002_next_steps_and_phone.sql')) for (const [table, later] of Object.entries({ clients: { next_step: '', next_step_date: '' }, leads: { phone: '' } })) {
  const rows = copy.tables[table];
  if (!rows.some((row) => Object.keys(later).some((key) => key in row))) copy.tables[table] = rows.map((row) => ({ ...row, ...later }));
}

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
const lines = TABLES.flatMap((table) => copy.tables[table].map((row) => {
  const columns = Object.keys(row);
  if (!columns.every((name) => /^[a-z_]+$/.test(name))) throw new Error(`Strange column name in ${table}.`);
  return `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map((name) => quote(row[name])).join(', ')});`;
}));
// The rows bring their own history numbers, so tell the database where to carry on from.
const lastLine = copy.tables.activity.reduce((most, row) => Math.max(most, row.id), 0);
if (!Number.isSafeInteger(lastLine)) stop('This file is incomplete. Missing or damaged: activity.');
lines.push(`ALTER TABLE activity ALTER COLUMN id RESTART WITH ${lastLine + 1};`);
const sql = `${lines.join('\n')}\n`;

const database = await startDatabase();
let failed = false;
const newFields = ownFields(OWN_CHANGES.filter((name) => !had.includes(name)));
try {
  const { db } = database;
  await migrate(db, 'local');
  await checkTables(async (text) => (await db.query(text)).rows).catch((error) => stop(error.message, 'The file may be fine. It is this version of the app that needs the fix.'));
  // Postgres can put a person's details in its error, so only the code is shown.
  await db.query(sql).catch((error) => stop(`This file is damaged, and the database refused it (${error.code ?? 'no code'}).`));
  await checkStages(db).catch((error) => stop(error.message));
  for (const table of TABLES) {
    const { rows: results } = await db.query(`SELECT * FROM ${table} ORDER BY id`);
    // An owner's own field that is newer than this file. If only some rows lack it, the file is damaged, and that shows below.
    const newer = copy.tables[table].length ? newFields.filter((name) => name.startsWith(`${table}.`)).map((name) => name.split('.')[1])
      .filter((field) => !copy.tables[table].some((row) => field in row)) : [];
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
try { out = keepPrivate(`restore-${new Date().toISOString().replace(/[:.]/g, '-')}.sql`, sql); } catch (error) { stop(error.message); }
const count = (table) => {
  const trashed = copy.tables[table].filter((row) => row.deleted_at).length;
  return `${copy.tables[table].length - trashed}, plus ${trashed} in Trash`;
};
console.log(`
Everything in this file can be restored. That doesn't prove the file has everyone in it.
Compare these with what the app shows:
  Made:    ${new Date(copy.exported_at).toLocaleString('en-US', { dateStyle: 'full', timeStyle: 'short' })}
  Clients: ${count('clients')}
  Leads:   ${count('leads')}

It is ready to load into a new, empty database. It has every client in it, so it is in a folder only you can open:
  ${out}
To load it:
  npm run real:load -- "${out}"
Delete it once you don't need it.`);
