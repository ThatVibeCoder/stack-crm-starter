// Your agent teams: departments, their teams, how each one works, who is on it and what they can do.
// It shows what is in agent-teams.json. `npm run teams` writes that file from your departments folder. Until then, it shows the examples.
import { el, heading } from './ui.js';
import { icon } from './icons.js';
import { colorOf, flowPicture } from './flow.js';

const skillsOf = (team) => [team, ...team.members].flatMap((one) => one.skills);
const many = (number, what) => `${number} ${what}${number === 1 ? '' : 's'}`;
const peopleCount = (team) => team.members.length === 1 ? '1 person' : `${team.members.length} people`;
const counts = (team) => `${peopleCount(team)} · ${many(skillsOf(team).length, 'skill')}`;
const colored = (node, color) => { node.style.setProperty('--dot', color); return node; };
const department = (team) => colored(el('span', { class: 'department' }, team.department), team.color);
const setup = 'In your company folder, ask Claude or Codex to show your agent teams on this page.';

// Only remember the way back for a trip from the grid into a team.
let returning;
addEventListener('hashchange', () => {
  if (returning && location.hash !== '#agents' && location.hash !== `#agents/${returning.id}`) returning = null;
});

// Count matching department labels together, keeping the folder order for existing team links.
function directory(departments) {
  const groups = new Map();
  const teams = departments.flatMap(({ name, teams }) => {
    if (!teams.length) return [];
    if (!groups.has(name)) groups.set(name, { name, count: 0, color: colorOf('', groups.size) });
    const group = groups.get(name);
    group.count += teams.length;
    return teams.map((team) => ({ ...team, department: name, color: group.color }));
  });
  return { teams: withAddresses(teams), departments: [...groups.values()] };
}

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
  let answer = await fetch('/agent-teams.json').catch(() => null);
  if (answer?.status === 404) answer = await fetch('/agent-teams-example.json').catch(() => null);
  if (!answer?.ok) throw new Error("Your agent teams couldn't be loaded. Check your internet and try again.");
  const data = await answer.json();
  const { teams, departments } = directory(data.departments);
  if (view) {
    if (returning?.id !== view) returning = null;
    teamPage(main, teams.find((team) => team.id === view));
    return;
  }
  const last = returning;
  returning = null;
  const header = overviewHeader(data.example, teams.length);
  const numbers = totals(teams, departments);
  if (!teams.length) {
    main.replaceChildren(header, numbers, empty('No teams yet', setup));
    return;
  }

  const cards = el('div', { class: 'agent-teams' });
  const choose = (picked) => {
    for (const one of choices.children) one.setAttribute('aria-pressed', String(one.dataset.name === picked));
    const shown = teams.filter((team) => !picked || team.department === picked);
    cards.replaceChildren(...shown.map((team) => card(team, picked)));
  };
  const choice = (label, name, number) => el('button', { type: 'button', 'data-name': name, onclick: () => choose(name) },
    label, el('span', {}, number));
  const choices = el('div', { class: 'departments', role: 'group', 'aria-label': 'Departments' },
    choice('All', '', teams.length), departments.map((one) => choice(one.name, one.name, one.count)));
  main.replaceChildren(header, numbers, choices, cards);

  choose(teams.some((team) => team.id === last?.id && team.department === last.department) ? last.department : '');
  if (last) {
    const link = cards.querySelector(`[href="#agents/${last.id}"]`);
    const members = link?.parentElement.querySelector('details');
    if (members && last.expanded) members.open = true;
    if (document.activeElement === main.parentElement) link?.focus();
  }
}

// Section links can go below the heading when Automations is available.
function overviewHeader(example, size) {
  const help = example && el('details', { class: 'team-help' },
    el('summary', {}, 'These teams are examples. ', el('span', {}, 'How to show your own')), el('p', {}, setup));
  return el('header', {}, heading('Agent teams', size > 0 && 'Open a team to see who does what and how it works.', help));
}

function totals(teams, departments) {
  const total = (name, label, value) => el('div', {},
    el('dt', {}, icon(name), label), el('dd', {}, value));
  return el('dl', { class: 'team-totals', 'aria-label': 'All teams' },
    total('agents', 'Agent teams', teams.length), total('clients', 'People', teams.flatMap((team) => team.members).length),
    total('sparkle', 'Skills', teams.flatMap(skillsOf).length), total('leads', 'Departments', departments.length));
}

const empty = (title, hint) => el('div', { class: 'panel teams-empty' }, icon('agents'), el('h2', {}, title), el('p', { class: 'quiet' }, hint));
const initials = (name) => name.trim().split(/\s+/).slice(0, 2).map((word) => [...word][0]).join('').toUpperCase();
const avatar = (one) => el('span', { class: 'agent-initials', title: one.name, 'aria-hidden': 'true' }, initials(one.name));

function roster({ name, members }) {
  if (!members.length) return null;
  return el('details', { class: 'team-roster' },
    el('summary', { 'aria-label': `Team members in ${name}` }, el('span', { class: 'portraits', 'aria-hidden': 'true' }, members.slice(0, 3).map(avatar)),
      'Team members'),
    el('ul', {}, members.map((one) => el('li', {}, avatar(one),
      el('div', {}, el('strong', {}, one.name), one.about && el('span', {}, one.about))))));
}

// Use the same symbols as the flow picture, with the team symbol for other jobs.
function teamIcon(name) {
  if (/\b(content|writing|editorial)\b/i.test(name)) return 'form';
  if (/\b(sales|growth)\b/i.test(name)) return 'trend';
  if (/\b(build|development|engineering)\b/i.test(name)) return 'terminal';
  if (/\b(support|care|service)\b/i.test(name)) return 'clients';
  return 'agents';
}

function card(team, picked) {
  const members = roster(team);
  const remember = (event) => {
    if (!event.ctrlKey && !event.metaKey && !event.shiftKey) returning = { id: team.id, department: picked, expanded: members?.open };
  };
  const link = el('a', { class: 'team-link', href: `#agents/${team.id}`, 'aria-labelledby': `team-${team.id}`, onclick: remember },
    el('div', { class: 'team-top' }, el('span', { class: 'team-symbol' }, icon(teamIcon(team.name))), department(team)),
    el('h2', { id: `team-${team.id}`, title: team.name }, team.name),
    el('span', { class: 'about' }, team.about || 'No description yet.'),
    team.command && el('code', { title: team.command }, team.command),
    el('span', { class: 'team-counts' }, icon('clients'), peopleCount(team), icon('sparkle'), many(skillsOf(team).length, 'skill')));
  return colored(el('article', { class: 'agent-team' }, link, members), team.color);
}

function teamPage(main, team) {
  const back = el('a', { class: 'back', href: '#agents' }, 'Agent teams');
  if (!team) { main.replaceChildren(back, heading("This team isn't here", 'It may have been renamed or taken out.')); return; }
  const picture = el('div', {},
    !team.flow && el('p', { class: 'quiet drawn' }, "Drawn from this team's folders. To show the steps, ask Claude or Codex to add a flow.json for this team."),
    flowPicture(team.flow ?? fromFolders(team), team.name));
  const people = everyone(team);
  const members = el('div', { class: 'agent-teams members' });
  members.append(...people.map((one) => member(one, team.color)));
  if (!people.length) members.append(empty('No members or skills yet', 'Members and skills will appear here when you add them to the team folder.'));
  main.replaceChildren(el('div', { class: 'team-path' }, back, department(team)),
    heading(team.name, team.about, team.command && el('code', {}, team.command)),
    ...tabs([['How it works', picture], ['Members and skills', members]], counts(team)));
}

function tabs(pages, totals) {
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
  const bar = el('div', { class: 'team-tabs' }, list, el('span', { class: 'quiet' }, totals));
  show(0);
  return [bar, ...pages.map(([, page]) => page)];
}

// The members, after the skills the whole team shares.
const everyone = (team) => [team.skills.length > 0 && { shared: true, name: 'The whole team', about: 'Skills everyone on this team can use.', skills: team.skills }, ...team.members].filter(Boolean);
function member(one, color) {
  const { name, about, skills } = one;
  return colored(el('details', { class: 'agent-team' },
    el('summary', { class: 'agent-face' },
      one.shared ? icon('agents') : avatar(one), el('h2', { title: name }, name),
      el('span', { class: 'about' }, about || 'No description yet.'), el('span', { class: 'has' }, many(skills.length, 'skill'))),
    skills.length ? el('ul', {}, skills.map((skill) => el('li', {}, el('code', {}, skill.name), skill.about && el('span', {}, skill.about))))
      : el('p', { class: 'quiet' }, 'No skills listed yet.')), color);
}

// With no flow.json, only what the folders say: where the team starts, then who is on it and their skills. No made-up steps.
function fromFolders(team) {
  const under = everyone(team);
  return {
    tree: true,
    phases: [{ id: 'start', label: team.command ? 'Front door' : 'The team', note: '' },
      ...under.map((one, i) => ({ id: `member-${i}`, label: one.name, note: many(one.skills.length, 'skill'), detail: one.about || 'No description yet.' }))],
    nodes: [{ id: 'start-step', phase: 'start', label: team.command || team.name, icon: 'terminal', detail: team.about },
      ...under.flatMap((one, i) => one.skills.map((skill, j) => ({ id: `skill-${i}-${j}`, phase: `member-${i}`, label: skill.name, sub: skill.about, detail: skill.about })))],
    edges: under.map((_, i) => ({ from: 'start', to: `member-${i}` })),
  };
}
