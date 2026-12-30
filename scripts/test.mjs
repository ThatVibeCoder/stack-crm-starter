// `npm test`: builds the app exactly as it would be published, then runs every test at once.
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, rmSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { ROOT, WRANGLER, cleanEnv } from './lib.mjs';

rmSync(`${ROOT}.tmp`, { recursive: true, force: true });
const build = (folder, ...args) => new Promise((resolve, reject) => {
  const child = spawn(process.execPath, [WRANGLER, 'deploy', ...args, '--dry-run', '--outdir', `.tmp/${folder}`], { cwd: ROOT, env: cleanEnv() });
  let output = '';
  child.stdout.on('data', (d) => { output += d; });
  child.stderr.on('data', (d) => { output += d; });
  child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(output))));
});
await Promise.all([build('practice', '--env', 'practice'), build('real', '--env', 'real'), build('local', 'src/local.js', '--env', '')]);

const files = readdirSync(`${ROOT}tests`).filter((name) => name.endsWith('.test.mjs')).map((name) => `tests/${name}`);
// On Node 22 the 90 seconds is for a whole file, and on newer ones for each test. Each file opens its own app and browser,
// so a small computer runs two at once: more than that and they slow each other down. Split a file that takes over 45 seconds.
const together = availableParallelism() <= 4 ? ['--test-concurrency=2'] : [];
const run = (list, extra) => spawnSync(process.execPath, ['--test', '--test-timeout=90000', ...extra,
  '--test-reporter=spec', '--test-reporter-destination=stdout',
  '--test-reporter=./scripts/failed-files.mjs', '--test-reporter-destination=.tmp/failed-files', ...list], { cwd: ROOT, env: cleanEnv(), stdio: 'inherit' }).status ?? 1;
let status = run(files, together);
// A busy computer can make a test miss its time. Run only the files that failed again, one at a time: a real problem fails again.
// GitHub doesn't get a second try, so a shaky test still shows up there.
const failed = [...new Set(readFileSync(`${ROOT}.tmp/failed-files`, 'utf8').split('\n').filter(Boolean))];
if (status && !process.env.CI && failed.length && failed.length <= 5 && failed.every((name) => files.includes(name))) {
  console.log(`\nTrying again, one at a time: ${failed.join(', ')}\n`);
  status = run(failed, ['--test-concurrency=1']);
  console.log(status ? '\nStill failing, so this is a real problem to fix.'
    : `\nEverything passed. ${failed.join(', ')} needed a second try, which usually means the computer was busy. If it keeps happening, look into it.`);
}
process.exit(status);
