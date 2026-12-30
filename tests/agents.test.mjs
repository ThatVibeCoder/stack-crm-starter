// The Agent teams page, and the command that fills it from a departments folder.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { ROOT } from '../scripts/lib.mjs';
import { about, checkFlow, readTeams, updateTeams } from '../scripts/teams.mjs';
import { PHONE, api, base, open, skip, startApp, stopApp } from './browser.mjs';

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
  const to = { remembered: join(folder, 'remembered'), shown: join(folder, 'shown.json'), say: () => {} };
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

test('a starter vault gives the team command, purpose and each member’s actual job', () => {
  put('starter/it-systems/README.md', '# IT / Systems');
  const team = 'starter/it-systems/help';
  put(team + '/team.md', '---\nname: Help Team\ncommand: /ask-help\npurpose: "Helps with setup."\n---\n# Help Team\n\nPrivate.');
  put(team + '/guide/guide.md', '# Guide\n\n**Status:** live\n**Team:** Help Team\n\nEach skill names the files it reads. Read those first.\n\nExplains setup. Private.');
  put(team + '/guide/skills/start/SKILL.md', '---\nname: start\ndescription: Starts setup.\n---');
  put(team + '/writer/writer.md', '# Writer\n\nWrites guides.');
  put(team + '/writer/NOT-READY.md', 'Private.');
  const [dept] = readTeams(join(folder, 'starter'));
  assert.equal(dept.name, 'IT Systems');
  assert.deepEqual(dept.teams, [{ name: 'Help Team', command: '/ask-help', about: 'Helps with setup.', skills: [], members: [
    { name: 'Guide', about: 'Explains setup.', skills: [{ name: 'start', about: 'Starts setup.' }] },
    { name: 'Writer', about: 'Not ready yet. Writes guides.', skills: [] },
  ] }]);
});

test('vault pages keep link words and leave comments, paths and addresses out of the saved list', () => {
  const dir = 'clean/care/desk';
  const to = { remembered: join(folder, 'clean-folder'), shown: join(folder, 'clean.json') };
  put('clean/care/README.md', '# [Care](PRIVATE) <!-- PRIVATE -->');
  put(dir + '/team.md', [
    '---', 'purpose: Answer [questions](PRIVATE) <!-- PRIVATE --> for help@example.test', 'command: /desk', '---',
    '# [Desk](PRIVATE)', '<!--', '## Workflow: PRIVATE', '### PRIVATE', '1. **PRIVATE** hidden.', '-->',
    '## Workflow: [Welcome](PRIVATE)', '### [Start](PRIVATE)', '1. **[Guide](PRIVATE)** · [check](PRIVATE) · Read [notes](folder/PRIVATE(1).md). <!-- PRIVATE -->',
    '<!-- PRIVATE', '2. **PRIVATE** hidden. -->', '3. **Guide** See ~/PRIVATE/file and C:\\PRIVATE\\file or ../PRIVATE/file',
    '4. **Guide** Check /PRIVATE/file with help@example.test and notes/PRIVATE.md or "notes/PRIVATE draft.md".',
  ].join('\n'));
  put(dir + '/guide/guide.md', '# Guide <!-- PRIVATE -->\n\nReads [notes](PRIVATE) for help@example.test today.');
  put(dir + '/guide/skills/read/SKILL.md', '---\nname: [read](PRIVATE)\ndescription: Reads <!-- PRIVATE --> [files](PRIVATE) in ./PRIVATE/file\n---');
  put('clean/care/other/flow.json', JSON.stringify({ ...flow(), nodes: [{ ...flow().nodes[0], detail: 'Read [notes](PRIVATE) <!-- PRIVATE -->' }, flow().nodes[1]] }));
  updateTeams(join(folder, 'clean'), to);
  const saved = readFileSync(to.shown, 'utf8');
  assert.doesNotMatch(saved, /PRIVATE|@|<!--/);
  const [dept] = JSON.parse(saved).departments;
  const [desk, other] = dept.teams;
  assert.deepEqual([dept.name, desk.name, desk.command, desk.about], ['Care', 'Desk', '/desk', 'Answer questions for']);
  assert.deepEqual(desk.members[0].skills, [{ name: 'read', about: 'Reads files in a file' }]);
  assert.equal(desk.members[0].about, 'Reads notes for today.');
  const [steps] = desk.workflows;
  assert.deepEqual([steps.name, steps.phases[0].label, steps.nodes[0].label, steps.nodes[0].detail], ['Welcome', 'Start', 'check', 'Read notes.']);
  assert.equal(steps.nodes.length, 3);
  assert.equal(other.flow.nodes[0].detail, 'Read notes');
});

const everyday = '24/7, and/or, $500/month, A/B test, SEO/AEO, Facebook/Instagram/TikTok, blogs/posts/emails, America/New_York, /website-team, 12/29/2026, w/o.';
test('everyday words with a slash stay when paths to files come out', () => {
  const purpose = (words) => about('---\nname: x\npurpose: ' + words + '\n---\n# X\n').purpose;
  assert.equal(purpose(everyday), everyday);
  for (const path of ['/example/PRIVATE/My Client Files/notes.md', '"C:\\Example\\PRIVATE\\My Files\\x"', 'departments/PRIVATE/intake', 'clients/PRIVATE/'])
    assert.equal(purpose('Read ' + path + ', then check 24/7.'), 'Read a file, then check 24/7.');
  assert.equal(purpose('Read /example/My Files/Call Notes.md and/or email.'), 'Read a file and/or email.');
  assert.equal(purpose('Check C:\\Example\\My Files\\x.md and 24/7.'), 'Check a file and 24/7.');
  assert.equal(purpose('Check C:\\Example\\My Files\\x and more. Available 24/7.'), 'Check a file');
  assert.equal(purpose('Read ~/Acme Dental Group\n  then check 24/7.'), 'Read a file then check 24/7.');
  assert.equal(purpose('Reads clients/jane-doe.md, then /Users/jane/notes.txt.'), 'Reads a file, then a file.');
  assert.equal(purpose('Opens https://example.test/private?key=1 first.'), 'Opens a link first.');
});

test('a folder with spaces at the end of an absolute path stays out of the generated list', () => {
  const to = { remembered: join(folder, 'absolute-folder'), shown: join(folder, 'absolute.json') };
  const paths = ['/Users/example/', '/home/example/', '/Volumes/My Files/', '~/', 'C:\\Example\\', '/tmp/', '/private/tmp/']
    .flatMap((path) => ['Acme Dental Group', 'Acme.Co Dental Group', 'Acme Inc. Dental Group'].map((name) => path + name));
  const steps = paths.map((path, i) => (i + 1) + '. **Guide** Read ' + path + ' for details. Next step.');
  put('absolute/care/desk/team.md', ['---', 'purpose: Read ~/Acme Dental Group', '---', '# Desk', '## Workflow: Read', '### Start', ...steps].join('\n'));
  updateTeams(join(folder, 'absolute'), to);
  const saved = readFileSync(to.shown, 'utf8');
  assert.doesNotMatch(saved, /Acme|Dental|Group/);
  const [desk] = JSON.parse(saved).departments[0].teams;
  assert.equal(desk.about, 'Read a file');
  assert.deepEqual(desk.workflows[0].nodes.map((one) => one.detail), paths.map(() => 'Read a file'));
});

test('paths can start in the vault or in departments, even without a file ending', () => {
  put('vault/accounts/PRIVATE/intake', 'PRIVATE');
  put('vault/departments/care/desk/team.md', [
    '---', 'purpose: Read accounts/PRIVATE/intake and care/desk/helper.', '---', '# Desk',
    '## Workflow: Start', '### Welcome', '1. **Guide** Check accounts/PRIVATE first.',
  ].join('\n'));
  put('vault/departments/care/desk/helper/helper.md', '# Helper\n\nReads care/desk and ' + everyday);
  const [dept] = readTeams(join(folder, 'vault/departments'));
  const [team] = dept.teams;
  assert.equal(team.about, 'Read a file and a file.');
  assert.equal(team.workflows[0].nodes[0].detail, 'Check a file first.');
  assert.equal(team.members[0].about, 'Reads a file and ' + everyday);
  assert.doesNotMatch(JSON.stringify(dept), /PRIVATE/);
});

test('a half-written step on refresh only skips that line and reports its original location', () => {
  const notes = [];
  const to = { remembered: join(folder, 'partial-folder'), shown: join(folder, 'partial.json'), say: (line) => notes.push(line) };
  const file = 'partial/care/desk/team.md';
  put(file, '# Desk');
  put('partial/care/other/team.md', '# Other');
  updateTeams(join(folder, 'partial'), to);
  put(file, '# Desk\n## Workflow: Read\n### Begin\n1. **Guide** Start.\n<!--\nnotes\n-->\n2. **Guide** ·   · Review.\n3. **  ** Check.\n4. **Guide** · check ·\n5. **Guide** Finish.');
  updateTeams(undefined, to);
  const [desk, other] = JSON.parse(readFileSync(to.shown, 'utf8')).departments[0].teams;
  assert.equal(other.name, 'Other');
  assert.deepEqual(desk.workflows[0].nodes.map((one) => one.detail), ['Start.', 'Finish.']);
  assert.deepEqual(desk.workflows[0].edges, []);
  assert.deepEqual(notes, [8, 9, 10].map((line) => 'Not shown: care/desk/team.md. Could not read workflow step on line ' + line + '.'));
});

test('team.md draws each workflow, skips unreadable steps and respects an explicit flow', { skip }, async () => {
  const dir = 'workflows/sales/desk';
  put(dir + '/team.md', '# Desk\n## Workflow: Welcome\n### Plan\n1. **Guide** · greet · Says hello. [you approve]\n2. broken\n### Finish\n3. **Guide** writes the note.\n## Workflow: Review\n### Check\n1. **Reader** · check · Checks notes.\n## Memory\n2. **Guide** private.');
  const warnings = [];
  const departments = readTeams(join(folder, 'workflows'), (line) => warnings.push(line));
  const [first, second] = departments[0].teams[0].workflows;
  assert.deepEqual(first.phases.map((p) => p.label), ['Plan', 'Finish']);
  assert.deepEqual(first.nodes.map((n) => [n.label, n.sub, n.badge]), [['greet', 'Guide', 'you'], ['Guide', undefined, undefined]]);
  assert.equal(first.edges.length, 0);
  assert.equal(second.nodes.length, 1);
  assert.match(warnings.join(' '), /line 5/);
  put(dir + '/flow.json', JSON.stringify(flow()));
  assert.equal(readTeams(join(folder, 'workflows'))[0].teams[0].workflows, undefined);
  const page = await open('owner', 'history', PHONE);
  await page.route('**/agent-teams.json', (route) => route.fulfill({ json: { departments } }));
  await page.goto(base + '/#agents/sales-desk');
  await page.locator('.flow-badge').waitFor();
  await page.getByLabel('Workflow', { exact: true }).selectOption({ label: 'Review' });
  await page.getByText('Reader', { exact: true }).waitFor();
  assert.equal(await page.locator('.flow-badge').count(), 0);
  assert.deepEqual(page.errors, []);
});

const flow = () => ({
  phases: [{ id: 'plan', label: 'Plan', color: 'sky' }, { id: 'do', label: 'Do' }],
  nodes: [{ id: 'one', phase: 'plan', label: 'First', detail: 'Read me' }, { id: 'two', phase: 'do', label: 'Second', badge: 'you' }],
  edges: [{ from: 'one', to: 'two', label: 'ready' }, { from: 'two', to: 'plan', dashed: true }],
});

test("a team's flow.json is used, and a wrong one gets a plain note and leaves the rest alone", () => {
  const to = { remembered: join(folder, 'remembered-2'), shown: join(folder, 'shown-2.json') };
  put('flows/care/desk/SKILL.md', '---\nname: desk\ndescription: Helps.\n---');
  const shownWith = (text) => {
    const said = [];
    put('flows/care/desk/flow.json', text);
    assert.equal(updateTeams(join(folder, 'flows'), { ...to, say: (note) => said.push(note) }), '1 department, 1 team, 0 members, 0 skills');
    return { said, flow: JSON.parse(readFileSync(to.shown, 'utf8')).departments[0].teams[0].flow };
  };
  const extra = flow();
  extra.source = '/private/place'; extra.nodes[0].link = 'https://private.example';
  assert.deepEqual(shownWith(`\uFEFF${JSON.stringify(extra)}`), { said: [], flow: flow() }, 'only the parts the picture uses');
  const wrong = [
    [(f) => { f.phases = []; }, /"phases" with at least one/], [(f) => { f.nodes = {}; }, /"nodes" with at least one/], [(f) => { f.edges = 'x'; }, /list called "edges"/],
    [(f) => { delete f.nodes[1].label; }, /"nodes" has no "label"/], [(f) => { f.nodes[0].sub = 7; }, /"sub" has to be words/], [(f) => { f.nodes[0] = null; }, /between \{ and \}/],
    [(f) => { f.nodes[1].id = 'plan'; }, /"plan" is used twice/], [(f) => { f.nodes[1].phase = 'gone'; }, /"gone", which isn't in "phases"/],
    [(f) => { f.edges[0].to = 'gone'; }, /"gone", which isn't the id/], [(f) => { f.edges[0].to = 'one'; }, /to itself/],
  ];
  for (const text of ['{ "phases": [', 'null', '[]', ...wrong.map(([spoil]) => { const one = flow(); spoil(one); return JSON.stringify(one); })]) {
    const { said, flow: used } = shownWith(text);
    assert.equal(used, undefined, text);
    assert.equal(said.length, 1, text);
    assert.match(said[0], /^care\/desk\/flow\.json wasn't used/);
  }
  for (const [spoil, says] of wrong) { const one = flow(); spoil(one); assert.throws(() => checkFlow(one), says); }
  const doc = /```json\r?\n([\s\S]*?)```/.exec(readFileSync(new URL('../docs/your-company-folder.md', import.meta.url), 'utf8'))[1];
  assert.deepEqual(checkFlow(JSON.parse(doc)), JSON.parse(doc), 'the example in the guide works');
});

test('a title only counts at the top of the page, and descriptions are read the way they were written', () => {
  const title = (text) => about(text).title;
  assert.equal(title('---\nname: x\n---\n\n# Content Team\n'), 'Content Team');
  assert.equal(title('\uFEFF# Plain\r\nwords'), 'Plain');
  for (const text of ['---\n# a settings note\nname: x\n---\nWords.', '---\nname: x\n---\nWords.\n```\n# install it\n```', 'Words first\n\n# Later', '---\n# never closed\nname: x']) assert.equal(title(text), '', text);
  const description = (text) => about(`---\nname: x\ndescription: ${text}\nother: no\n---`).description;
  assert.equal(description("'It''s ready.'"), "It's ready.");
  assert.equal(description('"Say \\"hi\\"."'), 'Say "hi".');
  assert.equal(about('\n\n    npm install it. Now.\n\nReal words.').first, 'Real words.', 'code at the very top stays code');
  assert.equal(description('>\n\n  Starts late.\n\n  Goes on.'), 'Starts late. Goes on.');
});

test('a member with no description gets the first plain sentence on its page, never code, a table or a list', () => {
  const first = (body) => {
    put('plain/care/desk/helper/helper.md', `---\nname: helper\n---\n\n# Helper\n${body}`);
    return readTeams(join(folder, 'plain'))[0].teams[0].members[0].about;
  };
  assert.equal(first('\nWrites **every** [reply](https://x.example), e.g. a\nthank you. Then rests.\n'), 'Writes every reply, e.g. a thank you.');
  assert.equal(first('## Job\n```sh\nRun this now.\n\nAnd this.\n```\n\n| Who | What |\n|---|---|\n| Me. | All. |\n\n- One thing.\n  More of it.\n\n1. First.\n\n    Indented code.\n\n> A quote.\n\nAnswers the phone.'), 'Answers the phone.');
  for (const none of ['', '\n- Only a list.', '\n* Stars. All.', '\n```\nNever closed.\n\nStill code.', '\nWho | What\n--- | ---\nMe. | All.', '\nIt does these:\n- One.', '\n<!-- A note. -->', '\nNo end to it']) assert.equal(first(none), '', none);
  put('plain/care/desk/helper/helper.md', '---\nname: helper\ndescription: Helps out.\n---\n# Helper\nSomething else.');
  assert.equal(readTeams(join(folder, 'plain'))[0].teams[0].members[0].about, 'Helps out.');
});

test('nothing goes missing without a word: links, README-only folders and pages that cannot be read', () => {
  put('odd/care/desk/README.md', '# Desk\n\nNo settings here.');
  put('odd/care/desk/helper/README.md', '# Helper');
  put('odd/care/bare/notes.txt', 'x');
  put('odd/care/skills/loose/SKILL.md', '---\nname: loose\n---');
  put('odd/care/broken/SKILL.md/inside.txt', 'x');
  put('odd/care/broken/flow.json/inside.txt', 'x');
  put('odd/care/broken/fixer/fixer.md', '---\nname: fixer\n---');
  put('odd/care/broken/fixer/skills/bad/SKILL.md/inside.txt', 'x');
  put('odd/care/broken/fixer/skills/good/SKILL.md', '---\nname: good\n---');
  put('outside/SKILL.md', '---\nname: outside\n---\n# Outside');
  const link = (to, at) => symlinkSync(join(folder, to), join(folder, at), 'junction'); // a kind of link Windows allows too
  link('odd/care/desk', 'odd/care/linked');
  link('odd/care/broken/fixer/skills/good', 'odd/care/broken/fixer/skills/again');
  link('outside', 'odd/care/away');
  link('odd/care', 'odd/care/round');
  link('odd/nowhere', 'odd/care/gone');
  const said = [];
  const [care, ...more] = readTeams(join(folder, 'odd'), (note) => said.push(note));
  assert.deepEqual(more, []);
  assert.deepEqual(care.teams.map((team) => [team.name, team.members.map((one) => [one.name, one.skills.length])]), [['Broken', [['Fixer', 2]]], ['Desk', []], ['Desk', []]]);
  for (const name of ['care/desk/helper', 'care/bare', 'care/broken/SKILL.md', 'care/broken/flow.json', 'care/broken/fixer/skills/bad/SKILL.md', 'care/away', 'care/round', 'care/gone']) {
    assert.ok(said.some((note) => note.startsWith(`Not shown: ${name}. `)), `${name} in ${said.join('\n')}`);
  }
  assert.ok(!said.join().includes(folder), 'plain names, not whole paths');
});

test('the folder above is turned down and not remembered, and the page is only written when something changed', () => {
  const to = { remembered: join(folder, 'remembered-3'), shown: join(folder, 'shown-3.json'), say: () => {} };
  put('company/departments/care/desk/SKILL.md', '---\nname: desk\n---');
  put('company/tools/care/SKILL.md', '---\nname: care\n---');
  assert.throws(() => updateTeams(join(folder, 'company'), to), /departments folder inside/);
  assert.ok(!existsSync(to.remembered) && !existsSync(to.shown));
  const run = () => updateTeams(join(folder, 'company/departments'), to);
  run();
  utimesSync(to.shown, 1, 1);
  run();
  assert.equal(statSync(to.shown).mtimeMs, 1000, 'left alone');
  assert.match(readFileSync(new URL('../.gitignore', import.meta.url), 'utf8'), /^public\/agent-teams\.json$/m, 'npm start may write it without leaving anything unsaved');
});

test('a remembered folder that is gone or empty clears the old list, and a wrong one someone types does not', () => {
  const to = { remembered: join(folder, 'remembered-4'), shown: join(folder, 'shown-4.json'), say: () => {} };
  const desk = 'My Company/departments/care/desk/SKILL.md';
  const fill = () => { put(desk, '---\nname: desk\n---'); updateTeams(join(folder, 'My Company/departments'), to); };
  fill();
  assert.throws(() => updateTeams(join(folder, 'nowhere'), to), (error) => !/cleared/.test(error.message));
  assert.ok(existsSync(to.shown));
  rmSync(join(folder, 'My Company/departments/care'), { recursive: true });
  assert.throws(() => updateTeams(undefined, to), /No agent teams found[\s\S]*old list was cleared/);
  assert.ok(!existsSync(to.shown));
  fill();
  rmSync(join(folder, 'My Company'), { recursive: true });
  assert.throws(() => updateTeams(undefined, to), /no folder at[\s\S]*old list was cleared/);
  assert.ok(!existsSync(to.shown));
  put(desk, '---\nname: desk\n---');
  assert.equal(updateTeams(undefined, to), '1 department, 1 team, 0 members, 0 skills', 'back when the folder is');
  const { status, stderr } = spawnSync(process.execPath, ['scripts/teams.mjs', '../My', 'Company/departments'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(status, 1);
  assert.match(stderr, /more than one folder: "\.\.\/My" and "Company\/departments"\. .*put quotes around/);
});

test('everyone on the team can see the teams, pick a department and open one, also on a phone', { skip }, async () => {
  for (const [who, size] of [['owner'], ['staff', PHONE]]) {
    const page = await open(who, 'agents', size);
    await page.route('**/agent-teams.json', (route) => route.fulfill({ status: 404 }));
    await page.reload();
    await page.getByText('These teams are examples').waitFor();
    const examples = await page.evaluate(() => fetch('/agent-teams-example.json').then((answer) => answer.json()));
    for (const team of examples.departments.flatMap((one) => one.teams)) if (team.flow) assert.deepEqual(checkFlow(team.flow), team.flow, team.name);
    await page.unroute('**/agent-teams.json');
    await page.route('**/agent-teams.json', (route) => route.fulfill({ json: SHOWN }));
    await page.reload();
    await page.getByRole('button', { name: 'Coaching 2', exact: true }).click();
    assert.equal(await page.locator('.agent-team').count(), 2);
    await page.getByRole('heading', { name: 'Members Coach', exact: true }).click();
    await page.getByRole('heading', { name: 'Members Coach', level: 1, exact: true }).waitFor();
    await page.getByRole('tab', { name: 'Members and skills' }).click();
    assert.equal(await page.locator('.flow').isVisible(), false);
    await page.getByRole('heading', { name: 'Greeter', exact: true }).click();
    await page.locator('.members').getByText('Says hi.', { exact: true }).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.goBack();
    await page.getByRole('heading', { name: 'Agent teams', level: 1 }).waitFor();
    assert.deepEqual(page.errors, []);
  }
  assert.notEqual((await fetch(`${base}/agent-teams-example.json`, { redirect: 'manual' })).status, 200, 'not without signing in');
});

// The screen tests use their own made-up teams, so they still pass once an owner's teams are on the page.
const SHOWN = { departments: [{ name: 'Care', teams: [
  { name: 'Desk', command: '/desk', about: 'Helps.', skills: [], members: [], flow: { ...flow(), nodes: [...flow().nodes, { id: 'three', phase: 'do', label: '<b>Third</b>', detail: '<img src=x onerror=alert(1)>' }] } },
  { name: 'Plain', command: '/plain', about: 'Only folders.', skills: [], members: [{ name: 'Greeter', about: 'Says hello.', skills: [{ name: 'say-hi', about: 'Says hi.' }] }, { name: 'New one', about: '', skills: [] }] },
] }, { name: 'Coaching', teams: ['Members Coach', 'Sales Coach'].map((name) => ({ name, command: '', about: '', skills: [], members: [{ name: 'Greeter', about: '', skills: [{ name: 'say-hi', about: 'Says hi.' }] }] })) }] };
test('totals include shared skills, filters omit empty departments, and the keyboard can preview a team and return to it', { skip }, async () => {
  const page = await open('owner', 'history');
  const data = structuredClone(SHOWN);
  data.departments.push({ name: 'Unused', teams: [] });
  data.departments[0].teams[1].skills.push({ name: 'shared', about: 'For everyone.' });
  // Two folder names can be turned into the same label.
  data.departments.push({ name: 'Care', teams: data.departments[0].teams.splice(1) });
  await page.route('**/agent-teams.json', (route) => route.fulfill({ json: data }));
  await page.goto(`${base}/#agents`);
  await page.getByRole('button', { name: 'Care 2' }).waitFor();
  assert.deepEqual(await page.locator('.team-totals dt').allTextContents(), ['Agent teams', 'Members', 'Skills', 'Departments']);
  assert.deepEqual(await page.locator('.team-totals dd').allTextContents(), ['4', '4', '4', '2']);
  assert.equal(await page.locator('.departments button').count(), 3);
  const filter = page.getByRole('button', { name: 'Care 2' });
  await filter.press('Space');
  assert.equal(await page.locator('.agent-team').count(), 2);
  assert.equal(await page.locator('.agent-team').first().locator('summary').count(), 0, 'no empty roster');
  const link = page.getByRole('link', { name: 'Plain', exact: true });
  assert.equal(await page.locator('.summon code', { hasText: '/plain' }).count(), 1);
  assert.match(await link.innerText(), /2 skills/);
  await link.focus();
  await page.keyboard.press('Tab');
  assert.ok(await page.locator('.summon:focus').count());
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await page.locator('.team-roster').getByText('Says hello.').waitFor();
  assert.deepEqual(await page.locator('.team-roster strong').allTextContents(), ['Greeter', 'New one']);
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Enter');
  await page.getByRole('tab', { name: 'How it works' }).press('ArrowRight');
  await page.locator('.members summary').first().press('Enter');
  await page.locator('.members').getByText('For everyone.').waitFor();
  await page.locator('.back').press('Enter');
  await link.waitFor();
  assert.equal(await filter.getAttribute('aria-pressed'), 'true');
  assert.ok(await link.evaluate((one) => one === document.activeElement));
  assert.ok(await page.locator('.team-roster ul').isVisible());
  await link.click();
  await page.getByRole('tab', { name: 'How it works' }).waitFor();
  await page.goto(`${base}/#history`);
  await page.getByRole('heading', { name: 'History', level: 1 }).waitFor();
  await page.goto(`${base}/#agents`);
  await page.getByRole('button', { name: 'All 4', pressed: true }).waitFor();
  assert.deepEqual(await page.locator('.agent-team h2').allTextContents(), ['Desk', 'Members Coach', 'Sales Coach', 'Plain']);
  assert.deepEqual(page.errors, []);
});

test('Back twice after Next team restores the original filtered card and keyboard focus', { skip }, async () => {
  const page = await open('staff', 'history', PHONE);
  await page.route('**/agent-teams.json', (route) => route.fulfill({ json: SHOWN }));
  await page.goto(base + '/#agents');
  const filter = page.getByRole('button', { name: 'Coaching 2' });
  await filter.press('Space');
  await page.locator('.team-link').first().press('Enter');
  await page.getByRole('link', { name: 'Next team' }).press('Enter');
  await page.getByRole('heading', { name: 'Sales Coach', level: 1 }).waitFor();
  await page.goBack();
  await page.getByRole('heading', { name: 'Members Coach', level: 1 }).waitFor();
  await page.goBack();
  await filter.waitFor();
  assert.equal(await filter.getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('.team-link').count(), 2);
  assert.equal(await page.locator('.team-link:focus').getAttribute('href'), '#agents/coaching-members-coach');
  assert.deepEqual(page.errors, []);
});

test('empty, single and twelve-team layouts fit on desktop and phone, including long names', { skip }, async () => {
  const data = { departments: [{ name: 'Care', teams: [] }] };
  const page = await open('staff', 'history', { viewport: { width: 1440, height: 900 } });
  await page.route('**/agent-teams.json', (route) => route.fulfill({ json: data }));
  await page.goto(`${base}/#agents`);
  await page.getByRole('heading', { name: 'No teams yet' }).waitFor();
  assert.deepEqual(await page.locator('.team-totals dd').allTextContents(), ['0', '0', '0', '0']);
  assert.equal(await page.locator('.agent-team, .departments button').count(), 0);
  const teams = data.departments[0].teams;
  teams.push(SHOWN.departments[0].teams[1]);
  await page.reload();
  const cards = page.locator('.agent-team');
  await cards.first().waitFor();
  assert.ok(await page.getByRole('button', { name: 'Care 1' }).isVisible());
  const single = await cards.first().boundingBox();
  assert.ok(single.width < 400 && Math.abs(single.width - single.height) < 2);
  const long = 'Long'.repeat(30);
  data.departments.push({ name: long, teams: Array.from({ length: 11 }, (_, i) => ({
    name: long + i, command: '/' + long, about: 'A long description. '.repeat(20), skills: [], members: [{ name: long, about: long, skills: [] }],
  })) });
  await page.reload();
  await cards.nth(11).waitFor();
  const columns = () => cards.evaluateAll((all) => all.filter((one) => one.offsetTop === all[0].offsetTop).length);
  for (const [width, count] of [[1440, 3], [1900, 5], [2560, 7], [390, 1]]) {
    await page.setViewportSize({ width, height: 900 });
    assert.equal(await columns(), count);
    assert.ok((await cards.first().boundingBox()).x <= 292);
    const tall = cards.nth(1);
    const box = await tall.boundingBox();
    assert.ok(Math.abs(box.width - box.height) < 1, 'square at ' + width);
    for (const selector of ['h2', '.about']) {
      assert.ok(await tall.locator(selector).evaluate((one) => one.scrollHeight > one.clientHeight &&
        Number(getComputedStyle(one).webkitLineClamp) > 0 && one.clientHeight >= parseFloat(getComputedStyle(one).lineHeight) - 1));
    }
  }
  await page.setViewportSize(PHONE.viewport);
  assert.equal(await columns(), 1);
  await cards.nth(1).locator('summary').click();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await cards.nth(1).locator('a').click();
  await page.getByRole('heading', { name: long + '0', level: 1 }).waitFor();
  await page.getByRole('tab', { name: 'Members and skills' }).click();
  await page.locator('.members summary').click();
  await page.getByText('No skills listed yet.').waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.deepEqual(page.errors, []);
});

async function openTeam(id, size) {
  const page = await open('owner', 'history', size);
  await page.route('**/agent-teams.json', (route) => route.fulfill({ json: SHOWN }));
  await page.goto(`${base}/#agents/${id}`);
  await page.locator('.flow-box').first().waitFor();
  return page;
}
const place = (page) => page.locator('.flow-stage').evaluate((one) => { const { e, f, a } = new DOMMatrix(getComputedStyle(one).transform); return { x: Math.round(e), y: Math.round(f), zoom: a }; });
const inSight = async (page, step) => {
  const [box, all] = [await step.boundingBox(), await page.locator('.flow-canvas').boundingBox()];
  return box.x >= all.x - 1 && box.y >= all.y - 1 && box.x + box.width <= all.x + all.width + 1 && box.y + box.height <= all.y + all.height + 1;
};

test('the picture shows the phases, steps and arrows, and a step opens by mouse and by keyboard', { skip }, async () => {
  const page = await openTeam('care-desk');
  assert.deepEqual(await page.locator('.flow-box .flow-head strong').allTextContents(), ['Plan', 'Do']);
  assert.equal(await page.locator('.flow-line').count(), 2);
  assert.equal(await page.locator('.flow-line.dashed').count(), 1);
  const [first, third] = [page.getByRole('button', { name: 'First' }), page.getByRole('button', { name: '<b>Third</b>' })];
  await first.click();
  await page.locator('.flow-panel').getByText('Read me').waitFor();
  await page.locator('.flow-panel').getByText('Next: Second (ready)').waitFor();
  await third.click();
  await page.locator('.flow-panel').getByText('<img src=x onerror=alert(1)>').waitFor();
  assert.equal(await page.locator('.flow img, .flow b').count(), 0, 'text stays text');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.flow-panel').isVisible(), false);
  assert.ok(await third.evaluate((one) => one === document.activeElement), 'the keyboard is back on the step');
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Enter');
  await page.locator('.flow-panel').getByRole('heading', { name: 'Second' }).waitFor();
  assert.deepEqual(page.errors, []);
});

test('it can be dragged, zoomed and fitted, and a drag is not a press', { skip }, async () => {
  const page = await openTeam('care-desk');
  const was = await place(page);
  const box = await page.getByRole('button', { name: 'First' }).boundingBox();
  await page.mouse.move(box.x + 20, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + 60, box.y + 50, { steps: 4 });
  await page.mouse.up();
  assert.deepEqual(await place(page), { ...was, x: was.x + 40, y: was.y + 30 });
  assert.equal(await page.locator('.flow-panel').isVisible(), false, 'it only moved');
  await page.getByRole('button', { name: 'Zoom in' }).click();
  assert.ok((await place(page)).zoom > was.zoom);
  await page.getByRole('button', { name: 'Zoom out' }).click();
  await page.getByRole('button', { name: 'Show all of it' }).click();
  assert.deepEqual(await place(page), was);
  await page.locator('.flow-canvas').focus();
  await page.keyboard.press('ArrowRight');
  assert.equal((await place(page)).x, was.x - 60);
  for (let i = 0; i < 40; i++) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Tab');
  assert.ok(await inSight(page, page.getByRole('button', { name: 'First' })), 'the keyboard brings a step back into sight');
  assert.deepEqual(page.errors, []);
});

test('with no flow.json it is drawn from the folders, and says so', { skip }, async () => {
  const page = await openTeam('care-plain');
  await page.getByText("Drawn from this team's folders").waitFor();
  assert.deepEqual(await page.locator('.flow-box .flow-head strong').allTextContents(), ['Front door', 'Greeter', 'New one']);
  assert.deepEqual(await page.locator('.flow-step strong').allTextContents(), ['/plain', 'say-hi']);
  await page.getByRole('button', { name: 'Greeter 1 skill' }).click();
  await page.locator('.flow-panel').getByText('Says hello.').waitFor();
  await page.goto(`${base}/#agents/gone`);
  await page.getByRole('heading', { name: "This team isn't here" }).waitFor();
  assert.deepEqual(page.errors, []);
});

test('on a phone, a step is not hidden by its panel', { skip }, async () => {
  const page = await openTeam('care-desk', PHONE);
  const step = page.getByRole('button', { name: '<b>Third</b>' });
  await step.tap();
  await page.locator('.flow-panel').waitFor();
  const [box, panel] = [await step.boundingBox(), await page.locator('.flow-panel').boundingBox()];
  assert.ok(box.y + box.height <= panel.y && await inSight(page, step));
  assert.ok((await place(page)).zoom >= 0.8);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.deepEqual(page.errors, []);
});

test('a late directory response cannot clear the newer team’s return filter', { skip }, async () => {
  const page = await open('owner', 'history');
  let release, started;
  const delayed = new Promise((resolve) => { release = resolve; });
  const first = new Promise((resolve) => { started = resolve; });
  let calls = 0;
  await page.route('**/agent-teams.json', async (route) => {
    if (++calls === 1) { started(); await delayed; }
    await route.fulfill({ json: SHOWN });
  });
  await page.goto(base + '/#agents/care-desk');
  await first;
  await page.goto(base + '/#agents');
  await page.getByRole('button', { name: 'Coaching 2' }).click();
  await page.locator('.team-link').first().click();
  await page.locator('.team-path').waitFor();
  const finished = page.waitForEvent('requestfinished', (r) => r.url().endsWith('/agent-teams.json'));
  release();
  await finished;
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))));
  await page.locator('.back').click();
  const filter = page.getByRole('button', { name: 'Coaching 2' });
  await filter.waitFor();
  assert.equal(await filter.getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('.agent-team').count(), 2);
});

test('the directory names a bad job, keeps the others and never prints private fields', () => {
  const notes = [];
  const opts = { app: folder, remembered: join(folder, 'jobs-folder'), shown: join(folder, 'output.json'), say: (line) => notes.push(line) };
  const read = () => JSON.parse(readFileSync(opts.shown, 'utf8'));
  const job = { id: 'report', name: 'Report', type: 'schedule', when: 'Monday 8 am UTC', runner: 'Mac', team: 'Sales', purpose: 'List calls', check: 'Reports' };
  put('job-list-fixture/sales/desk/SKILL.md', '# Desk');
  put('job-list-fixture/crm-automations.json', JSON.stringify({ jobs: [job] }));
  updateTeams(join(folder, 'job-list-fixture'), opts);
  assert.equal(read().automations, undefined, 'the vault cannot supply app jobs');
  const use = (jobs) => {
    put('automations/index.json', JSON.stringify({ jobs }));
    updateTeams(join(folder, 'job-list-fixture'), opts);
  };
  use([job]);
  assert.deepEqual(read().automations, [job]);
  assert.equal(read().shareAutomations, false);
  const other = { ...job, id: 'second', purpose: everyday };
  put('Facebook/example.txt', 'PRIVATE');
  put('job-list-fixture/sales/desk/PRIVATE', 'PRIVATE');
  use([other]);
  assert.deepEqual(read().automations, [other], 'a Facebook folder alone does not make Facebook/Instagram/TikTok a path');
  for (const bad of [null, job, { ...job, id: 'broken', secret: 'PRIVATE' }, { ...job, id: 'broken', check: 'sales/desk/PRIVATE' },
    { ...job, id: 'broken', check: '/example/My PRIVATE Files/log' }, { ...job, id: 'broken', runner: 'token=PRIVATE' }]) {
    notes.length = 0;
    use([job, bad, other]);
    assert.deepEqual(read().automations, [job, other]);
    assert.equal(read().automationError, undefined);
    assert.equal(notes.length, 1);
    assert.ok(notes[0].includes(bad?.id ?? '#2'));
    assert.doesNotMatch(notes[0], /PRIVATE/);
  }
  for (const jobs of [[{ ...job, secret: 'PRIVATE' }], [{ ...job, check: 'https://PRIVATE' }], [{ ...job, type: 'script' }], 'not a list']) {
    use(jobs);
    assert.equal(read().automationError, true);
    assert.ok(!read().automations && read().departments.length);
  }
});

test('automations are labeled examples or the business list, with a useful empty state', { skip }, async () => {
  const page = await open('staff', 'history', PHONE);
  await page.route('**/agent-teams.json', (route) => route.fulfill({ status: 404 }));
  await page.goto(base + '/#agents');
  await page.getByRole('link', { name: 'Automations', exact: true }).press('Enter');
  await page.getByText('These automations are examples.').waitFor();
  assert.deepEqual(await page.locator('.team-totals dd').allTextContents(), ['3', '2', '1', '2']);
  assert.deepEqual(await page.locator('.directory-links a').allTextContents(), ['Agent teams', 'Automations', 'Executions']);
  assert.equal(await page.locator('.job .last-run').count(), 3);
  await page.locator('.last-run').first().click();
  await page.getByText(/Example runs/).waitFor();
  assert.equal(await page.locator('.runs tbody tr').count(), 2);
  assert.equal(await page.getByLabel('Automation', { exact: true }).inputValue(), 'lead-report');
  await page.locator('.directory-links a[href="#agents/_automations"]').click();
  await page.locator('.job').first().waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.unroute('**/agent-teams.json');
  const mixed = { ...SHOWN, example: true, automations: [{ name: 'Own report', type: 'schedule', team: 'Care' }] };
  await page.route('**/agent-teams.json', (route) => route.fulfill({ json: mixed }));
  await page.reload();
  await page.getByText('Own report').waitFor();
  await page.getByText('Scheduled job hasn’t reported yet').waitFor();
  await page.locator('.team-help').waitFor({ state: 'detached' });
  await page.locator('.directory-links a[href="#agents"]').click();
  await page.getByText('These teams are examples.').waitFor();
  await page.unroute('**/agent-teams.json');
  await page.route('**/agent-teams.json', (route) => route.fulfill({ json: SHOWN }));
  await page.goto(base + '/#agents/_automations');
  await page.getByText('No automations listed yet').waitFor();
  assert.equal(await page.locator('.job').count(), 0);
  await page.locator('.directory-links a[href="#agents"]').click();
  await page.locator('.agent-team').first().waitFor();
  assert.deepEqual(page.errors, []);
});

test('a command copies without navigation, teams have their own pages and the map pans', { skip }, async () => {
  const page = await open('owner', 'history', { viewport: { width: 1900, height: 950 } });
  await page.route('**/agent-teams.json', (route) => route.fulfill({ json: SHOWN }));
  await page.evaluate(() => { Object.defineProperty(navigator, 'clipboard', { value: { writeText: (text) => { window.copied = text; } } }); });
  await page.goto(base + '/#agents');
  const card = await page.locator('.agent-team').first().boundingBox();
  assert.ok(card.width <= 340 && Math.abs(card.height - card.width) < 35);
  await page.locator('.summon').first().click();
  await page.getByText('Copied', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.copied), '/desk');
  assert.ok(page.url().endsWith('#agents'));
  await page.locator('.team-link').first().click();
  const map = page.locator('.flow-map');
  await page.locator('.flow-box').first().waitFor();
  const frame = await page.locator('.flow-canvas').boundingBox();
  assert.equal(frame.x, 264); // beside the menu
  assert.equal(frame.y + frame.height, 950);
  const box = await map.boundingBox();
  const initial = await place(page);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.8, box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
  assert.ok((await place(page)).x < initial.x);
  await page.getByRole('link', { name: 'Next team' }).click();
  await page.getByRole('heading', { name: 'Plain', level: 1 }).waitFor();
  await page.getByRole('link', { name: 'Previous team' }).click();
  await page.getByRole('heading', { name: 'Desk', level: 1 }).waitFor();
  assert.deepEqual(page.errors, []);
});

test('Fit keeps wrapped workflows and their arrows clear of both controls', { skip }, async () => {
  const page = await open('owner', 'history', { viewport: { width: 1440, height: 800 } });
  await page.route('**/agent-teams.json', (route) => route.fulfill({ status: 404 }));
  await page.goto(base + '/#agents/marketing-content-team');
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await page.getByRole('button', { name: 'Show all of it' }).click();
    const clear = await page.evaluate(() => {
      const boxes = (selector) => [...document.querySelectorAll(selector)].map((node) => node.getBoundingClientRect());
      return boxes('.flow-box, .flow-line, .flow-label').every((a) => boxes('.flow-tools, .flow-map').every((b) =>
        a.bottom <= b.top || a.right <= b.left || a.left >= b.right));
    });
    assert.ok(clear, 'clear at ' + width);
  }
});

test('the picture is dragged from the empty space at the top too, and a plain scroll zooms', { skip }, async () => {
  const page = await open('owner', 'agents');
  await page.locator('.team-link').first().click();
  await page.locator('.flow-box').first().waitFor();
  const from = await place(page);
  const tabs = await page.locator('.team-tabs').boundingBox();
  for (const [x, y] of [[tabs.x + tabs.width - 200, tabs.y + 10], [700, 14]]) { // beside the tabs, and in the strip above
    const was = await place(page);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - 60, y + 40, { steps: 4 });
    await page.mouse.up();
    const now = await place(page);
    assert.deepEqual([now.x - was.x, now.y - was.y], [-60, 40]);
  }
  assert.equal(await page.evaluate(() => String(getSelection())), '', 'no words get highlighted');
  await page.mouse.move(700, 500);
  await page.mouse.wheel(0, 120);
  await page.waitForTimeout(100);
  assert.ok((await place(page)).zoom < from.zoom);
  await page.mouse.wheel(0, -120);
  await page.waitForTimeout(100);
  assert.ok(Math.abs((await place(page)).zoom - from.zoom) < 0.01);
  await page.getByRole('tab', { name: 'Files' }).click(); // the buttons up there still work
  await page.locator('.flow').waitFor({ state: 'hidden' });
  assert.deepEqual(page.errors, []);
});

test('staff see only reported runs after the first one, follow the last start and filter the table on a phone', { skip }, async () => {
  const page = await open('staff', 'history', PHONE);
  const job = { id: 'summary', name: 'Daily report', team: 'Sales', type: 'schedule' };
  await page.route('**/agent-teams.json', route => route.fulfill({ json: { ...SHOWN, automations: [job] } }));
  const start = { name: job.name, team: job.team, automation: job.id };
  const post = (step, body) => api(page, 'POST', '/executions/' + step, body);
  await post('start', { ...start, run_id: 'old' });
  await post('start', { ...start, run_id: 'new' });
  const note = 'Check the draft.\n<b>Do not post.</b>';
  await post('finish', { run_id: 'new', result: 'Needs a person', note, url: 'https://example.org/log' });
  await post('finish', { run_id: 'old', result: 'Done' });
  await post('start', { run_id: 'team', name: 'Team review', team: 'Content' });
  await page.goto(base + '/#agents/_automations');
  await page.locator('.last-run').filter({ hasText: 'Needs a person' }).click();
  await page.reload();
  const rows = page.locator('.runs tbody tr');
  await rows.first().waitFor();
  assert.equal(await rows.count(), 2);
  assert.doesNotMatch(await rows.first().textContent(), /Do not post/);
  assert.equal(await rows.first().locator('a').getAttribute('href'), 'https://example.org/log');
  await rows.first().getByRole('button').press('Enter');
  assert.equal(await page.locator('dialog .run-note').textContent(), note);
  assert.equal(await page.locator('dialog b').count(), 0);
  await page.keyboard.press('Escape');
  const choose = (name, value) => page.getByRole('combobox', { name, exact: true }).selectOption(value);
  await choose('Result', 'Done');
  assert.equal(await rows.count(), 1);
  await choose('Team', 'Content');
  await page.getByText('No runs match these filters.').waitFor();
  await choose('Automation', '');
  await choose('Result', 'Running');
  assert.equal(await rows.count(), 1);
  assert.match(await rows.first().textContent(), /Team review/);
  await choose('Team', '');
  await choose('Result', '');
  assert.equal(await rows.count(), 3);
  assert.equal(await page.locator('.runs tbody th button').first().textContent(), 'Team review');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.unroute('**/agent-teams.json');
  await page.route('**/agent-teams.json', route => route.fulfill({ status: 500 }));
  await page.addInitScript(() => { URL.parse = undefined; });
  await page.reload();
  await rows.first().waitFor();
  assert.equal(await rows.count(), 3);
  assert.equal(await page.getByText(/Example runs/).count(), 0);
  assert.deepEqual(await page.locator('select[aria-label=Automation] option').allTextContents(), ['All automations', job.name]);
  assert.deepEqual(page.errors, []);
});
