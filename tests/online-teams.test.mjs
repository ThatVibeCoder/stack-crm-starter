// Publishing, and the owner's own list of agent teams. Nothing here goes online.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { ROOT } from '../scripts/lib.mjs';
import { folder, log, online } from './online-app.mjs';

const teams = (...words) => spawnSync(process.execPath, ['scripts/teams.mjs', ...words], { cwd: folder, encoding: 'utf8' });
const publish = async () => {
  const { status, output } = await online(['practice', 'new-address']);
  assert.equal(status, 0, output);
  const ran = readFileSync(log, 'utf8').split('\n');
  return { output, deploy: ran.findLast((line) => line.startsWith('deploy ')), files: ran.findLast((line) => line.startsWith('files ')) };
};

test("a publish leaves the owner's own list out, until they choose to put it online, and says which", async () => {
  mkdirSync(join(folder, 'public'), { recursive:true });
  writeFileSync(join(folder, 'public', 'app.js'), '');
  writeFileSync(join(folder, 'public', 'agent-teams.json'), JSON.stringify({ departments: [{ name: 'Care', teams: [{ name: 'Desk', skills: [], members: [] }] }] }));
  const left = await publish();
  assert.equal(left.files, 'files app.js content-rules.js');
  assert.doesNotMatch(left.deploy, /TEAMS_FOR/);
  assert.match(left.output, /list is not included: it stays on this computer/);

  for (const words of [['online'], ['online', 'nobody'], ['online', 'a@example.com', 'b@example.com']]) assert.equal(teams(...words).status, 1, words.join(' '));
  assert.ok(!existsSync(join(folder, '.teams-online')));
  assert.match(teams('online', 'Olive@example.com').stdout, /no other business can/);
  const sent = await publish();
  assert.equal(sent.files, 'files agent-teams.json app.js content-rules.js');
  assert.match(sent.deploy, /--var TEAMS_FOR:olive@example\.com$/);
  assert.match(sent.output, /INCLUDED: your own agent teams list goes online with this publish \(1 department, 1 team/);

  assert.equal(teams('offline').status, 0);
  assert.equal((await publish()).files, 'files app.js content-rules.js');
});

test('sharing teams alone never publishes the automation list', async () => {
  const { publicFiles } = await import(pathToFileURL(join(folder, 'scripts', 'teams.mjs')));
  mkdirSync(join(folder, 'public'), { recursive: true });
  const file = join(folder, 'public', 'agent-teams.json');
  const jobs = [{ id: 'weekly' }];
  assert.equal(teams('online', 'olive@example.com').status, 0);
  for (const shareAutomations of [undefined, false, true]) {
    writeFileSync(file, JSON.stringify({ departments: [], automations: jobs, shareAutomations }));
    const files = publicFiles('practice');
    try {
      const output = JSON.parse(readFileSync(join(folder, files.words[1], 'agent-teams.json'), 'utf8'));
      assert.deepEqual(output.automations, shareAutomations ? jobs : undefined);
      assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).automations, jobs);
    } finally { files.tidy(); }
  }
});

test('the teams command works with just CRM jobs and keeps the example label when shared', async () => {
  const { publicFiles } = await import(pathToFileURL(join(folder, 'scripts', 'teams.mjs')));
  const examples = readFileSync(join(ROOT, 'public', 'agent-teams-example.json'), 'utf8');
  mkdirSync(join(folder, 'public'), { recursive: true });
  writeFileSync(join(folder, 'public', 'agent-teams-example.json'), examples);
  mkdirSync(join(folder, 'automations'));
  const jobs = [{ id: 'call', name: 'Call list', purpose: 'List calls', type: 'schedule', when: 'Monday', runner: 'Mac', team: 'Desk', check: 'Reports' }];
  assert.equal(teams('online', 'olive@example.com').status, 0);
  for (const shareOnline of [false, true]) {
    writeFileSync(join(folder, 'automations', 'index.json'), JSON.stringify({ jobs, shareOnline }));
    const ran = teams();
    assert.equal(ran.status, 0, ran.stderr);
    assert.match(ran.stdout, /example teams, 1 automation/);
    const local = JSON.parse(readFileSync(join(folder, 'public', 'agent-teams.json'), 'utf8'));
    assert.equal(local.example, true);
    assert.deepEqual(local.departments, JSON.parse(examples).departments);
    assert.deepEqual(local.automations, jobs);
    assert.ok(!existsSync(join(folder, '.teams-folder')));
    const files = publicFiles('practice');
    try {
      const file = join(folder, files.words[1], 'agent-teams.json');
      assert.equal(existsSync(file), shareOnline);
      if (shareOnline) assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { example: true, departments: local.departments, automations: jobs });
    } finally { files.tidy(); }
  }
});

test('the online choice shares the directory alone, even after a local file refresh', async () => {
  const { publicFiles } = await import(pathToFileURL(join(folder, 'scripts', 'teams.mjs')));
  const vault = join(folder, 'departments');
  const desk = join(vault, 'care', 'desk');
  mkdirSync(desk, { recursive: true });
  writeFileSync(join(desk, 'team.md'), '# Desk\n\nPrivate example text.');
  for (const choice of [['offline'], ['online', 'owner@example.com']]) {
    assert.equal(teams(...choice).status, 0);
    assert.equal(teams(vault).status, 0);
    assert.match(readFileSync(join(folder, '.local-database', 'agent-files.json'), 'utf8'), /Private example text/);
    for (const copy of ['practice', 'real']) {
      const assets = publicFiles(copy);
      try {
        const dir = join(folder, assets.words[1]);
        assert.equal(existsSync(join(dir, 'agent-teams.json')), choice[0] === 'online');
        for (const file of readdirSync(dir, { recursive: true })) {
          assert.doesNotMatch(file, /agent-files\.json/);
          assert.doesNotMatch(readFileSync(join(dir, file), 'utf8'), /Private example text/);
        }
      } finally { assets.tidy(); }
    }
  }
});
