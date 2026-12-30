// A small line chart of what happened each week, drawn here so the app needs no chart package.
import { day, el } from './ui.js';

const WEEK = 7 * 86_400_000;
const stamp = (date) => Date.parse(date + 'T00:00Z');
const svg = (tag, attrs, ...inside) => {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  node.append(...inside);
  return node;
};

// How many dates fall in each of the last weeks, oldest first. The last week ends today.
export function perWeek(dates, today, weeks = 12) {
  const counts = Array(weeks).fill(0);
  for (const date of dates) {
    const ago = Math.floor((stamp(today) - stamp(date)) / WEEK);
    if (ago >= 0 && ago < weeks) counts[weeks - 1 - ago]++;
  }
  return counts;
}

// A smooth line that never bends past a real number, so a quiet week can't look like less than none.
function curve(points) {
  const slope = points.slice(1).map(([x, y], i) => (y - points[i][1]) / (x - points[i][0]));
  const lean = points.map((_, i) => {
    const [a, b] = [slope[i - 1], slope[i]];
    if (a === undefined || b === undefined) return a ?? b;
    return a * b <= 0 ? 0 : 2 * a * b / (a + b);
  });
  return points.reduce((path, [x, y], i) => {
    if (!i) return `M${x} ${y}`;
    const [px, py] = points[i - 1], third = (x - px) / 3;
    return `${path}C${px + third} ${py + lean[i - 1] * third} ${x - third} ${y - lean[i] * third} ${x} ${y}`;
  }, '');
}

// `lines` is two or fewer of { label, counts }. The first is filled, the second is dashed, so color is never the only difference.
export function weekChart(lines, today) {
  const weeks = lines[0].counts.length;
  const most = Math.max(...lines.flatMap(({ counts }) => counts));
  const top = Math.max(4, Math.ceil(most / 4) * 4);
  const at = (i) => day(new Date(stamp(today) - (weeks - i) * WEEK + 86_400_000).toISOString().slice(0, 10)).split(',')[0];
  const drawing = svg('svg', { viewBox: '0 0 1000 100', preserveAspectRatio: 'none', 'aria-hidden': 'true' },
    svg('defs', {}, svg('linearGradient', { id: 'chart-fade', x1: 0, x2: 0, y1: 0, y2: 1 },
      svg('stop', { offset: 0, class: 'fade-from' }), svg('stop', { offset: 1, class: 'fade-to' }))));
  lines.forEach(({ counts }, n) => {
    const path = curve(counts.map((count, i) => [1000 * i / (weeks - 1), 100 - 100 * count / top]));
    if (!n) drawing.append(svg('path', { d: path + 'V100H0Z', fill: 'url(#chart-fade)' }));
    drawing.append(svg('path', { d: path, class: n ? 'line second' : 'line' }));
  });
  const words = lines.map(({ label, counts }) => `${label}: ${counts.reduce((sum, count) => sum + count, 0)}`).join('. ');
  return el('div', { class: 'week-chart' },
    el('div', { class: 'chart-key', 'aria-hidden': 'true' }, lines.map(({ label }, n) => el('span', { class: n ? 'second' : '' }, label))),
    el('div', { class: 'chart-plot', role: 'img', 'aria-label': `The last ${weeks} weeks. ${words}.` },
      el('div', { class: 'chart-scale', 'aria-hidden': 'true' }, [top, top / 2, 0].map((number) => el('span', {}, number))),
      drawing,
      el('div', { class: 'chart-weeks', 'aria-hidden': 'true' }, lines[0].counts.map((_, i) => el('div', {},
        el('p', {}, el('b', {}, 'Week of ' + at(i)), lines.map(({ label, counts }) => el('span', {}, `${label} ${counts[i]}`))),
        el('span', {}, at(i)))))));
}
