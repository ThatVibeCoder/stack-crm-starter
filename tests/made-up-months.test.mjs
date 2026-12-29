// The made-up monthly work that npm start adds: the same five situations whatever day someone first opens the app.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ROOT } from '../scripts/lib.mjs';
import { startDatabase } from '../scripts/local-database.mjs';
import { addMadeUpMonths } from '../scripts/made-up-months.mjs';
import { migrate } from '../scripts/migrate.mjs';
import { openData } from '../src/data.js';

for (const today of ['2026-12-28', '2027-03-01', '2027-03-31', '2028-02-29', '2027-07-15']) {
  test(`opened for the first time on ${today}`, async () => {
    const { db, close } = await startDatabase();
    try {
      await migrate(db, 'local');
      await db.query(readFileSync(`${ROOT}scripts/made-up-data.sql`, 'utf8'));
      await addMadeUpMonths(db, 'local', today);
      const { clients, to_open: toOpen } = await (await openData(db, 'sam@example.com', 'local', { today })).listMonths();
      assert.deepEqual(clients.map(({ name, state, leftovers, month }) => [name, state, leftovers.length, month.is_last]), [
        ['Ada Lark', 'behind', 1, false], ['Dev Hart', 'on pace', 0, true], ['Ben Moss', 'on pace', 0, false], ['Faye Lund', 'all done', 0, false], ['Cleo Park', 'paused', 0, false]]);
      assert.equal(toOpen, 0);
      const { rows } = await db.query("SELECT (SELECT count(*)::int FROM tasks WHERE done_on > $1) AS ahead, (SELECT count(*)::int FROM months WHERE kind = 'not recorded') AS gaps, (SELECT count(*)::int FROM activity) AS history", [today]);
      assert.deepEqual(rows, [{ ahead: 0, gaps: 0, history: 0 }]);
    } finally { await close(); }
  });
}
