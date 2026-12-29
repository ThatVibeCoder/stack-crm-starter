// Your agent teams: departments, their teams, how each one works, who is on it and what they can do.
// It shows what is in agent-teams.json. `npm run teams` writes that file from your departments folder. Until then, it shows the examples.
import { el, heading, toast } from './ui.js';
import { icon } from './icons.js';
import { colorOf, flowPicture } from './flow.js';

const skillsOf = (team) => [team, ...team.members].flatMap((one) => one.skills);
const many = (number, what) => `${number} ${what}${number === 1 ? '' : 's'}`;
const memberCount = (team) => many(team.members.length, 'member');
const counts = (team) => `${memberCount(team)} · ${many(skillsOf(team).length, 'skill')}`;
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
  // Each navigation gets its own screen. An old response must not consume a newer return trip.
  if (!main.isConnected) return;
  if (view === '_automations') { automationPage(main, data); return; }
  const { teams, departments } = directory(data.departments);
  if (view) {
    if (returning?.id !== view) returning = null;
    teamPage(main, teams, teams.findIndex((team) => team.id === view));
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

// Generated team IDs contain letters, numbers and hyphens only. The underscore keeps this address separate.
function sections(jobs) {
  const link = (href, label, active) => el('a', { href, 'aria-current': active ? 'page' : null }, label);
  return el('div', { class: 'directory-links', role: 'navigation', 'aria-label': 'Team directory' },
    link('#agents', 'Agent teams', !jobs), link('#agents/_automations', 'Automations', jobs));
}

const total = (name, label, value) => el('div', {},
  el('dt', {}, icon(name), label), el('dd', {}, value));

function automationPage(main, { example, automations = [], automationError }) {
  const help = 'Ask your AI to add automations/index.json in the CRM folder, then run npm run teams in the CRM folder. See docs/your-company-folder.md.';
  const examples = example && el('details', { class: 'team-help' },
    el('summary', {}, 'These automations are examples. ', el('span', {}, 'How to show your own')), el('p', {}, help));
  main.replaceChildren(el('header', {}, heading('Automations', 'Scheduled and event-driven jobs. This directory does not run or monitor them.', sections(true)), examples));
  if (automationError) {
    main.append(empty('Couldn’t read the automation list', 'Check automations/index.json against docs/your-company-folder.md, then run npm run teams again.'));
    return;
  }
  const scheduled = automations.filter((job) => job.type === 'schedule').length;
  main.append(el('dl', { class: 'team-totals', 'aria-label': 'Listed automations' },
    total('todo', 'Listed jobs', automations.length), total('clock', 'Scheduled', scheduled),
    total('route', 'Event driven', automations.length - scheduled), total('agents', 'Teams', new Set(automations.map((job) => job.team)).size)));
  if (!automations.length) { main.append(empty('No automations listed yet', help)); return; }
  main.append(el('div', { class: 'job-list' }, automations.map((job) => {
    const timed = job.type === 'schedule';
    return el('article', { class: 'job' },
      el('div', { class: 'job-title' }, icon(timed ? 'clock' : 'route'),
        el('div', {}, el('h2', {}, job.name), el('span', {}, job.purpose))),
      el('div', {}, el('strong', {}, timed ? 'Schedule' : 'Trigger'), el('span', {}, job.when)),
      el('div', {}, el('strong', {}, job.team), el('span', {}, job.runner)),
      el('div', {}, el('strong', {}, 'Where to check'), el('span', {}, job.check)),
      el('span', { class: 'job-status' }, 'No runs reported'));
  })));
}

function overviewHeader(example, size) {
  const help = example && el('details', { class: 'team-help' },
    el('summary', {}, 'These teams are examples. ', el('span', {}, 'How to show your own')), el('p', {}, setup));
  return el('header', {}, heading('Agent teams', size > 0 && 'Edit teams in your company vault’s departments folder. Run “npm run teams” here to refresh.', sections(false)), help);
}

function totals(teams, departments) {
  return el('dl', { class: 'team-totals', 'aria-label': 'All teams' },
    total('agents', 'Agent teams', teams.length), total('clients', 'Members', teams.flatMap((team) => team.members).length),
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

function summon(command) {
  if (!command) return null;
  const label = el('span', { 'aria-live': 'polite' }, 'Summon');
  let timer;
  return el('button', { type: 'button', class: 'summon', title: 'Copy ' + command, onclick: async () => {
    try {
      await navigator.clipboard.writeText(command);
      label.textContent = 'Copied';
      clearTimeout(timer);
      timer = setTimeout(() => { label.textContent = 'Summon'; }, 1800);
    } catch { toast('Could not copy. Select the command and copy it yourself.', true); }
  } }, label, el('code', {}, command));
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
    el('span', { class: 'team-counts' }, icon('clients'), memberCount(team), icon('sparkle'), many(skillsOf(team).length, 'skill')));
  return colored(el('article', { class: 'agent-team' }, link, summon(team.command), members), team.color);
}

function teamPage(main, teams, index) {
  const team = teams[index];
  const back = el('a', { class: 'back', href: '#agents' }, 'Agent teams');
  if (!team) { main.replaceChildren(back, heading("This team isn't here", 'It may have been renamed or taken out.')); return; }
  const workflows = team.workflows || [];
  const picture = el('div', { class: 'team-picture' });
  const draw = (index) => picture.replaceChildren(flowPicture(team.flow ?? workflows[index] ?? fromFolders(team), team.name));
  draw(0);
  const picker = workflows.length > 1 && el('select', { 'aria-label': 'Workflow', onchange: (event) => draw(event.target.selectedIndex) },
    workflows.map((item) => el('option', {}, item.name)));
  const people = everyone(team);
  const members = el('div', { class: 'agent-teams members' });
  members.append(...people.map((one) => member(one, team.color)));
  if (!people.length) members.append(empty('No members or skills yet', 'Members and skills will appear here when you add them to the team folder.'));
  const jump = (delta, label, sign) => {
    const target = teams[(index + delta + teams.length) % teams.length];
    return el('a', { href: '#agents/' + target.id, 'aria-label': label, title: target.name }, sign);
  };
  const pager = teams.length > 1 && el('div', { class: 'team-pager' }, jump(-1, 'Previous team', '←'),
    'Team ' + (index + 1) + ' of ' + teams.length, jump(1, 'Next team', '→'));
  const [bar, ...pages] = tabs([['How it works', picture], ['Members and skills', members]]);
  if (picker) bar.append(picker);
  main.replaceChildren(el('header', { class: 'team-intro' },
    el('div', { class: 'team-path' }, back, el('span', { class: 'crumb' }, '› ' + team.name), pager),
    el('div', { class: 'team-title' }, el('h1', { title: team.name }, team.name), summon(team.command), department(team)),
    el('div', { class: 'team-caption' }, counts(team), workflows.length === 1 && " · " + workflows[0].name, !team.flow && !workflows.length && " · Drawn from this team's folders"),
    bar), ...pages);
}

function tabs(pages) {
  const show = (picked, focus) => buttons.forEach((one, i) => {
    one.setAttribute('aria-selected', String(i === picked));
    one.tabIndex = i === picked ? 0 : -1;
    pages[i][1].hidden = i !== picked;
    const picker = bar.querySelector('select');
    if (picker) picker.hidden = picked !== 0;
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
  const bar = el('div', { class: 'team-tabs' }, list);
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
