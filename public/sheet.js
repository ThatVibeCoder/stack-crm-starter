// The table view of Leads and Clients, and the switch that picks it. Each person's choice stays in their browser.
import { el } from './ui.js';
import { icon } from './icons.js';

const spot = (me, screen) => me.key && `view:${me.key}:${screen}`;
const picked = new Map(); // for a private window, where the browser won't remember
export function viewOf(me, screen, first) {
  let saved;
  try { saved = localStorage.getItem(spot(me, screen)); } catch { /* use this visit's choice */ }
  return (picked.get(screen) ?? saved) === 'table' ? 'table' : first;
}

// `views` is two of [key, label, icon]. The first is what a new person sees.
export function viewSwitch(me, screen, views, redraw, maySwitch = () => true) {
  const now = viewOf(me, screen, views[0][0]);
  return el('div', { class: 'view-switch', role: 'group', 'aria-label': 'How to show them' }, views.map(([key, label, symbol]) =>
    el('button', { type: 'button', 'data-id': `view-${key}`, 'aria-pressed': String(key === now), onclick: () => {
      if (key === now || !maySwitch()) return;
      picked.set(screen, key);
      try { if (me.key) localStorage.setItem(spot(me, screen), key); } catch { /* it still changes for now */ }
      redraw();
    } }, icon(symbol), el('span', {}, label))));
}

const sorted = {}; // which column each screen is sorted by, for this visit
// `columns` is a list of { key, label, value, show, number }. `value` is what it sorts by, `show` is what you see.
// `open(row)` gives the link or button that opens a row. The whole row does the same.
export function sheet(screen, columns, rows, open, redraw) {
  const { key, down } = sorted[screen] ?? {};
  const by = columns.find((column) => column.key === key);
  const blank = (value) => value === '' || value === null || value === undefined;
  if (by) rows = [...rows].sort((a, b) => {
    const [x, y] = [by.value(a), by.value(b)];
    if (blank(x) || blank(y)) return blank(x) - blank(y); // empty ones stay last, either way round
    return (typeof x === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true, sensitivity: 'base' })) * (down ? -1 : 1);
  });
  const head = (column) => el('th', { scope: 'col', class: column.number ? 'number' : '', 'aria-sort': column !== by ? 'none' : down ? 'descending' : 'ascending' },
    el('button', { type: 'button', 'data-id': `sort-${column.key}`, onclick: () => {
      // Once for A to Z, again for Z to A, and a third time for the usual order.
      sorted[screen] = column !== by ? { key: column.key } : down ? undefined : { key: column.key, down: true };
      redraw();
    } }, column.label));
  return el('div', { class: 'list sheet', tabindex: '0', role: 'region', 'aria-label': 'Table' }, el('table', {},
    el('thead', {}, el('tr', {}, columns.map(head))),
    el('tbody', {}, rows.map((row) => {
      const opener = open(row);
      return el('tr', { onclick: (event) => { if (!event.target.closest('a, button') && !getSelection()?.toString()) opener.click(); } },
        columns.map((column, i) => (i ? el('td', { class: column.number ? 'number' : '' }, column.show ? column.show(row) : column.value(row)) : el('th', { scope: 'row' }, opener))));
    }))));
}
