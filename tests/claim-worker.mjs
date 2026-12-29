// Used by start-folder.test.mjs. Several of these at once fight over one folder: `node claim-worker.mjs folder wins`.
// Each winner puts up a flag that must not be up already, waits a moment, and leaves, as after a crash.
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { claimFolder } from '../scripts/one-at-a-time.mjs';

const [, , folder, wins] = process.argv;
const flag = join(folder, 'flag');
for (let won = 0; won < Number(wins);) {
  const { letGo } = await claimFolder(folder);
  if (!letGo) continue;
  writeFileSync(flag, '', { flag: 'wx' }); // fails if another one is in here too
  await new Promise((resolve) => setTimeout(resolve, 3));
  rmSync(flag);
  letGo();
  won++;
}
