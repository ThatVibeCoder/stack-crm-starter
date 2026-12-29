// `npm run teams -- ../my-company/departments`: reads your agent teams from their folder and writes what the Agent teams page shows.
// It reads names and descriptions, and a team's flow.json if it has one: the picture of how that team works. It never shows
// the rest of a file, and changes nothing in that folder.
// The folder is remembered on this computer, so later it's only `npm run teams`, and `npm start` does it by itself.
import { existsSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT, stopPlainly } from './lib.mjs';
import { Refusal } from '../src/refusal.js';

const REMEMBERED = `${ROOT}.teams-folder`;
const SHOWN = `${ROOT}public/agent-teams.json`;

const folders = (path) => (existsSync(path) ? readdirSync(path, { withFileTypes: true }) : [])
  .filter((one) => one.isDirectory() && !/^[._]/.test(one.name) && one.name !== 'node_modules').map((one) => one.name).sort();
// The title on its page, like "# Content Team", or else the folder's name in words.
const titled = (folder, read) => (read?.title && read.title.length <= 40 && /^[\p{L}\p{N}]/u.test(read.title) ? read.title : inWords(folder));
const inWords = (name) => name.replace(/[-_]+/g, ' ').replace(/^./, (letter) => letter.toUpperCase());

// A description says what it does, and then when Claude should use it. People only need the first part.
const whatItDoes = (text) => (text.split(/(?<=[.!?]["')]?) (?=(?:Use|Do not use|Don't use|Not for|NOT for|Trigger)\b)/)[0]).slice(0, 400);
// The name and description at the top of a page, between the two --- lines.
export function about(text) {
  const top = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? '';
  const read = (key) => {
    const found = new RegExp(`^${key}:[ \\t]*(.*(?:\\r?\\n[ \\t]+.*)*)`, 'm').exec(top)?.[1] ?? '';
    return found.replace(/^[>|][+-]?\s*/, '').replace(/\s+/g, ' ').trim().replace(/^(["'])(.*)\1$/, '$2').replace(/\\"/g, '"');
  };
  return { title: /^# +(.+?)\s*$/m.exec(text)?.[1] ?? '', name: read('name'), description: whatItDoes(read('description')) };
}
// A folder's own page: SKILL.md, the page named after the folder, or its README.
function page(path) {
  const file = ['SKILL.md', `${basename(path)}.md`, 'README.md'].map((name) => join(path, name)).find((one) => existsSync(one));
  return file ? { file: basename(file), ...about(readFileSync(file, 'utf8')) } : null;
}
const skillsIn = (path) => folders(join(path, 'skills')).filter((name) => existsSync(join(path, 'skills', name, 'SKILL.md')))
  .map((name) => { const read = page(join(path, 'skills', name)); return { name: read.name || name, about: read.description }; });

// A team's flow.json: phases (the boxes), nodes (the steps inside them) and edges (the arrows). docs/your-company-folder.md has an example.
// Only the parts the picture uses are kept, so nothing else in the file reaches the page.
export function checkFlow(flow) {
  const listOf = (key, needed) => {
    const list = flow?.[key] ?? [];
    if (!Array.isArray(list) || (needed && !list.length)) throw new Error(`It needs a list called "${key}"${needed ? ' with at least one in it' : ''}.`);
    if (list.some((one) => !one || typeof one !== 'object')) throw new Error(`Everything in "${key}" goes between { and }.`);
    return list;
  };
  const keep = (one, where, needed, others) => {
    for (const key of needed) if (typeof one[key] !== 'string' || !one[key].trim()) throw new Error(`One of the "${where}" has no "${key}".`);
    for (const key of others) if (one[key] !== undefined && typeof one[key] !== 'string') throw new Error(`In "${where}", "${key}" has to be words between quotes.`);
    return Object.fromEntries([...needed, ...others].filter((key) => one[key]).map((key) => [key, one[key]]));
  };
  const phases = listOf('phases', true).map((one) => keep(one, 'phases', ['id', 'label'], ['color']));
  const nodes = listOf('nodes', true).map((one) => keep(one, 'nodes', ['id', 'phase', 'label'], ['sub', 'icon', 'badge', 'detail']));
  const ids = [...phases, ...nodes].map((one) => one.id);
  const twice = ids.find((id, i) => ids.indexOf(id) !== i);
  if (twice) throw new Error(`The id "${twice}" is used twice.`);
  for (const step of nodes) if (!phases.some((phase) => phase.id === step.phase)) throw new Error(`The step "${step.id}" is in the phase "${step.phase}", which isn't in "phases".`);
  const edges = listOf('edges').map((one) => {
    const edge = keep(one, 'edges', ['from', 'to'], ['label']);
    for (const end of [edge.from, edge.to]) if (!ids.includes(end)) throw new Error(`An arrow uses "${end}", which isn't the id of a step or a phase.`);
    if (edge.from === edge.to) throw new Error(`An arrow goes from "${edge.from}" to itself.`);
    return one.dashed === true ? { ...edge, dashed: true } : edge;
  });
  return { phases, nodes, edges };
}
// A file that can't be used is no reason to stop: say why, and the page draws that team from its folders.
function flowIn(path, where, say) {
  if (!existsSync(join(path, 'flow.json'))) return {};
  try {
    let flow;
    const text = readFileSync(join(path, 'flow.json'), 'utf8').replace(/^\uFEFF/, '');
    try { flow = JSON.parse(text); } catch { throw new Error("It isn't valid JSON. A missing or extra comma or quote is the usual reason."); }
    return { flow: checkFlow(flow) };
  } catch (error) {
    say(`${where}/flow.json wasn't used, so that team's picture is drawn from its folders. ${error.message}`);
    return {};
  }
}

export function readTeams(folder, say = console.log) {
  return folders(folder).map((department) => ({
    name: inWords(department),
    teams: folders(join(folder, department)).map((team) => {
      const path = join(folder, department, team);
      const front = page(path);
      const members = folders(path).filter((name) => name !== 'skills').map((name) => ({ name, path: join(path, name), read: page(join(path, name)) }))
        .filter(({ path: one, read }) => read?.file === `${basename(one)}.md` || read?.file === 'SKILL.md' || skillsIn(one).length)
        .map(({ name, path: one, read }) => ({ name: titled(name, read), about: read?.description ?? '', skills: skillsIn(one) }));
      return { name: titled(team, front), command: front?.file === 'SKILL.md' ? `/${front.name || team}` : '', about: front?.description ?? '', skills: skillsIn(path), members, ...flowIn(path, `${department}/${team}`, say) };
    }).filter((team) => team.about || team.command || team.members.length || team.skills.length || team.flow),
  })).filter((department) => department.teams.length);
}

const count = (departments) => {
  const teams = departments.flatMap((one) => one.teams);
  const members = teams.flatMap((one) => one.members);
  return [[departments.length, 'department'], [teams.length, 'team'], [members.length, 'member'], [[...teams, ...members].flatMap((one) => one.skills).length, 'skill']]
    .map(([many, what]) => `${many} ${what}${many === 1 ? '' : 's'}`).join(', ');
};

// With no folder given, uses the remembered one. Gives null if there is none yet.
export function updateTeams(given, { remembered = REMEMBERED, shown = SHOWN, say = console.log } = {}) {
  const folder = given ? resolve(given) : existsSync(remembered) ? readFileSync(remembered, 'utf8').trim() : '';
  if (!folder) return null;
  if (!existsSync(folder) || !statSync(folder).isDirectory()) throw new Refusal(400, `There's no folder at ${folder}. Give the one your teams are in, like: npm run teams -- ../my-company/departments`);
  const departments = readTeams(folder, say);
  if (!departments.length) throw new Refusal(400, `No agent teams found in ${folder}. It looks for department/team/member/skills/skill/SKILL.md, so give the folder that holds the departments.`);
  const text = `${JSON.stringify({ departments }, null, 1)}\n`;
  if (!existsSync(shown) || readFileSync(shown, 'utf8') !== text) writeFileSync(shown, text);
  if (given) writeFileSync(remembered, `${folder}\n`);
  return count(departments);
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.on('uncaughtException', stopPlainly);
  const found = updateTeams(process.argv[2]);
  if (!found) throw new Refusal(400, 'Which folder are your teams in? Say it once, like: npm run teams -- ../my-company/departments');
  console.log(`The Agent teams page now shows ${found}. The online copy shows it after the next publish.`);
}
