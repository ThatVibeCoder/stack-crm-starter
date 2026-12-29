// TEST_DATABASE_URL=... npm run test:server
// The same-moment tests, on a real Postgres server. It needs a new, EMPTY database, and wipes what it made.
import { spawnSync } from 'node:child_process';
import { ROOT } from './lib.mjs';

if (!process.env.TEST_DATABASE_URL) {
  console.error('NOT CHECKED: put the address of a new, empty Postgres database in TEST_DATABASE_URL first. Never the practice or real one.');
  process.exit(1);
}
process.exit(spawnSync(process.execPath, ['--test', '--test-timeout=90000', 'tests/races.test.mjs'], { cwd: ROOT, stdio: 'inherit' }).status ?? 1);
