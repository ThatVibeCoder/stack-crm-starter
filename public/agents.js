// Your agent teams: departments, their teams, how each one works, who is on it and what they can do.
// It shows what is in agent-teams.json. `npm run teams` writes that file from your departments folder.
import { el, heading } from './ui.js';
import { flowPicture } from './flow.js';

const skillsOf = (team) => [team, ...team.members].flatMap((one) => one.skills);
const many = (number, what) => `${number} ${what}${number === 1 ? '' : 's'}`;
const hasIn = (team) => [team.members.length > 0 && many(team.members.length, 'member'), many(skillsOf(team).length, 'skill')].filter(Boolean).join(', ');
const tags = (team) => el('span', { class: 'tags' }, team.command && el('code', {}, team.command), el('span', {}, team.department));

// Each team's own address, like "#agents/marketing-content-team".
function withAddresses(teams) {
  const used = new Set();
  return teams.map((team) => {
    const words = `${team.department} ${team.name}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 56) || 'team';
    let id = words;
    for (let i = 2; used.has(id); i++) id = `${words}-${i}`;
    used.add(id);
    return { ...team, id };
  });
}

export async function agentsScreen(main, me, view) {
  const answer = await fetch('/agent-teams.json').catch(() => null);
  if (!answer?.ok) throw new Error("Your agent teams couldn't be loaded. Check your internet and try again.");
  const { example, departments } = await answer.json();
  const teams = withAddresses(departments.flatMap((one) => one.teams.map((team) => ({ ...team, department: one.name }))));
  if (view) { teamPage(main, teams.find((team) => team.id === view)); return; }
  const total = (number, what) => el('div', {}, el('b', {}, number), el('span', {}, what));
  const cards = el('div', { class: 'agent-teams' });
  const choose = (picked) => {
    for (const one of choices.children) one.setAttribute('aria-pressed', String(one.dataset.name === picked));
    cards.replaceChildren(...teams.filter((team) => !picked || team.department === picked).map(card));
  };
  const choice = (label, name, number) => el('button', { type: 'button', 'data-name': name, onclick: () => choose(name) }, `${label} ${number}`);
  const choices = el('div', { class: 'departments', role: 'group', 'aria-label': 'Departments' }, choice('All', '', teams.length), departments.map((one) => choice(one.name, one.name, one.teams.length)));
  main.replaceChildren(...[
    heading('Agent teams', 'The AI teams that work here. Open one to see how it works.'),
    example && el('p', { class: 'made-up' }, 'These teams are examples. To see your own, tell Claude: "Show my agent teams on the Agent teams page."'),
    el('div', { class: 'totals' }, total(departments.length, 'Departments'), total(teams.length, 'Teams'), total(teams.flatMap((one) => one.members).length, 'Members'), total(teams.flatMap(skillsOf).length, 'Skills')),
    choices, cards].filter(Boolean));
  choose('');
}

const card = (team) => el('a', { class: 'agent-team', href: `#agents/${team.id}` },
  el('h2', {}, team.name), tags(team), team.about && el('span', { class: 'about' }, team.about), el('span', { class: 'has' }, hasIn(team)));

function teamPage(main, team) {
  const back = el('a', { class: 'back', href: '#agents' }, 'Agent teams');
  if (!team) { main.replaceChildren(back, heading("This team isn't here", 'It may have been renamed or taken out.')); return; }
  const picture = el('div', {}, flowPicture(team.flow ?? fromFolders(team), team.name),
    !team.flow && el('p', { class: 'quiet drawn' }, 'Drawn from this team\'s folders: where it starts, then its members and their skills. To show how the work moves, tell Claude: "Write a flow.json for this team."'));
  const members = el('div', { class: 'list members' }, team.skills.length > 0 && member({ name: 'The whole team', about: 'Skills everyone on this team can use.', skills: team.skills }), team.members.map(member));
  if (!members.children.length) members.append(el('p', { class: 'empty' }, 'No members or skills yet.'));
  main.replaceChildren(back, heading(team.name, team.about), el('p', { class: 'tags' }, ...tags(team).childNodes, el('span', {}, hasIn(team))), ...tabs([['How it works', picture], ['Members and skills', members]]));
}

function tabs(pages) {
  const show = (picked, focus) => buttons.forEach((one, i) => {
    one.setAttribute('aria-selected', String(i === picked));
    one.tabIndex = i === picked ? 0 : -1;
    pages[i][1].hidden = i !== picked;
    if (focus && i === picked) one.focus();
  });
  const buttons = pages.map(([label, page], i) => {
    page.id = `team-page-${i}`;
    page.setAttribute('role', 'tabpanel');
    page.setAttribute('aria-labelledby', `team-tab-${i}`);
    return el('button', { type: 'button', role: 'tab', id: `team-tab-${i}`, 'aria-controls': page.id, onclick: () => show(i) }, label);
  });
  const step = { ArrowRight: 1, ArrowLeft: -1 };
  const list = el('div', { class: 'tabs', role: 'tablist', 'aria-label': 'About this team', onkeydown: (event) => {
    if (step[event.key]) { event.preventDefault(); show((buttons.indexOf(event.target) + step[event.key] + pages.length) % pages.length, true); }
  } }, buttons);
  show(0);
  return [list, ...pages.map(([, page]) => page)];
}

const member = ({ name, about, skills }) => el('details', {},
  el('summary', {}, el('strong', {}, name), el('span', {}, skills.length ? skills.map((skill) => skill.name).join(', ') : 'No skills listed')),
  el('div', {}, about && el('p', {}, about),
    skills.length > 0 && el('ul', {}, skills.map((skill) => el('li', {}, el('code', {}, skill.name), skill.about && el('span', {}, skill.about)))),
    !about && !skills.length && el('p', { class: 'quiet' }, 'Nothing is written about this member yet.')));

// With no flow.json, only what the folders say: where the team starts, then who is on it and their skills. No made-up steps.
function fromFolders(team) {
  const under = [team.skills.length > 0 && { name: 'The whole team', about: 'Skills everyone on this team can use.', skills: team.skills }, ...team.members].filter(Boolean);
  return {
    tree: true,
    phases: [{ id: 'start', label: team.command ? 'Front door' : 'The team', note: '' },
      ...under.map((one, i) => ({ id: `member-${i}`, label: one.name, note: many(one.skills.length, 'skill'), detail: one.about || 'Nothing is written about this member yet.' }))],
    nodes: [{ id: 'start-step', phase: 'start', label: team.command || team.name, icon: 'terminal', detail: team.about },
      ...under.flatMap((one, i) => one.skills.map((skill, j) => ({ id: `skill-${i}-${j}`, phase: `member-${i}`, label: skill.name, sub: skill.about, detail: skill.about })))],
    edges: under.map((_, i) => ({ from: 'start', to: `member-${i}` })),
  };
}
