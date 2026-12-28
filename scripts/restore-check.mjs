// npm run restore-check -- path/to/client-board-export.json
// Loads a full copy into a brand new empty database on this computer and checks that every row
// came back the same. Also writes a .sql file that can be loaded into an empty database online.
import { deepStrictEqual } from 'node:assert';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { ROOT, loadMigrations, loadSql } from './lib.mjs';

const TABLES = ['accounts', 'team', 'clients', 'leads', 'activity']; // in the order they depend on each other
const file = process.argv[2];
if (!file) { console.error('Say which file: npm run restore-check -- path/to/file.json'); process.exit(1); }
const copy = JSON.parse(readFileSync(file, 'utf8'));
if (copy.format !== 'client-board-export-1') { console.error('That file is not a full copy from this app.'); process.exit(1); }

const quote = (value) => (value === null ? 'NULL' : typeof value === 'number' ? String(value) : `'${String(value).replaceAll("'", "''")}'`);
const lines = TABLES.flatMap((table) => copy.tables[table].map((row) => {
  const columns = Object.keys(row);
  if (!columns.every((name) => /^[a-z_]+$/.test(name))) throw new Error(`Strange column name in ${table}.`);
  return `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map((name) => quote(row[name])).join(', ')});`;
}));
const sql = `${lines.join('\n')}\n`;

const mf = new Miniflare(convertV4MiniflareOptions({ modules: true, script: 'export default { fetch: () => new Response() }', d1Databases: ['DB'], compatibilityDate: '2026-12-01' }));
let failed = false;
try {
  const db = await mf.getD1Database('DB');
  await loadMigrations(db);
  await loadSql(db, sql);
  for (const table of TABLES) {
    const { results } = await db.prepare(`SELECT * FROM ${table} ORDER BY id`).all();
    let same = results.length === copy.counts[table];
    try { deepStrictEqual(results, copy.tables[table]); } catch { same = false; }
    failed ||= !same;
    console.log(`${same ? 'OK  ' : 'BAD '} ${table}: ${copy.counts[table]} in the file, ${results.length} restored`);
  }
} finally { await mf.dispose(); }
if (failed) { console.error('The restore does not match the file.'); process.exit(1); }

const folder = process.env.CLIENT_BOARD_BACKUPS ?? `${ROOT}backups`;
mkdirSync(folder, { recursive: true });
const out = `${folder}/restore-${new Date().toISOString().replace(/[:.]/g, '-')}.sql`;
writeFileSync(out, sql);
console.log(`Every row matches. Ready to load into an empty database: ${out}`);
