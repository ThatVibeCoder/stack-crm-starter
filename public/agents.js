// Your agent teams: departments, their teams, who is on each one and what they can do.
// It shows what is in agent-teams.json. `npm run teams` writes that file from your departments folder.
import { el, heading } from './ui.js';

const skillsOf = (team) => [team, ...team.members].flatMap((one) => one.skills);
const many = (number, what) => `${number} ${what}${number === 1 ? '' : 's'}`;

export async function agentsScreen(main) {
  const answer = await fetch('/agent-teams.json').catch(() => null);
  if (!answer?.ok) throw new Error("Your agent teams couldn't be loaded. Check your internet and try again.");
  const { example, departments } = await answer.json();
  const teams = departments.flatMap((one) => one.teams.map((team) => ({ ...team, department: one.name })));
  const total = (number, what) => el('div', {}, el('b', {}, number), el('span', {}, what));
  const cards = el('div', { class: 'agent-teams' });
  const choose = (picked) => {
    for (const one of choices.children) one.setAttribute('aria-pressed', String(one.dataset.name === picked));
    cards.replaceChildren(...teams.filter((team) => !picked || team.department === picked).map(card));
  };
  const choice = (label, name, number) => el('button', { type: 'button', 'data-name': name, onclick: () => choose(name) }, `${label} ${number}`);
  const choices = el('div', { class: 'departments', role: 'group', 'aria-label': 'Departments' }, choice('All', '', teams.length), departments.map((one) => choice(one.name, one.name, one.teams.length)));
  main.replaceChildren(...[
    heading('Agent teams', 'The AI teams that work here, and what each one can do.'),
    example && el('p', { class: 'made-up' }, 'These teams are examples. To see your own, tell Claude: "Show my agent teams on the Agent teams page."'),
    el('div', { class: 'totals' }, total(departments.length, 'Departments'), total(teams.length, 'Teams'), total(teams.flatMap((one) => one.members).length, 'Members'), total(teams.flatMap(skillsOf).length, 'Skills')),
    choices, cards].filter(Boolean));
  choose('');
}

function card(team) {
  return el('details', { class: 'agent-team' },
    el('summary', {},
      el('h2', {}, team.name),
      el('span', { class: 'tags' }, team.command && el('code', {}, team.command), el('span', {}, team.department)),
      team.about && el('span', { class: 'about' }, team.about),
      el('span', { class: 'has' }, [team.members.length > 0 && many(team.members.length, 'member'), many(skillsOf(team).length, 'skill')].filter(Boolean).join(', '))),
    el('div', { class: 'members' }, team.skills.length > 0 && member({ name: 'The whole team', about: '', skills: team.skills }), team.members.map(member)));
}
const member = ({ name, about, skills }) => el('section', {}, el('h3', {}, name), about && el('p', {}, about),
  skills.length > 0 && el('ul', {}, skills.map((skill) => el('li', {}, el('code', {}, skill.name), skill.about && el('span', {}, skill.about)))));
