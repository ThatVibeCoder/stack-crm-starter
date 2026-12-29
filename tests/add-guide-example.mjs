// Only for GitHub (.github/workflows/checks.yml): does what docs/changing-the-app.md tells an owner to do, with its exact example.
// Then `npm test` runs on that. An owner who follows the guide must always be able to publish, and publishing runs every test first.
import { readFileSync, writeFileSync } from 'node:fs';
import { ROOT } from '../scripts/lib.mjs';
import { OWN_CHANGES } from '../src/own-changes.js';

if (!process.env.GITHUB_ACTIONS) { console.error('Only for GitHub: it changes the files of the app it runs in.'); process.exit(1); }
if (OWN_CHANGES.length) { console.log('This app has changes of its own already, and the ordinary tests run on those.'); process.exit(0); }
const guide = readFileSync(`${ROOT}docs/changing-the-app.md`, 'utf8').replaceAll('\r', '');
const file = /`migrations\/(9\d{3}_\w+\.sql)`/.exec(guide)[1];
const sql = /```sql\n(.*?)```/s.exec(guide)[1];
const table = /CREATE TABLE (\w+)/.exec(sql)[1];
writeFileSync(`${ROOT}migrations/${file}`, sql);
const list = `${ROOT}src/own-changes.js`;
const put = (text, name, value) => {
  const start = `export const ${name} = [`;
  if (!text.includes(start)) throw new Error(`${name} isn't where it was in src/own-changes.js`);
  return text.replace(start, `${start}\n  '${value}',`);
};
writeFileSync(list, put(put(readFileSync(list, 'utf8'), 'OWN_CHANGES', file), 'OWN_TABLES', table));
console.log(`Added ${file}, with the table ${table}.`);
