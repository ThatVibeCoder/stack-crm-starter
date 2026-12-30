// Draws how a team works: a column for each phase, its steps as cards inside, and arrows between them.
// Drag to move it, scroll to zoom, or use the buttons, two fingers, or + and -, and press a step to read it.
import { el } from './ui.js';
import { icon, icons } from './icons.js';

const [WIDE, PAD, HEAD, STEP, SIDE, DOWN, EDGE] = [264, 10, 42, 66, 76, 104, 20];
const COLORS = ['blue', 'purple', 'amber', 'pink', 'teal', 'green', 'red', 'gray'];
const ALSO = { sky: 'blue', violet: 'purple', rose: 'pink', lime: 'green', slate: 'gray' };
export function colorOf(color, i) {
  const name = ALSO[color] ?? color;
  return `var(--${COLORS.includes(name) ? name : COLORS[i % COLORS.length]})`;
}
const between = (low, value, high) => Math.min(high, Math.max(low, value));
const svg = (tag, props, ...children) => {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(props)) node.setAttribute(key, value);
  node.append(...children);
  return node;
};

// Where everything goes, for this many boxes side by side. In a tree, the first box sits alone on top of the others.
function layOut({ phases, nodes, tree }, across) {
  const gap = tree ? 8 : 26;
  const parts = new Map();
  const tops = [];
  let bottom = -DOWN;
  const rows = tree ? [phases.slice(0, 1)] : [];
  for (let i = rows.length; i < phases.length; i += across) rows.push(phases.slice(i, i + across));
  const widest = Math.max(...rows.map((row) => row.length));
  const boxes = rows.flatMap((phasesHere, row) => {
    const top = bottom + DOWN;
    tops.push(top);
    const placed = phasesHere.map((phase, i) => {
      const col = tree && !row ? (widest - 1) / 2 : i;
      const steps = nodes.filter((step) => step.phase === phase.id);
      const left = col * (WIDE + SIDE);
      const height = HEAD + (steps.length ? steps.length * (STEP + gap) - gap : 24) + PAD;
      const place = { row, col, phase: phase.id, boxLeft: left, boxRight: left + WIDE, middle: left + WIDE / 2 };
      parts.set(phase.id, { ...place, boxTop: top, index: -1, first: true, last: true, left, right: left + WIDE, top, bottom: top + height, y: top + HEAD / 2 });
      steps.forEach((step, index) => {
        const at = top + HEAD + index * (STEP + gap);
        parts.set(step.id, { ...place, boxTop: top, index, first: !index, last: index === steps.length - 1, left: left + PAD, right: left + WIDE - PAD, top: at, bottom: at + STEP, y: at + STEP / 2 });
      });
      return { ...phase, steps, left, top, height };
    });
    bottom = Math.max(...placed.map((box) => box.top + box.height));
    if (!tree) for (const box of placed) { box.height = bottom - top; parts.get(box.id).bottom = bottom; }
    return placed;
  });
  const lane = (row) => (row < tops.length ? tops[row] : bottom + DOWN) - DOWN / 2; // the free space above a row, or under the last one
  return { boxes, parts, lane, bottom, right: widest * (WIDE + SIDE) - SIDE };
}

// The corners an arrow goes through, and where its words sit. It goes around the boxes, never behind a step.
function route(from, to, lane, tree, nth, under) {
  if (tree) {
    const side = to.row > 1 ? [[-SIDE / 2, lane(1)], [-SIDE / 2, lane(to.row)]] : [];
    return { line: [[from.middle, from.bottom], [from.middle, lane(1)], ...side, [to.middle, lane(to.row)], [to.middle, to.top]] };
  }
  const own = from.phase === to.phase;
  if (own ? to.index === from.index + 1 : from.col === to.col && to.row === from.row + 1 && from.last && to.first) {
    return { line: [[from.middle, from.bottom], [to.middle, to.top]], words: [from.middle + 10, (from.bottom + to.top) / 2], beside: true };
  }
  if (from.row === to.row && to.col === from.col + 1 && from.last && to.first) {
    const y = from.boxTop + HEAD / 2; // one phase to the next: straight across, level with their names
    return { line: [[from.boxRight + 6, y], [to.boxLeft - 5, y]], words: [(from.boxRight + to.boxLeft) / 2, y - 13], above: true };
  }
  if (from.row === to.row && from.col !== to.col && to.col !== from.col + 1) {
    const y = lane(from.row + 1) - DOWN / 2 + 26 + under * 26; // under the columns, the longest way around lowest
    const [out, into] = [from.middle + 26 + under * 12, to.middle - 26 - under * 12];
    return { line: [[out, lane(from.row + 1) - DOWN / 2 + 4], [out, y], [into, y], [into, lane(from.row + 1) - DOWN / 2 + 5]], words: [(out + into) / 2, y] };
  }
  if (from.row === to.row && to.col === from.col + 1) return { curve: true, line: [[from.right, from.y], [to.left, to.y]], words: [(from.boxRight + to.boxLeft) / 2, (from.y + to.y) / 2] };
  const apart = (nth % 5) * 7 - 14; // so arrows that share a way around don't sit on top of each other
  const out = from.boxRight + SIDE / 2 + apart;
  if (from.col === to.col && (own || to.boxLeft === 0)) return { line: [[from.right, from.y], [out, from.y], [out, to.y], [to.right, to.y]], words: [out, (from.y + to.y) / 2] };
  const into = to.boxLeft - SIDE / 2 + apart;
  // Keep returning arrows above forward arrows so both labels have room.
  const y = lane(to.row > from.row ? to.row : to.row + 1) + (to.row > from.row ? 19 : -19) + apart / 3;
  return { line: [[from.right, from.y], [out, from.y], [out, y], [into, y], [into, to.y], [to.left, to.y]], words: [into + (out - into) * (0.35 + (nth % 3) * 0.15), y] };
}
function pathOf({ line, curve }) {
  const [[x1, y1], ...rest] = line;
  if (curve) { const [[x2, y2]] = rest; return `M${x1} ${y1}C${x1 + 60} ${y1} ${x2 - 60} ${y2} ${x2} ${y2}`; }
  let path = `M${x1} ${y1}`;
  rest.forEach(([x, y], i) => {
    const next = rest[i + 1];
    if (!next) { path += `L${x} ${y}`; return; }
    const [px, py] = line[i];
    const [before, after] = [Math.hypot(x - px, y - py), Math.hypot(next[0] - x, next[1] - y)];
    const round = Math.min(12, before / 2, after / 2);
    if (!round) return;
    path += `L${x - ((x - px) / before) * round} ${y - ((y - py) / before) * round}Q${x} ${y} ${x + ((next[0] - x) / after) * round} ${y + ((next[1] - y) / after) * round}`;
  });
  return path;
}

export function flowPicture(flow, name) {
  const { phases, nodes, edges = [], tree } = flow;
  const stage = el('div', { class: 'flow-stage' });
  const panel = el('div', { class: 'flow-panel', 'aria-live': 'polite', hidden: true });
  const canvas = el('div', { class: 'flow-canvas', tabIndex: 0, role: 'group', 'aria-label': `How ${name} works. Tab goes through the steps. The arrow keys move the picture, + and - zoom, and 0 shows all of it.` }, stage, panel);
  const percent = el('span', { class: 'percent' }, '100%');
  const tool = (sign, label, run) => el('button', { type: 'button', 'aria-label': label, title: label, onclick: run }, sign);
  const labelOf = (id) => [...nodes, ...phases].find((one) => one.id === id)?.label;
  let view = { zoom: 1, x: 0, y: 0 };
  let size = { left: 0, top: 0, wide: 1, high: 1 };
  let parts = new Map();
  let across = 0, width = 0, height = 0, picked = '';
  const viewport = svg('rect', { class: 'map-window', 'vector-effect': 'non-scaling-stroke' });
  const map = svg('svg', { class: 'flow-map', 'aria-hidden': 'true' });
  // The canvas arrow keys provide the same movement without a pointer.
  function panMap(event) {
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(map.getScreenCTM().inverse());
    move(canvas.clientWidth / 2 - point.x * view.zoom, canvas.clientHeight / 2 - point.y * view.zoom);
  }
  map.addEventListener('pointerdown', (event) => {
    if (event.button) return;
    map.setPointerCapture(event.pointerId);
    panMap(event);
  });
  map.addEventListener('pointermove', (event) => { if (map.hasPointerCapture(event.pointerId)) panMap(event); });

  function move(x, y, zoom = view.zoom) {
    // Some of it always stays in sight, so it can't get lost.
    view = { zoom, x: between(60 - (size.left + size.wide) * zoom, x, canvas.clientWidth - 60 - size.left * zoom), y: between(60 - (size.top + size.high) * zoom, y, canvas.clientHeight - 60 - size.top * zoom) };
    stage.style.transform = `translate(${view.x}px, ${view.y}px) scale(${zoom})`;
    viewport.setAttribute('x', -view.x / zoom);
    viewport.setAttribute('y', -view.y / zoom);
    viewport.setAttribute('width', canvas.clientWidth / zoom);
    viewport.setAttribute('height', canvas.clientHeight / zoom);
    percent.textContent = `${Math.round(zoom * 100)}%`;
  }
  function zoomBy(times, x = canvas.clientWidth / 2, y = canvas.clientHeight / 2) {
    const zoom = between(0.2, view.zoom * times, 2);
    move(x - ((x - view.x) * zoom) / view.zoom, y - ((y - view.y) * zoom) / view.zoom, zoom);
  }
  // How much of the top is behind the team's name and tabs. The picture can be dragged there, but never starts there.
  const headOf = () => {
    const intro = canvas.closest('.agents')?.querySelector('.team-intro');
    return intro ? Math.max(0, intro.getBoundingClientRect().bottom - canvas.getBoundingClientRect().top) : 0;
  };
  // `all` shows the whole picture. Without it, a tall one starts at the top at a size you can read.
  function fit(all) {
    // Fit either above the controls or between them, whichever keeps the steps larger.
    const frame = canvas.getBoundingClientRect();
    const tools = canvas.parentNode.querySelector('.flow-tools').getBoundingClientRect();
    const mini = map.getBoundingClientRect();
    const left = tools.right - frame.left;
    const right = mini.width ? mini.left - frame.left : frame.width;
    const head = headOf();
    canvas.style.setProperty('--head', `${head}px`);
    const above = Math.min(tools.top, mini.height ? mini.top : tools.top) - frame.top - head;
    const scale = (w, h) => Math.min(1.15, w / size.wide, h / size.high);
    const betweenTools = scale(right - left, frame.height - head);
    const aboveTools = scale(frame.width, above);
    const whole = Math.max(aboveTools, betweenTools);
    const zoom = all ? whole : Math.max(0.95, whole);
    const inset = betweenTools > aboveTools;
    const middle = inset ? (left + right) / 2 : frame.width / 2;
    const height = inset ? frame.height - head : above;
    const x = Math.max(zoom > whole ? left : 0, middle - size.wide * zoom / 2);
    move(x - size.left * zoom, head + Math.max(0, (height - size.high * zoom) / 2) - size.top * zoom, zoom);
  }
  // Moves the picture just enough to see this step, and not behind the panel.
  function bring(id) {
    const part = parts.get(id);
    let [right, bottom] = [canvas.clientWidth - 16, canvas.clientHeight - 16];
    if (!panel.hidden) { if (panel.offsetWidth > canvas.clientWidth * 0.7) bottom = panel.offsetTop - 12; else right = panel.offsetLeft - 12; }
    const nudge = (from, to, end, start = 16) => (from < start ? start - from : Math.min(0, Math.max(end - to, start - from)));
    move(view.x + nudge(view.x + part.left * view.zoom, view.x + part.right * view.zoom, right),
      view.y + nudge(view.y + part.top * view.zoom, view.y + Math.min(part.bottom, part.top + STEP) * view.zoom, bottom, headOf() + 16));
  }

  function pick(id) {
    picked = id;
    for (const one of stage.querySelectorAll('[data-step]')) one.setAttribute('aria-pressed', String(one.dataset.step === id));
    panel.hidden = !id;
    if (!id) return;
    const one = nodes.find((step) => step.id === id) ?? phases.find((phase) => phase.id === id);
    const next = tree ? [] : edges.filter((edge) => edge.from === id && labelOf(edge.to));
    panel.replaceChildren(...[
      el('div', { class: 'flow-panel-top' }, el('h2', {}, one.label), el('button', { type: 'button', class: 'plain', onclick: close }, 'Close')),
      one.phase && el('p', { class: 'quiet' }, labelOf(one.phase)),
      one.sub && one.sub !== one.detail && el('p', {}, one.sub),
      el('p', {}, one.detail || (one.sub ? '' : 'Nothing more is written about this one yet.')),
      next.length > 0 && el('p', { class: 'quiet' }, `Next: ${next.map((edge) => labelOf(edge.to) + (edge.label ? ` (${edge.label})` : '')).join(', ')}`),
    ].filter(Boolean));
    panel.scrollTop = 0;
    bring(id);
  }
  const stepOf = (id) => [...stage.querySelectorAll('[data-step]')].find((one) => one.dataset.step === id);
  function close() {
    const was = stepOf(picked);
    pick('');
    was?.focus({ preventScroll: true });
  }

  const stepButton = (step, part, box) => {
    const node = el('button', { type: 'button', class: 'flow-step', 'data-step': step.id, 'aria-pressed': 'false', onclick: () => pick(step.id) },
      el('span', { class: 'flow-icon' }, icon(icons.includes(step.icon) ? step.icon : 'step')),
      el('span', { class: 'flow-words' }, el('strong', {}, step.label), step.sub && el('span', {}, step.sub)),
      step.badge && el('span', { class: 'flow-badge' }, step.badge));
    Object.assign(node.style, { left: `${part.left - box.left - 1}px`, top: `${part.top - box.top - 1}px`, width: `${WIDE - PAD * 2}px`, height: `${STEP}px` }); // 1 is the box's own border
    return node;
  };
  function draw() {
    const placed = layOut(flow, across);
    parts = placed.parts;
    const seen = { left: 0, top: 0, right: placed.right, bottom: placed.bottom };
    const see = (x, y, room = 0) => { seen.left = Math.min(seen.left, x - room); seen.right = Math.max(seen.right, x + room); seen.top = Math.min(seen.top, y); seen.bottom = Math.max(seen.bottom, y); };
    const boxes = placed.boxes.map((box, i) => {
      const title = [el('strong', {}, box.label), box.note && el('span', {}, box.note)].filter(Boolean);
      const node = el('section', { class: 'flow-box', 'aria-label': box.label },
        box.detail ? el('button', { type: 'button', class: 'flow-head', 'data-step': box.id, 'aria-pressed': 'false', onclick: () => pick(box.id) }, title) : el('div', { class: 'flow-head' }, title),
        box.steps.length ? box.steps.map((step) => stepButton(step, parts.get(step.id), box)) : el('p', { class: 'quiet' }, tree ? 'No skills listed' : 'No steps yet'));
      node.style.setProperty('--dot', colorOf(box.color, i));
      Object.assign(node.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${WIDE}px`, height: `${box.height}px` });
      return node;
    });
    const words = [];
    const shown = edges.filter((edge) => parts.has(edge.from) && parts.has(edge.to));
    const far = (edge) => Math.abs(parts.get(edge.to).col - parts.get(edge.from).col);
    const around = tree ? [] : shown.filter((edge) => {
      const [from, to] = [parts.get(edge.from), parts.get(edge.to)];
      return from.row === to.row && from.col !== to.col && to.col !== from.col + 1;
    }).sort((a, b) => far(a) - far(b));
    const under = (edge) => around.filter((one) => parts.get(one.from).row === parts.get(edge.from).row).indexOf(edge);
    const lines = shown.map((edge, i) => {
      const way = route(parts.get(edge.from), parts.get(edge.to), placed.lane, tree, i, under(edge));
      way.line.forEach(([x, y]) => see(x, y));
      if (edge.label && way.words) {
        const label = el('span', { class: way.beside ? 'flow-label beside' : way.above ? 'flow-label above' : 'flow-label' }, edge.label);
        Object.assign(label.style, { left: `${way.words[0]}px`, top: `${way.words[1]}px` });
        words.push(label);
        if (!way.beside) see(...way.words, 50);
      }
      return svg('path', { d: pathOf(way), class: edge.dashed ? 'flow-line dashed' : 'flow-line', 'marker-end': 'url(#flow-arrow)' });
    });
    const arrow = svg('marker', { id: 'flow-arrow', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 8, markerHeight: 8, orient: 'auto' }, svg('path', { d: 'M2 1L8 5L2 9' }));
    size = { left: seen.left - EDGE, top: seen.top - EDGE, wide: seen.right - seen.left + EDGE * 2, high: seen.bottom - seen.top + EDGE * 2 };
    map.setAttribute('viewBox', [size.left, size.top, size.wide, size.high].join(' '));
    map.replaceChildren(...placed.boxes.map((box) => svg('rect', {
      x: box.left, y: box.top, width: WIDE, height: box.height, rx: 24, fill: 'var(--edge)',
    })), viewport);
    stage.replaceChildren(...boxes, svg('svg', { 'aria-hidden': 'true' }, svg('defs', {}, arrow), ...lines), ...words);
  }

  new ResizeObserver(() => {
    if (!canvas.clientWidth || !canvas.clientHeight || (canvas.clientWidth === width && canvas.clientHeight === height)) return;
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    const fits = between(1, Math.floor((width / 0.95 - EDGE * 2 + SIDE) / (WIDE + SIDE)), phases.length);
    if (fits !== across) {
      const on = document.activeElement?.closest('.flow-stage [data-step]')?.dataset.step;
      across = fits;
      draw();
      if (on) stepOf(on)?.focus({ preventScroll: true });
    }
    fit();
    if (picked) pick(picked);
  }).observe(canvas);

  // One finger or the mouse moves it, two fingers zoom. A small wobble is still a press on a step.
  const fingers = new Map();
  let start, dragged = false;
  const lift = (event) => { fingers.delete(event.pointerId); if (!fingers.size) { canvas.classList.remove('moving'); setTimeout(() => { dragged = false; }); } };
  canvas.addEventListener('pointerdown', (event) => {
    if (event.button || panel.contains(event.target)) return;
    if (!fingers.size) { start = [event.clientX, event.clientY]; dragged = false; }
    fingers.set(event.pointerId, [event.clientX, event.clientY]);
  });
  canvas.addEventListener('pointermove', (event) => {
    const was = fingers.get(event.pointerId);
    if (!was) return;
    if (event.pointerType === 'mouse' && !event.buttons) { lift(event); return; } // let go outside the window
    const now = [event.clientX, event.clientY];
    const other = [...fingers].find(([id]) => id !== event.pointerId)?.[1];
    if (!dragged && !other && Math.hypot(now[0] - start[0], now[1] - start[1]) < 6) return;
    if (!dragged) { dragged = true; canvas.classList.add('moving'); }
    canvas.setPointerCapture(event.pointerId);
    fingers.set(event.pointerId, now);
    const share = other ? 2 : 1;
    move(view.x + (now[0] - was[0]) / share, view.y + (now[1] - was[1]) / share);
    if (other) {
      const box = canvas.getBoundingClientRect();
      const far = (one) => Math.max(20, Math.hypot(one[0] - other[0], one[1] - other[1]));
      zoomBy(far(now) / far(was), (now[0] + other[0]) / 2 - box.left, (now[1] + other[1]) / 2 - box.top);
    }
  });
  canvas.addEventListener('pointerup', lift);
  canvas.addEventListener('pointercancel', lift);
  canvas.addEventListener('click', (event) => { if (dragged) { event.preventDefault(); event.stopPropagation(); } }, true);
  // Scrolling zooms toward the mouse, and so does a pinch. Scrolling sideways, or with Shift, moves it.
  canvas.addEventListener('wheel', (event) => {
    if (panel.contains(event.target)) return;
    event.preventDefault();
    const pinch = event.ctrlKey || event.metaKey;
    if (!pinch && (event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY))) { move(view.x - (event.deltaX || event.deltaY), view.y); return; }
    const box = canvas.getBoundingClientRect();
    zoomBy(Math.exp(-between(-50, event.deltaY, 50) / (pinch ? 200 : 400)), event.clientX - box.left, event.clientY - box.top);
  }, { passive: false });
  canvas.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === 'Escape' && picked) { close(); return; }
    if (panel.contains(event.target)) return;
    const go = { ArrowLeft: () => move(view.x + 60, view.y), ArrowRight: () => move(view.x - 60, view.y), ArrowUp: () => move(view.x, view.y + 60), ArrowDown: () => move(view.x, view.y - 60),
      '+': () => zoomBy(1.2), '=': () => zoomBy(1.2), '-': () => zoomBy(1 / 1.2), 0: () => fit(true) }[event.key];
    if (go) { event.preventDefault(); go(); }
  });
  stage.addEventListener('focusin', (event) => { if (event.target.matches(':focus-visible')) bring(event.target.dataset.step); });

  return el('div', { class: 'flow' },
    canvas, map,
    el('div', { class: 'flow-tools' }, tool('+', 'Zoom in', () => zoomBy(1.2)),
      tool('−', 'Zoom out', () => zoomBy(1 / 1.2)), tool('Fit', 'Show all of it', () => fit(true)), percent));
}
