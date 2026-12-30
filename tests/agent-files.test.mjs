import assert from 'node:assert/strict';
import { linkSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { ROOT } from '../scripts/lib.mjs';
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
  assert.match(readFileSync(join(ROOT, '.gitignore'), 'utf8'), /^\.local-database\/$/m);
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
  linkSync(put('second.md', 'Hard-linked words'), join(folder, desk, 'hard.md'));
  const hidden = put(desk + '.hidden.md', 'Hidden words');
  const hiddenDir = put('departments/.notes/reader/reader.md', '# Reader\n\nHidden words.');
  symlinkSync(dirname(dirname(hiddenDir)), join(folder, desk, 'alias'), 'junction');
  if (process.platform !== 'win32') {
    symlinkSync(hidden, join(folder, desk, 'visible.md'));
    symlinkSync(put(desk + 'password.md', 'Discard this'), join(folder, desk, 'manual.md'));
    symlinkSync(put(desk + 'private.txt', 'Discard this'), join(folder, desk, 'renamed.md'));
    symlinkSync(join(folder, desk, 'README.md'), join(folder, desk, 'safe.md'));
  }
  put(desk + 'large.md', 'Too large\n' + 'a '.repeat(66000));
  put(desk + 'binary.md', 'Binary\0');
  const suspicious = ['password: ', 'API_KEY=', 'Bearer ', 'token: ', 'sk-' + 'x'.repeat(20), 'ghp_' + 'x'.repeat(24), '-----' + 'BEGIN RSA PRIVATE KEY'];
  suspicious.forEach((line, i) => put(desk + 'sample' + i + '.md', line + 'Discard this'));
  put(desk + 'guide/skills/no/SKILL.md', '---\ndescription: Discard this\n---\nsecret: invalid');
  refresh();
  for (const path of [files, shown]) assert.doesNotMatch(readFileSync(path, 'utf8'), /Discard this|Outside words|Hard-linked words|Hidden words|Too large|Binary/);
  assert.doesNotMatch(notes.join(' '), /Discard this/);
  assert.match(notes.join(' '), /outside the folder/);
  const included = JSON.parse(readFileSync(files, 'utf8'))[0].files[0];
  assert.deepEqual(included.map((file) => file.path), [desk + 'team.md', desk + 'README.md', ...(process.platform === 'win32' ? [] : [desk + 'safe.md'])]);
});

test('a reminder about credentials does not remove a safe workflow from the directory', () => {
  const options = { shown: join(folder, 'notes.json'), files: join(folder, 'notes-files.json'), remembered: join(folder, 'notes-folder'), say() {} };
  put('notes/support/guide/team.md', '# Guide\n\nAsk the owner to enter their API key.\n\nThe key is good lighting.\n\n## Workflow: Help\n### Begin\n1. **Guide** Start setup.');
  put('notes/support/guide/reader/reader.md', '# Reader\n\nLook up the API key first.');
  updateTeams(join(folder, 'notes'), options);
  const [team] = JSON.parse(readFileSync(options.shown, 'utf8')).departments[0].teams;
  assert.equal(team.workflows[0].nodes[0].detail, 'Start setup.');
  assert.doesNotMatch(readFileSync(options.shown, 'utf8'), /API key/);
  assert.deepEqual(JSON.parse(readFileSync(options.files, 'utf8'))[0].files, [[], []]);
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

test('Files opens Markdown as text, follows only web links, copies the raw file and switches skills', { skip }, async () => {
  const page = await open('owner', 'history', PHONE);
  assert.deepEqual(await page.evaluate(async () => {
    const { colorOf } = await import('/flow.js');
    return ['amber', 'sky', '#123456'].map((name) => colorOf(name, 1));
  }), ['var(--amber)', 'var(--blue)', 'var(--purple)']);
  await page.route('**/agent-teams.json', (route) => route.fulfill({ json: JSON.parse(readFileSync(shown, 'utf8')) }));
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: { writeText: (text) => { window.copied = text; } } }));
  await page.goto(base + '/#agents/care-desk');
  await page.getByRole('tab', { name: 'How it works' }).press('ArrowLeft');
  const source = page.locator('.file-source');
  assert.equal(await source.textContent(), raw);
  assert.match(await page.locator('.file-cards time').first().innerText(), /Updated/);
  assert.equal(await page.locator('.file-preview li').count(), 2);
  assert.deepEqual(await page.locator('.file-preview a').evaluateAll((links) => links.map((a) => a.protocol)), ['http:', 'https:']);
  assert.equal(await page.locator('.team-files img, .team-files script, .team-files iframe, .team-files textarea, .team-files [contenteditable]').count(), 0);
  assert.match(await page.locator('.file-preview').innerText(), /<img src=x>/);
  await page.getByRole('button', { name: 'Copy', exact: true }).click();
  assert.equal(await page.evaluate(() => window.copied), raw);
  await page.locator('.file-cards button').filter({ hasText: 'README.md' }).click();
  assert.equal(await source.textContent(), '# Notes');
  await page.getByRole('button', { name: 'hello', exact: true }).click();
  assert.match(await source.textContent(), /Private greeting/);
  assert.equal(await page.locator('.file-cards [aria-pressed=true] code').textContent(), 'hello/SKILL.md');
  assert.equal(await page.locator('.file-picker [aria-pressed=true]').textContent(), 'Guide');
  assert.equal(await page.locator('.file-facts code').textContent(), desk + 'guide/skills/hello/SKILL.md');
  await page.locator('.file-picker button').first().click();
  assert.equal(await source.textContent(), raw);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.deepEqual(page.errors, []);
});

test('online Files explains where to go without asking for local text, even with example teams', { skip }, async () => {
  const page = await open('owner', 'history');
  let requests = 0;
  await page.route('**/api/agent-files', (route) => { requests++; return route.abort(); });
  await page.route('**/api/me', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ json: { ...await response.json(), copy: 'practice' } });
  });
  await page.route('**/agent-teams.json', (route) => route.fulfill({ status: 404 }));
  await page.reload();
  await page.locator('h1').waitFor();
  await page.goto(base + '/#agents/marketing-content-team');
  await page.getByRole('tab', { name: 'Files' }).click();
  await page.getByText('Files stay on the owner’s computer').waitFor();
  assert.equal(requests, 0);
  assert.equal(await page.locator('.file-source').count(), 0);
  assert.deepEqual(page.errors, []);
});

test('every example team, member and skill has a short file, also with local jobs', { skip }, async () => {
  const page = await open('owner', 'history');
  const { departments } = await page.evaluate(() => fetch('/agent-teams-example.json').then((r) => r.json()));
  await page.route('**/agent-teams.json', (route) => route.fulfill({ json: { example: true, departments, automations: [] } }));
  await page.goto(base + '/#agents');
  await page.locator('.team-link').first().click();
  for (const [i, team] of departments.flatMap((dept) => dept.teams).entries()) {
    if (i) await page.getByRole('link', { name: 'Next team' }).click();
    await page.getByRole('heading', { level: 1, name: team.name }).waitFor();
    await page.getByRole('tab', { name: 'Files' }).click();
    for (const [j, one] of [team, ...team.members].entries()) {
      await page.locator('.file-picker button').nth(j).click();
      assert.equal(await page.locator('.file-preview h2').first().textContent(), one.name);
      for (const skill of one.skills) {
        await page.getByRole('button', { name: skill.name, exact: true }).click();
        assert.equal(await page.locator('.file-title code').textContent(), skill.name + '/SKILL.md');
      }
    }
  }
  assert.deepEqual(page.errors, []);
});
