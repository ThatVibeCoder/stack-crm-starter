// The Agent teams page, and the command that fills it from a departments folder.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { updateTeams } from '../scripts/teams.mjs';
import { PHONE, base, open, skip, startApp, stopApp } from './browser.mjs';

const folder = mkdtempSync(join(tmpdir(), 'teams-'));
const put = (path, text) => { mkdirSync(dirname(join(folder, path)), { recursive: true }); writeFileSync(join(folder, path), text); };
before(() => startApp());
after(async () => { await stopApp(); rmSync(folder, { recursive: true, force: true }); });

test('it reads departments, teams, members and skills, and only their names and descriptions', () => {
  put('departments/README.md', '# All of them');
  put('departments/client-care/help-desk/SKILL.md', '---\nname: help-desk\ndescription: "Answers \\"where is it?\\""\n---\n\n# Help Desk\n\nPRIVATE WORDS');
  put('departments/client-care/help-desk/greeter/greeter.md', '---\r\nname: greeter\r\ndescription: >\r\n  Says hello\r\n  first.\r\n---\r\nPRIVATE WORDS');
  put('departments/client-care/help-desk/greeter/skills/say-hi/SKILL.md', '---\nname: say-hi\ndescription: Says hi. Use for hello. Not for goodbye.\n---\n');
  put('departments/client-care/help-desk/flows/start.md', 'not a member');
  put('departments/client-care/help-desk/skills/shared/SKILL.md', 'no top part');
  put('departments/empty/nothing/note.txt', 'x');
  const to = { remembered: join(folder, 'remembered'), shown: join(folder, 'shown.json') };
  assert.equal(updateTeams(undefined, to), null, 'nothing happens until it is told where');
  assert.equal(updateTeams(join(folder, 'departments'), to), '1 department, 1 team, 1 member, 2 skills');
  const shown = readFileSync(to.shown, 'utf8');
  assert.deepEqual(JSON.parse(shown), { departments: [{ name: 'Client care', teams: [{ name: 'Help Desk', command: '/help-desk', about: 'Answers "where is it?"',
    skills: [{ name: 'shared', about: '' }], members: [{ name: 'Greeter', about: 'Says hello first.', skills: [{ name: 'say-hi', about: 'Says hi.' }] }] }] }] });
  assert.ok(!/PRIVATE|teams-/.test(shown), 'neither the rest of a page nor where the folder is');
  put('departments/client-care/help-desk/closer/closer.md', '# Closer');
  assert.match(updateTeams(undefined, to), /2 members/, 'it remembers the folder');
  assert.throws(() => updateTeams(join(folder, 'departments/empty'), to), /No agent teams found/);
  assert.throws(() => updateTeams(join(folder, 'gone'), to), /no folder/);
  assert.match(readFileSync(to.shown, 'utf8'), /Closer/, 'a wrong folder leaves the page as it was');
  assert.ok(existsSync(to.remembered));
});

test('everyone on the team can see the teams, pick a department and open one, also on a phone', { skip }, async () => {
  for (const [who, size] of [['owner'], ['staff', PHONE]]) {
    const page = await open(who, 'agents', size);
    const { departments } = await page.evaluate(() => fetch('/agent-teams.json').then((answer) => answer.json()));
    const teams = departments.flatMap((one) => one.teams);
    await page.getByRole('heading', { name: 'Agent teams' }).waitFor();
    assert.equal(await page.locator('.agent-team').count(), teams.length);
    const last = departments.at(-1);
    await page.getByRole('button', { name: `${last.name} ${last.teams.length}`, exact: true }).click();
    assert.equal(await page.locator('.agent-team').count(), last.teams.length);
    await page.locator('.agent-team summary').first().click();
    if (last.teams[0].members.length) await page.locator('.agent-team').first().getByRole('heading', { name: last.teams[0].members[0].name }).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual(page.errors, []);
  }
  assert.notEqual((await fetch(`${base}/agent-teams.json`, { redirect: 'manual' })).status, 200, 'not without signing in');
});
