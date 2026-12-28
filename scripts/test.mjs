// `npm test`: builds the app exactly as it would be published, then runs every test at once.
import { spawn, spawnSync } from 'node:child_process';
import { readdirSync, rmSync } from 'node:fs';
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
const { status } = spawnSync(process.execPath, ['--test', '--test-timeout=90000', ...files], { cwd: ROOT, env: cleanEnv(), stdio: 'inherit' });
process.exit(status ?? 1);
