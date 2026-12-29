// Publishing, when what was typed isn't quite the command: a wrong spelling, or a setting npm keeps to itself.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { folder, log, online } from './online-app.mjs';

test('once told the database is a new one, no later publish can quietly stay on the old one', async () => {
  const noAddress = { PRACTICE_DATABASE_URL: '' };
  const checked = async () => { assert.equal((await online(['practice', 'deploy'])).status, 0); assert.equal((await online(['practice', 'deploy'], noAddress)).status, 0); };
  const nextOneAsks = async (why) => { rmSync(log, { force: true }); const { status, output, commands } = await online(['practice', 'deploy'], noAddress); assert.equal(status, 1, why); assert.match(output, /Paste the practice database's address/, why); assert.ok(!commands.includes('deploy'), why); };

  await checked();
  const cutOff = await online(['practice', 'new-address'], { FAIL: 'login' }); // stopped at the sign-in
  assert.equal(cutOff.status, 1);
  await nextOneAsks('cut off at the sign-in');
  await checked();
  assert.equal((await online(['practice', 'new-address'], { CLAUDECODE: '1' })).status, 1);
  await nextOneAsks('refused before it began');
  await checked();
  rmSync(log);
  const moved = await online(['practice', 'new-address']);
  assert.equal(moved.status, 0, moved.output);
  assert.match(readFileSync(log, 'utf8'), /^secret put DATABASE_URL/m);

  // Any other spelling stops, and says the one that works. npm keeps a flag it doesn't know as a setting, and doesn't pass it on.
  for (const [words, env] of [[['new-address']], [['newaddress']], [['--new-address']], [['anything']], ...['new_address', 'newaddress', 'new_adress', 'address', 'move'].map((name) => [[], { [`npm_config_${name}`]: 'true' }])]) {
    await checked();
    rmSync(log);
    const { status, output } = await online(['practice', 'deploy', ...words], { ...noAddress, ...env });
    assert.equal(status, 1, String(words));
    assert.match(output, /npm run practice:new-address/, String(words));
    assert.ok(!existsSync(log), 'Cloudflare was never asked');
    await nextOneAsks(`after ${words}`);
  }
});

test('npm\'s own settings don\'t stop a publish, and an address typed as one is never shown', { skip: !process.env.npm_execpath && 'needs npm\'s own list, so run it with npm test' }, async () => {
  const usual = await online(['practice', 'deploy'], { npm_config_cache: '/x', npm_config_registry: 'https://registry.example.com', npm_config_user_agent: 'npm', npm_config_node_gyp: '/x', npm_config_loglevel: 'silent' });
  assert.equal(usual.status, 0, usual.output);
  const typed = await online(['practice', 'deploy'], { npm_config_address: 'postgresql://me:secret-word@db.example.com/x' });
  assert.equal(typed.status, 1);
  assert.match(typed.output, /Never put a database address in a command/);
  assert.doesNotMatch(typed.output, /secret-word/);
});

test('a setting that sounds like nothing really happens stops everything, unless it is always on', async () => {
  const none = { npm_config_userconfig: join(folder, 'no-such-file'), npm_config_globalconfig: join(folder, 'no-such-file') };
  for (const job of ['deploy', 'new-address', 'db']) {
    for (const name of ['dry_run', 'offline', 'package_lock_only', 'ignore_scripts', 'force']) {
      const { status, output } = await online(['practice', job], { ...none, [`npm_config_${name}`]: 'true' });
      assert.equal(status, 1, `${job} ${name}`);
      assert.match(output, /would still do everything for real.*nothing was changed/, `${job} ${name}`);
    }
    // After -- npm passes it on.
    const { status, output } = await online(['practice', job, '--dry-run'], none);
    assert.deepEqual([status, /a word after that command that it doesn't know/.test(output)], [1, true], output);
  }
  // npm takes them in capitals too, and doesn't change them.
  for (const name of ['NPM_CONFIG_DRY_RUN', 'Npm_Config_Dry_Run', 'NPM_CONFIG_OFFLINE', 'NPM_CONFIG_PACKAGE_LOCK_ONLY', 'NPM_CONFIG_IGNORE_SCRIPTS', 'NPM_CONFIG_FORCE']) {
    const { status, output } = await online(['practice', 'deploy'], { ...none, [name]: 'true' });
    assert.deepEqual([status, /would still do everything for real.*nothing was changed/.test(output)], [1, true], `${name}: ${output}`);
  }
  assert.ok(!existsSync(log), 'Cloudflare was never asked');
  // Some people keep ignore-scripts on for safety. It didn't come from this command. A dry run always stops.
  const file = join(folder, 'npmrc');
  writeFileSync(file, 'fund=false\nignore-scripts=true\ndry-run=true\n');
  const always = { ...none, npm_config_userconfig: file, npm_config_ignore_scripts: 'true' };
  const fine = await online(['practice', 'deploy'], always);
  assert.equal(fine.status, 0, fine.output);
  assert.equal((await online(['practice', 'deploy'], { ...always, npm_config_dry_run: 'true' })).status, 1);
  assert.equal((await online(['practice', 'deploy'], { ...none, npm_config_dry_run: 'false', npm_config_force: '' })).status, 0, 'switched off');
});
