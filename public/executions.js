// One row per run. Keep the filters when another report arrives.
import { el, heading, keepFocus, moment, openDialog } from './ui.js';
import { sheet } from './sheet.js';

const results = ['Running', 'Done', 'Needs a person', 'Failed', 'No finish reported'];
const result = row => el('strong', { class: 'run-result', 'data-result': row.result }, row.result);
const seconds = row => row.finished_at ? Math.max(0, Math.floor((Date.parse(row.finished_at) - Date.parse(row.started_at)) / 1000)) : null;
function duration(row) {
  const n = seconds(row);
  if (n === null) return '–';
  if (n < 60) return n ? n + 's' : '<1s';
  const minutes = Math.floor(n / 60);
  return minutes < 60 ? minutes + 'm ' + n % 60 + 's' : Math.floor(minutes / 60) + 'h ' + minutes % 60 + 'm';
}
function log(row) {
  const url = URL.parse(row.url);
  return url && ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password
    ? el('a', { class: 'run-log', href: url.href, target: '_blank', rel: 'noopener noreferrer' }, 'Open log') : '–';
}
function details(row) {
  openDialog(row.name, el('div', { class: 'run-details' },
    el('p', {}, result(row), ' · ', row.team),
    el('p', { class: 'quiet' }, moment(row.started_at), row.finished_at && ' · ' + duration(row)),
    el('p', { class: 'run-note' }, row.note || 'No note reported.'),
    row.url && log(row)));
}

export function lastRun(job, row) {
  if (!row) return el('div', { class: 'quiet' }, job.type === 'schedule' ? 'Scheduled job hasn’t reported yet' : 'No runs reported');
  return el('a', { class: 'last-run', href: '#agents/_executions/' + job.id },
    result(row), el('span', {}, moment(row.started_at)));
}

const columns = [
  { key: 'name', label: 'What ran', value: row => row.name },
  { key: 'result', label: 'Result', value: row => row.result, show: result },
  { key: 'team', label: 'Team', value: row => row.team },
  { key: 'started', label: 'Started', value: row => row.started_at, show: row => moment(row.started_at) },
  { key: 'duration', label: 'Duration', value: seconds, show: duration, number: true },
  { key: 'note', label: 'Note', value: row => row.note, show: row => row.note.split(/[\r\n]/, 1)[0] || '–' },
  { key: 'log', label: 'Log or result', value: row => row.url, show: log },
];

export function executionPage(main, links, jobs = [], automation = '') {
  const title = heading('Executions', 'Example runs. Open a row for the full note.', links);
  const filters = el('div', { class: 'run-filters' });
  const box = el('div', { class: 'runs' });
  const picked = { automation, team: '', result: '' };
  let rows;
  function table() {
    const shown = rows.filter(row => Object.entries(picked).every(([key, value]) => !value || row[key] === value));
    const open = row => el('button', { type: 'button', 'data-id': row.id, onclick: () => details(row) }, row.name);
    const { scrollLeft, scrollTop } = box.firstChild ?? {};
    keepFocus(box, () => {
      if (!shown.length) {
        const message = rows.length ? 'No runs match these filters.' : 'No reports yet. See docs/your-company-folder.md to report a run.';
        box.replaceChildren(el('div', { class: 'list' }, el('p', { class: 'empty' }, message)));
      } else {
        const next = sheet('executions', columns, shown, open, table);
        box.replaceChildren(next);
        if (scrollLeft || scrollTop) next.scrollTo(scrollLeft, scrollTop);
      }
    });
  }
  function filter(key, label, options) {
    return el('select', { 'aria-label': label, onchange: event => {
      picked[key] = event.target.value;
      if (key === 'automation') history.replaceState(history.state, '', '#agents/_executions' + (picked[key] ? '/' + picked[key] : ''));
      table();
    } }, el('option', { value: '' }, 'All ' + label.toLowerCase() + 's'),
    Array.from(options, ([value, name]) => el('option', { value, selected: picked[key] === value }, name)));
  }
  title.querySelector('p').hidden = true;
  main.replaceChildren(el('header', {}, title), filters, box);
  return (runs, example) => {
    rows = runs;
    title.querySelector('p').hidden = !example;
    const names = new Map();
    for (const row of rows) if (row.automation && !names.has(row.automation)) names.set(row.automation, row.name);
    for (const job of jobs) if (job.id) names.set(job.id, job.name);
    if (picked.automation && !names.has(picked.automation)) names.set(picked.automation, picked.automation);
    const teams = new Set(rows.map(row => row.team));
    if (picked.team) teams.add(picked.team);
    filters.replaceChildren(filter('automation', 'Automation', names),
      filter('team', 'Team', [...teams].sort().map(team => [team, team])),
      filter('result', 'Result', results.map(name => [name, name])));
    table();
  };
}
