// `npm run teams -- ../my-company/departments`: reads your agent teams from their folder and writes what the Agent teams page shows.
// It shows names and descriptions, and a team's flow.json if it has one: the picture of how that team works. A member with no
// description gets the first plain sentence on its page. Only the local owner gets the separate file reader. The folder stays untouched.
// The folder is remembered on this computer, so later it's only `npm run teams`, and `npm start` does it by itself.
// The list stays on this computer until the owner chooses `npm run teams -- online their@email`. `offline` takes that back.
import { closeSync, constants, fstatSync, mkdirSync, openSync, readSync, renameSync, cpSync, existsSync, lstatSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT, stopPlainly } from './lib.mjs';
import { Refusal } from '../src/refusal.js';

const REMEMBERED = `${ROOT}.teams-folder`;
// Git leaves this one out, so npm start can refresh it and a publish still finds nothing unsaved.
const SHOWN = `${ROOT}public/agent-teams.json`;
const ONLINE = `${ROOT}.teams-online`; // the email of the owner who chose to put the list online

// Keep the words outside public/ and the database. Only the local server imports this file.
const FILE_LIMIT = 128 * 1024;
const LIBRARY_LIMIT = 4 * 1024 * 1024;
// A setup note can mention a password without containing one. Keep such notes
// out of Files, but let the directory keep its usual summary and workflow.
const mentionsCredentials = (text) => /password|passwd|passphrase|(?:api|private|access)[ _-]?key|client[ _-]?secret|(?:auth|access|refresh)[ _-]?token|\b(?:key|pwd|secret|token|credential)\s+is\s/i.test(text);
const looksLikeSecret = (text) => /(?:key|password|passwd|passphrase|pwd|\bpass|secret|token|authorization|credential)["'\x60* \t]*[:=]|bearer\s+\S+|:\/\/[^/\s]+:[^/\s]+@|BEGIN [A-Z ]*PRIVATE KEY/i.test(text)
  || /(?:\b(?:sk[-_]|pk_live_|rk_live_|gh[pousr]_|github_pat_|xox[baprs]-|AKIA|ASIA|AIza|eyJ|glpat-|npm_|whsec_)[\w.-]{6,}|[A-Za-z0-9_+]{40,}|\b[a-fA-F0-9]{32,}\b)/.test(text);
const sensitive = (value) => mentionsCredentials(value) || looksLikeSecret(value);

// Replace atomically, including when the last readable file went away.
function writeLibrary(path, library) {
  const text = JSON.stringify(library);
  if (lstatSync(path, { throwIfNoEntry: false })?.isFile() && readFileSync(path, 'utf8') === text) return;
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = path + '.' + crypto.randomUUID() + '.tmp';
  writeFileSync(temporary, text, { flag: 'wx', mode: 0o600 });
  renameSync(temporary, path);
}

// Keep the original line numbers for warnings, even across a whole commented-out workflow.
const uncomment = (text, keepLines = false) => text.replace(/<!--[\s\S]*?(?:-->|$)/g, (note) => keepLines ? note.replace(/[^\n]/g, '') : '');
// Check the whole path from the vault or departments, without following links or reading files.
function vaultWords(folder) {
  if (!folder) return wordsOnly;
  const exists = (path) => [dirname(folder), folder].some((root) => {
    for (const part of path.split(/[/\\]/)) {
      if (!part || part === '..' || part.includes(':')) return false;
      root = join(root, part);
      try {
        const found = lstatSync(root, { throwIfNoEntry: false });
        if (!found || found.isSymbolicLink()) return false;
      } catch { return false; }
    }
    return true;
  });
  return (text) => wordsOnly(text, exists);
}
const spacing = (text) => text.replace(/[ \t]+/g, ' ').replace(/ +([.,;!?])/g, '$1').trim();
// Remove link destinations before shortening descriptions, and paths to files, which can name a client or a computer.
// Everyday words with a slash stay: 24/7, and/or, $500/month, /content-team.
function wordsOnly(text = '', exists) {
  return spacing(text.replace(/(!?)\[([^\]]*)\]\((?:[^()]|\([^()]*\))*\)/g, (_, image, label) => image ? '' : label)
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1')
    .replace(/<?(?:mailto:)?[^\s<>()\[\],;:@]+@[^\s<>()\[\],;:]*[\p{L}\d]>?/gu, '')
    .replace(/\b[a-z][a-z\d+.-]*:\/\/[^\s"'<>()[\]\x60]*(?<![.,;!?])/gi, 'a link')
    .replace(/(["'\x60])(?=[^"'\x60\n]*[/\\])[^"'\x60\n]*\.[A-Za-z]\w{0,5}\1/g, 'a file')
    // An unquoted folder can have spaces and dots, so nothing marks its end. Drop the rest of the line, unless it ends in a usual file type.
    .replace(/(["'\x60])(?:\/[^\s\x60\"'/]+\/|(?:~|[a-z]:)[/\\]).*?\1/gi, 'a file')
    .replace(/(?<![\w/\\.~:-])(?:\/[^\s"'<>()[\]\x60/]+\/|(?:~|[a-z]:)[/\\]).*?(?:\.(?:md|txt|csv|tsv|json|ya?ml|html?|pdf|docx?|xlsx?|pptx?|png|jpe?g|gif|svg|mp[34]|mov|zip|m?js|ts|py|sh|sql)(?=[\s,;.!?)]|$)|$)/gim, 'a file')
    // Follow the same separator through folders with spaces. Stop at a file ending before more words.
    .replace(/(?<![\w/\\.~:-])(?:(?:~|\.{1,2}|[A-Za-z]:)|\/[^\s"'<>()[\]\x60/]+)([/\\])(?:\.?[^\n"'<>()[\]\x60/\\.,;!?]+\1)*(?:[^\n"'<>()[\]\x60/\\.,;!?]+\.[A-Za-z]\w{0,5}(?![\w/\\])|[^\s"'<>()[\]\x60]*)(?<![.,;!?])/g, 'a file')
    .replace(/(?<![\w/\\.~:-])([^\s"'<>()[\]\x60/\\]+)[/\\][^\s"'<>()[\]\x60]*(?<![.,;!?])/g, (path, first) =>
      /[/\\]$|\.[A-Za-z]\w{0,5}$/.test(path) || first.toLowerCase() === 'departments' || exists?.(path) ? 'a file' : path));
}
const inWords = (name) => wordsOnly(name).replace(/[-_]+/g, ' ').replace(/^./, (letter) => letter.toUpperCase());
// The title at the top of its page, like "# Content Team", or else the folder's name in words.
const titled = (folder, read) => (read?.title && read.title.length <= 40 && /^[\p{L}\p{N}]/u.test(read.title) ? read.title : inWords(folder));

// A description says what it does, and then when Claude should use it. People only need the first part.
const whatItDoes = (text) => (text.split(/(?<=[.!?]["')]?) (?=(?:Use|Do not use|Don't use|Not for|NOT for|Trigger)\b)/)[0]).slice(0, 400);
// The first plain sentence on a page, for a member with no description. Never from code, a table, a list, a quote or a heading.
function firstSentence(body, clean) {
  const text = body.replace(/^ {0,3}(`{3,}|~{3,})[\s\S]*?(^ {0,3}\1.*$|$(?![\s\S]))/gm, '\n').replace(/^ {0,3}#{1,6} .*$/gm, '\n');
  for (const block of text.split(/\n[ \t]*\n/)) {
    const lines = block.split('\n').filter((line) => line.trim());
    if (!lines.length || /^(\t| {2,}|\s*([-*+>|<=]( |$)|[>|<]|\d+[.)] |[-*_=]{3,}\s*$))/.test(lines[0])) continue;
    if (lines[0].startsWith('Each skill names the files it reads.')) continue;
    const list = lines.findIndex((line) => /^\s*([-*+] |\d+[.)] )/.test(line)); // a list can start right under a sentence
    const words = (list < 0 ? lines : lines.slice(0, list)).join('\n');
    if (/\|.*\|/.test(words.replace(/\[\[.*?\]\]/g, '')) || lines.some((line) => /^[\s|:-]*-[\s|:-]*$/.test(line))) continue;
    const plain = clean(words).replace(/\*\*|__|`/g, '').replace(/(^|\s)[*_](\S.*?)[*_](?=\W|$)/g, '$1$2').replace(/\s+/g, ' ').trim();
    const sentence = /^.*?(?<!\b(?:e\.g|i\.e|etc|vs))[.!?]["')]?(?= |$)/.exec(plain)?.[0];
    if (sentence && /\p{L}/u.test(sentence)) return sentence.slice(0, 400);
  }
  return '';
}
// The name and description at the top of a page, between the two --- lines, and its title if that comes first after them.
export function about(text, clean = wordsOnly) {
  text = uncomment(text);
  const [settings, top = ''] = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?=\r?\n|$)/.exec(text) ?? ['\uFEFF'.repeat(text.startsWith('\uFEFF'))];
  const read = (key) => {
    const found = (new RegExp(`^${key}:[ \\t]*(.*(?:\\r?\\n(?:[ \\t]+.*|(?=\\r?\\n)))*)`, 'm').exec(top)?.[1] ?? '').replace(/^[>|][+-]?\s*/, '').trim();
    if (/^".*"$/s.test(found)) return found.slice(1, -1).replace(/\\"/g, '"');
    return /^'.*'$/s.test(found) ? found.slice(1, -1).replaceAll("''", "'") : found;
  };
  const field = (key) => clean(read(key)).replace(/\s+/g, ' '); // Keep line endings until paths are gone.
  const body = text.slice(settings.length).replaceAll('\r\n', '\n').replace(/^(?:[ \t]*\n)+/, ''); // blank lines only: spaces before the first words can mean it's code
  const closed = !body.startsWith('---'); // settings that never end aren't words for people
  return { title: clean(/^ {0,3}# +(.+?)\s*$/.exec(body.split('\n', 1)[0])?.[1] ?? ''), name: field('name'), command: read('command'),
    purpose: field('purpose').slice(0, 400), description: whatItDoes(field('description')), first: closed ? firstSentence(body, clean) : '' };
}

// Reads the folder the owner chose and nothing outside it, also through links. What can't be read is named, and the rest carries on.
function reader(root, say, clean = wordsOnly, checkSecrets = true) {
  const top = realpathSync(root);
  const named = (path) => relative(root, path).replaceAll('\\', '/');
  const warned = new Set();
  const skip = (path, why) => {
    const note = `Not shown: ${named(path).split('/').some(sensitive) ? 'a private file' : named(path)}. ${why}`;
    if (!warned.has(note)) say(note);
    warned.add(note);
  };
  const within = (folder, path) => { const way = relative(folder, path); return !way || (way.split(sep)[0] !== '..' && !isAbsolute(way)); };
  const WHY = { EISDIR: "It's a folder, not a file.", EACCES: "This computer doesn't allow reading it.", EPERM: "This computer doesn't allow reading it.", ENOENT: "It's a link to something that isn't there.", ELOOP: "It's a link that goes in a circle." };
  const attempt = (path, run) => { try { return run(); } catch (error) { skip(path, WHY[error.code] ?? `It couldn't be read (${error.code ?? 'unknown reason'}).`); return null; } };
  const excluded = (name) => /^[._]/.test(name) || name === 'node_modules' || sensitive(name);
  const real = (path) => attempt(path, () => {
    const found = realpathSync(path);
    if (!within(top, found)) {
      skip(path, "It's a link to somewhere outside the folder you chose.");
      return null;
    }
    // A harmless-looking alias must not uncover a hidden folder or a skipped file.
    if (relative(top, found).split(sep).some(excluded)) {
      skip(path, 'The file or folder is hidden or may be private.');
      return null;
    }
    return found;
  });
  const has = (path) => lstatSync(path, { throwIfNoEntry: false }) !== undefined;
  const text = (path, save) => {
    const file = real(path);
    if (!file) return null;
    if (/\.md$/i.test(path) && !/\.md$/i.test(file)) { skip(path, 'The link does not point to a Markdown file.'); return null; }
    return attempt(path, () => {
      if (!statSync(file).isFile()) { skip(path, 'Only regular files can be read.'); return null; }
      const fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
      try {
        const info = fstatSync(fd);
        const limit = save ? FILE_LIMIT : 1024 * 1024; // The directory can still use a long guide or job list.
        if (!info.isFile() || info.nlink !== 1 || info.size > limit) {
          skip(path, 'Use a regular file up to ' + limit / 1024 + ' KB with no hard links.');
          return null;
        }
        const buffer = Buffer.alloc(info.size + 1);
        const size = readSync(fd, buffer);
        if (size !== info.size) { skip(path, 'It changed while being read.'); return null; }
        const value = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buffer.subarray(0, size));
        const privateText = save ? sensitive(value) : looksLikeSecret(value);
        if (value.includes('\0') || (checkSecrets && (privateText || named(path).split('/').some(sensitive)))) {
          skip(path, 'It may contain a key, password or binary data.');
          return null;
        }
        save?.({ path: basename(root) + '/' + named(path), updated: info.mtimeMs, text: value });
        return value;
      } finally { closeSync(fd); }
    });
  };
  let remaining = LIBRARY_LIMIT;
  const filesIn = (path, skills) => {
    if (!real(path)) return [];
    const files = [];
    const add = (file, skill) => {
      if (remaining <= 0 || files.length >= 64) { skip(file, 'The Files tab is full.'); return; }
      text(file, (item) => {
        if (skill) item.skill = skill;
        const bytes = Buffer.byteLength(JSON.stringify(item)) + 1;
        if (bytes > remaining) { skip(file, 'The Files tab is full.'); return; }
        remaining -= bytes;
        files.push(item);
      });
    };
    const names = readdirSync(path).filter((name) => !/^[._]/.test(name) && /\.md$/i.test(name));
    const priority = ['skill.md', 'team.md', basename(path).toLowerCase() + '.md', 'readme.md'];
    const rank = (name) => priority.includes(name.toLowerCase()) ? priority.indexOf(name.toLowerCase()) : priority.length;
    for (const name of names.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))) add(join(path, name));
    for (const skill of skills) add(skillPaths.get(skill), skill.name);
    return files;
  };
  const folders = (path) => (real(path) && attempt(path, () => readdirSync(path, { withFileTypes: true })) || []).filter((one) => {
    if (excluded(one.name)) return false;
    if (!one.isSymbolicLink()) return one.isDirectory();
    const link = join(path, one.name);
    const to = real(link);
    if (!to || !statSync(to).isDirectory()) return false;
    if (!within(to, realpathSync(path))) return true;
    skip(link, "It's a link back to a folder it is already in.");
    return false;
  }).map((one) => one.name).sort();
  // A folder's own page: SKILL.md, the page named after the folder, or its README.
  const page = (path, names = ['SKILL.md', `${basename(path)}.md`, 'README.md']) => {
    for (const file of names) {
      const read = has(join(path, file)) ? text(join(path, file)) : null;
      if (read !== null) return { file, ...about(read, clean) };
    }
    return null;
  };
  const skillPaths = new WeakMap();
  const skillsIn = (path) => (has(join(path, 'skills')) ? folders(join(path, 'skills')) : []).flatMap((name) => {
    const read = page(join(path, 'skills', name), ['SKILL.md']);
    if (!read) return [];
    const skill = { name: read.name || clean(name), about: read.description };
    skillPaths.set(skill, join(path, 'skills', name, 'SKILL.md'));
    return [skill];
  });
  return { filesIn, clean, skip, has, text, folders, page, skillsIn, named, attempt };
}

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
function flowIn(path, from, say) {
  const file = join(path, 'flow.json');
  const text = from.has(file) ? from.text(file) : null;
  if (text === null) return {};
  try {
    let flow;
    try { flow = JSON.parse(text.replace(/^\uFEFF/, ''), (_, value) => typeof value === 'string' ? from.clean(uncomment(value)) : value); }
    catch { throw new Error("It isn't valid JSON. A missing or extra comma or quote is the usual reason."); }
    return { flow: checkFlow(flow) };
  } catch (error) {
    say(`${from.named(file)} wasn't used, so that team's picture is drawn from its folders. ${error.message}`);
    return {};
  }
}

// Only numbered steps in a named workflow belong on the canvas. Skip notes and code samples.
function workflowsIn(path, from) {
  const file = join(path, 'team.md');
  if (!from.has(file)) return {};
  const workflows = [];
  let flow, phase, fence;
  const lines = uncomment(from.text(file) || '', true).split(/\r?\n/);
  for (const [i, line] of lines.entries()) {
    if (fence) { if (line.trim() === fence) fence = null; continue; }
    fence = /^ *(\x60{3,}|~{3,})/.exec(line)?.[1];
    if (fence) continue;
    if (/^#{1,2} /.test(line)) {
      const name = from.clean(/^## Workflow:\s*(.+)/i.exec(line)?.[1]);
      flow = phase = null;
      if (name) {
        flow = { name, phases: [], nodes: [], edges: [] };
        workflows.push(flow);
      }
      continue;
    }
    if (!flow) continue;
    if (/^###(?: |$)/.test(line)) {
      const label = from.clean(line.slice(3));
      phase = label ? { id: 'p' + i, label } : null;
      continue;
    }
    if (!/^\s*\d+[.)]/.test(line)) continue;
    const approve = /\[you approve\]\s*$/i;
    const step = /^\s*\d+\. +\*\*([^*]+)\*\* +(?:· +([^·]+?) +· +)?([^·\s].*)$/.exec(line.replace(approve, '').trimEnd());
    const member = from.clean(step?.[1]), skill = from.clean(step?.[2]), detail = from.clean(step?.[3]);
    if (!phase || !member || !detail || (step?.[2] && !skill)) {
      from.skip(file, 'Could not read workflow step on line ' + (i + 1) + '.');
      flow.last = null;
      continue;
    }
    if (flow.phases.at(-1) !== phase) flow.phases.push(phase);
    const id = 's' + i;
    flow.nodes.push({ id, phase: phase.id, label: skill || member, sub: skill ? member : '', detail, badge: approve.test(line) ? 'you' : '' });
    if (flow.last) flow.edges.push({ from: flow.last, to: id });
    flow.last = id;
  }
  const valid = workflows.filter((item) => item.nodes.length).map((item) => ({ name: item.name, ...checkFlow(item) }));
  return valid.length ? { workflows: valid } : {};
}

export function readTeams(folder, say = console.log, clean = vaultWords(folder), library) {
  // Apply the conservative check to each field before it could enter the shareable list.
  const from = reader(folder, say, (value) => sensitive(value) ? '' : clean(value));
  const memberPaths = new WeakMap();
  const membersOf = (path) => from.folders(path).filter((name) => name !== 'skills').flatMap((name) => {
    const one = join(path, name);
    const read = from.page(one);
    const skills = from.skillsIn(one);
    if (skills.length || (read && read.file !== 'README.md')) {
      const status = from.has(join(one, 'NOT-READY.md')) ? 'Not ready yet. ' : '';
      const member = { name: titled(name, read), about: (status + (read?.description || read?.first || '')).trim(), skills };
      memberPaths.set(member, one);
      return [member];
    }
    if (read) from.skip(one, `It only has a README. If it's a member, give it a page called ${name}.md.`);
    return [];
  });
  return from.folders(folder).filter((name) => name !== 'skills').map((department) => ({
    name: titled(department, from.page(join(folder, department), ['README.md'])).replace(/ +\/ +/g, ' '),
    teams: from.folders(join(folder, department)).filter((name) => name !== 'skills').flatMap((team) => {
      const path = join(folder, department, team);
      return from.attempt(path, () => {
        const front = from.page(path, ['SKILL.md', 'team.md', `${team}.md`, 'README.md']);
        const [skills, members, flow] = [from.skillsIn(path), membersOf(path), flowIn(path, from, say)];
        if (!front && !skills.length && !members.length && !flow.flow) { from.skip(path, 'It has no SKILL.md, team.md, README.md, members or skills.'); return []; }
        const template = front?.file === 'team.md';
        const command = front?.file === 'SKILL.md' ? `/${front.name || team}` : template && front.command;
        const result = { name: titled(team, front), command: !sensitive(command) && /^\/[a-zA-Z0-9_-]+$/.test(command) ? command : '',
          about: (template && front.purpose) || front?.description || '', skills, members, ...(from.has(join(path, 'flow.json')) ? flow : workflowsIn(path, from)) };
        if (library) {
          const files = [result, ...members].map((one) => from.attempt(path, () => from.filesIn(memberPaths.get(one) ?? path, one.skills)) ?? []);
          library.push({ names: [result, ...members].map((one) => one.name), files });
        }
        return [result];
      }) ?? [];
    }),
  })).filter((department) => department.teams.length);
}

// A deliberate, display-only list. No scripts, credentials, file locations or job output.
function automationList(folder, say, clean) {
  const file = join(folder, 'automations', 'index.json');
  const from = reader(folder, say, clean, false);
  if (!from.has(file)) return {};
  try {
    const data = JSON.parse(from.text(file));
    const ids = new Set();
    if (!Array.isArray(data.jobs)) throw new Error();
    const fields = ['id', 'name', 'purpose', 'type', 'when', 'runner', 'team', 'check'];
    const plain = (value) => typeof value === 'string' && value.trim() && value.length <= 200 &&
      !/[\r\n\\]|:\/\/|www\.|@|\b(?:password|token|secret|api[_ -]?key)\s*[:=]/i.test(value) && !sensitive(value) && clean(uncomment(value)) === spacing(value);
    const automations = data.jobs.flatMap((job, i) => {
      const id = typeof job?.id === 'string' && /^[a-z0-9-]{1,64}$/.test(job.id) ? job.id : '';
      if (!id || ids.has(id) || !['schedule', 'event'].includes(job.type) ||
        Object.keys(job).length !== fields.length || !fields.every((key) => plain(job[key]))) {
        say('Not shown: automation ' + (id || '#' + (i + 1)) + '. Check its ID and eight plain text fields in automations/index.json.');
        return [];
      }
      ids.add(id);
      return [Object.fromEntries(fields.map((key) => [key, job[key].trim()]))];
    });
    if (data.jobs.length && !automations.length) return { automationError: true };
    return { automations, shareAutomations: data.shareOnline === true };
  } catch {
    say('Check automations/index.json against docs/your-company-folder.md. No automations were added.');
    return { automationError: true };
  }
}

const count = (departments) => {
  const teams = departments.flatMap((one) => one.teams);
  const members = teams.flatMap((one) => one.members);
  return [[departments.length, 'department'], [teams.length, 'team'], [members.length, 'member'], [[...teams, ...members].flatMap((one) => one.skills).length, 'skill']]
    .map(([many, what]) => `${many} ${what}${many === 1 ? '' : 's'}`).join(', ');
};

const EXAMPLE = 'npm run teams -- "../My Company/departments"';
function teamsAt(folder, say, clean, library) {
  if (!existsSync(folder) || !statSync(folder).isDirectory()) throw new Refusal(400, `There's no folder at ${folder}. Give the one your teams are in, like: ${EXAMPLE}`);
  const deeper = readdirSync(folder).find((name) => name.toLowerCase() === 'departments' && statSync(join(folder, name), { throwIfNoEntry: false })?.isDirectory());
  if (deeper) throw new Refusal(400, `There's a departments folder inside that one. Use it instead: npm run teams -- "${join(folder, deeper)}"`);
  const departments = readTeams(folder, say, clean, library);
  if (!departments.length) throw new Refusal(400, `No agent teams found in ${folder}. It looks for department/team/member/skills/skill/SKILL.md, so give the folder that holds the departments.`);
  return departments;
}

// Without a vault, the CRM's own jobs can still go alongside the example teams.
// If the remembered one has no teams any more, the old list goes, so the page never shows teams that aren't there.
export function updateTeams(given, { remembered = REMEMBERED, shown = SHOWN, app = ROOT, files = join(dirname(remembered), '.local-database', 'agent-files.json'), say = console.log } = {}) {
  const folder = given ? resolve(given) : existsSync(remembered) ? readFileSync(remembered, 'utf8').trim() : '';
  const library = [];
  const clean = vaultWords(folder);
  const jobs = automationList(app, say, clean);
  if (!folder && existsSync(files)) writeLibrary(files, []);
  if (!folder && !jobs.automations && !jobs.automationError) {
    if (existsSync(shown) && JSON.parse(readFileSync(shown, 'utf8')).example) rmSync(shown);
    return null;
  }
  let departments;
  if (!folder) departments = JSON.parse(readFileSync(`${ROOT}public/agent-teams-example.json`, 'utf8')).departments;
  else try { departments = teamsAt(folder, say, clean, library); } catch (error) {
    if (!given) writeLibrary(files, []);
    if (given || !(error instanceof Refusal)) throw error;
    rmSync(shown, { force: true });
    throw new Refusal(400, `${error.message}\nSo your old list was cleared, and the page shows the examples until that folder has teams again.`);
  }
  const text = `${JSON.stringify({ example: !folder || undefined, departments, ...jobs }, null, 1)}\n`;
  if (!existsSync(shown) || readFileSync(shown, 'utf8') !== text) writeFileSync(shown, text);
  if (folder) writeLibrary(files, library);
  if (given) writeFileSync(remembered, `${folder}\n`);
  return (folder ? count(departments) : 'example teams') + (jobs.automations ? `, ${jobs.automations.length} automation(s) (${jobs.shareAutomations ? 'included with teams' : 'local only'})` : '');
}

const onlineFor = () => (existsSync(ONLINE) ? readFileSync(ONLINE, 'utf8').trim() : '');
// What a publish sends: a copy of public/, without the owner's list unless they chose to put it online. A copy, because npm start
// can write the list at any moment. `words` are for Cloudflare's tool, and `note` is for the owner.
export function publicFiles(copy) {
  if (!existsSync(SHOWN) && !existsSync(REMEMBERED)) return { words: [], note: '', tidy() {} };
  const folder = `.tmp/public-${copy}-${process.pid}`;
  const email = onlineFor();
  rmSync(`${ROOT}${folder}`, { recursive: true, force: true });
  cpSync(`${ROOT}public`, `${ROOT}${folder}`, { recursive: true, filter: (path) => basename(path) !== basename(SHOWN) });
  const list = `${ROOT}${folder}/${basename(SHOWN)}`;
  let sent = '';
  if (email && existsSync(SHOWN)) {
    // Existing permission to publish teams does not automatically include the jobs.
    const { example, departments, automations, shareAutomations } = JSON.parse(readFileSync(SHOWN, 'utf8'));
    const jobs = shareAutomations === true && Array.isArray(automations) ? { automations } : {};
    if (!example || jobs.automations) {
      writeFileSync(list, JSON.stringify({ example, departments, ...jobs }));
      sent = (example ? 'example teams' : count(departments)) + (jobs.automations ? ', including ' + automations.length + ' automation(s)' : ', no automations');
    }
  }
  return {
    words: ['--assets', folder, ...(sent ? ['--var', `TEAMS_FOR:${email}`] : [])],
    note: sent ? `INCLUDED: your own agent teams list goes online with this publish (${sent}), because you chose that. Everyone who can sign in to ${email}'s business can read it. To leave it out, stop here and run: npm run teams -- offline`
      : `Your own agent teams list is not included: ${email ? 'there is no list right now' : 'it stays on this computer'}. Online, the Agent teams page shows the examples.`,
    tidy: () => rmSync(`${ROOT}${folder}`, { recursive: true, force: true }),
  };
}

function run([first, ...more]) {
  if (first === 'offline' && !more.length) {
    rmSync(ONLINE, { force: true });
    return 'From the next publish on, your agent teams list stays on this computer. If it is online now, it stays there until that publish.';
  }
  if (first === 'online') {
    const email = more[0]?.toLowerCase() ?? '';
    if (more.length !== 1 || !/^[^\s@:]+@[^\s@:]+$/.test(email)) throw new Refusal(400, 'Which business is the list for? Add the email its owner signs in with, like: npm run teams -- online owner@example.com');
    writeFileSync(ONLINE, `${email}\n`);
    return `From the next publish on, your agent teams list goes online too, practice and real. Everyone who can sign in to ${email}'s business can read it, and no other business can. To take that back: npm run teams -- offline`;
  }
  if (more.length) throw new Refusal(400, `That is more than one folder: ${[first, ...more].map((one) => `"${one}"`).join(' and ')}. If the path has a space in it, put quotes around all of it, like: ${EXAMPLE}`);
  const found = updateTeams(first);
  if (!found) throw new Refusal(400, `Which folder are your teams in? Say it once, like: ${EXAMPLE}`);
  return `The Agent teams page now shows ${found}. ${onlineFor() ? 'The online copy shows it after the next publish, because you chose that.' : 'Only on this computer. To put it online too: npm run teams -- online, and the email you sign in with.'}`;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.on('uncaughtException', stopPlainly);
  console.log(run(process.argv.slice(2)));
}
