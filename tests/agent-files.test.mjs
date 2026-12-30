import assert from 'node:assert/strict';
import { linkSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { updateTeams } from '../scripts/teams.mjs';
import { api, base, folder, open, PHONE, skip, startApp, stopApp } from './browser.mjs';

const put = (name, text) => {
  const path = join(folder, name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
};
const vault = join(folder, 'departments');
const desk = 'departments/care/desk/';
const files = join(folder, 'agent-files.json');
const shown = join(folder, 'shown.json');
const notes = [];
const refresh = () => updateTeams(vault, { files, shown, remembered: join(folder, 'remembered'), say: (line) => notes.push(line) });
const raw = '# Desk\n\nPrivate example text.\n\n- **First**\n- `Second`\n\n<img src=x> <script>stop()</script>\n[Bad](javascript:stop) [No](data:text/html,hi) [Local](/api/me) [One](http://example.test) [Two](https://example.test)';
before(async () => {
  put(desk + 'team.md', raw);
  put(desk + 'README.md', '# Notes');
  put(desk + 'guide/guide.md', '# Guide\n\nGreets guests.');
  put(desk + 'guide/skills/hello/SKILL.md', '# Hello\n\nPrivate greeting.');
  refresh();
  await startApp();
});
after(stopApp);

test('only the local owner gets file text and relative paths, separate from the list and full copy', { skip }, async () => {
  const get = (who) => fetch(base + '/api/agent-files', { headers: { cookie: 'made_up_login=' + who } });
  for (const who of ['', 'stranger', 'staff']) assert.notEqual((await get(who)).status, 200);
  const owner = await get('owner');
  assert.match(owner.headers.get('cache-control'), /no-store/);
  const data = await owner.json();
  assert.deepEqual(data, JSON.parse(readFileSync(files, 'utf8')));
  const [team, guide] = data[0].files;
  assert.deepEqual(team.map((one) => one.path), [desk + 'team.md', desk + 'README.md']);
  assert.equal(team[0].text, raw);
  assert.equal(team[0].updated, statSync(join(folder, team[0].path)).mtimeMs);
  assert.equal(guide[1].skill, 'hello');
  assert.equal(guide[1].path, desk + 'guide/skills/hello/SKILL.md');
  assert.doesNotMatch(readFileSync(shown, 'utf8'), /Private|team\.md|SKILL\.md/);
  const page = await open('owner', 'history');
  const copy = await api(page, 'POST', '/export', {});
  assert.ok(copy.tables.clients.length);
  assert.doesNotMatch(JSON.stringify(copy), /Private example text|Private greeting|agent-files/);
});

test('outside links, hard links, hidden pages, binary and oversized files and possible secrets stay out', () => {
  const other = put('elsewhere/SKILL.md', 'Outside words');
  symlinkSync(dirname(other), join(folder, desk, 'skills'), 'junction');
  if (process.platform !== 'win32') symlinkSync(other, join(folder, desk, 'away.md'));
  linkSync(other, join(folder, desk, 'hard.md'));
  put(desk + '.hidden.md', 'Hidden words');
  put(desk + 'large.md', 'Too large\n' + 'a '.repeat(66000));
  put(desk + 'binary.md', 'Binary\0');
  const suspicious = ['password: ', 'API_KEY=', 'Bearer ', 'token: ', 'sk-' + 'x'.repeat(20), 'ghp_' + 'x'.repeat(24), '-----' + 'BEGIN RSA PRIVATE KEY'];
  suspicious.forEach((line, i) => put(desk + 'sample' + i + '.md', line + 'Discard this'));
  put(desk + 'guide/skills/no/SKILL.md', '---\ndescription: Discard this\n---\nsecret: invalid');
  refresh();
  for (const path of [files, shown]) assert.doesNotMatch(readFileSync(path, 'utf8'), /Discard this|Outside words|Hidden words|Too large|Binary/);
  assert.doesNotMatch(notes.join(' '), /Discard this/);
  assert.match(notes.join(' '), /outside the folder/);
  assert.equal(JSON.parse(readFileSync(files, 'utf8'))[0].files[0].length, 2);
});

test('one folder and the whole library both have limits, and a refresh clears old words', () => {
  const options = { shown: join(folder, 'big.json'), files: join(folder, 'big-files.json'), remembered: join(folder, 'big-folder'), say() {} };
  for (const name of ['one', 'two']) {
    put('big/care/' + name + '/team.md', '# Team');
    for (let i = 0; i < 70; i++) put('big/care/' + name + '/' + i + '.md', name === 'one' ? 'Small' : 'word '.repeat(25000));
  }
  updateTeams(join(folder, 'big'), options);
  const [a, b] = JSON.parse(readFileSync(options.files, 'utf8'));
  assert.equal(a.files[0].length, 64);
  assert.ok(b.files[0].length > 1 && b.files[0].length < 64);
  assert.ok(statSync(options.files).size < 4.1 * 1024 * 1024);
  updateTeams(vault, options);
  assert.doesNotMatch(readFileSync(options.files, 'utf8'), /Small/);
  writeFileSync(options.remembered, join(folder, 'gone'));
  assert.throws(() => updateTeams(undefined, options), /cleared/);
  assert.deepEqual(JSON.parse(readFileSync(options.files, 'utf8')), []);
});

test('published apps have no file reader, even with a shared list', async () => {
  const { openApp, token } = await import('./helpers.mjs');
  for (const folder of ['practice', 'real']) {
    const app = await openApp({ folder, vars: { COPY: folder, TEAMS_FOR: 'olive@example.com' } });
    try {
      const headers = { 'cf-access-jwt-assertion': await token('olive@example.com') };
      assert.equal((await app.raw('/agent-teams.json', { headers })).status, 200);
      assert.equal((await app.raw('/api/agent-files', { headers })).status, 404);
    } finally { await app.close(); }
  }
});
