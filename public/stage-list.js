// The owner's list of lead stages, on Settings. The server keeps the rules: see "stages" in src/data.js.
import { ask, button, catchUpAfterSave, closeDialog, current, el, handsOff, openDialog, toast } from './ui.js';
import { patch, post } from './server.js';

let me, list;
let drawn = '';     // what is on screen now, to tell whether anything changed
let moving = false; // a second press before the list is redrawn would be refused as someone else's change

export function stagesPart(person) {
  me = person;
  list = el('div', { class: 'list stage-list' });
  draw();
  return [el('div', { class: 'part' }, el('h2', {}, 'Lead stages'), button('Add stage', add)),
    el('p', { class: 'quiet' }, 'The columns on the Leads board, in this order.'), list];
}

export async function drawStages() {
  await handsOff();
  if (!list?.isConnected || drawn === JSON.stringify(me.stages)) return;
  const on = list.contains(document.activeElement) ? document.activeElement : null;
  draw();
  if (on) focusOn(on.closest('[data-id]').dataset.id, on.dataset.do);
}

// Back to the same button on the same stage. At the top or bottom, the arrow that still works.
function focusOn(id, what) {
  const row = [...list.querySelectorAll('[data-id]')].find((node) => node.dataset.id === id);
  const other = { up: 'down', down: 'up' }[what];
  const to = [what, other, 'rename'].map((name) => row?.querySelector(`[data-do="${name}"]:not(:disabled)`)).find(Boolean);
  (to ?? document.getElementById('main')).focus({ preventScroll: true });
}

function draw() {
  drawn = JSON.stringify(me.stages);
  const order = me.stages.filter((stage) => stage.kind === 'open').map((stage) => stage.id);
  list.replaceChildren(...me.stages.map((stage) => row(stage, order)));
}

function row(stage, order) {
  const at = order.indexOf(stage.id);
  const action = (what, words, label, run, look) => {
    const node = button(words, run, look);
    node.dataset.do = what;
    node.setAttribute('aria-label', label);
    return node;
  };
  const arrow = (up) => {
    const node = action(up ? 'up' : 'down', up ? 'Up' : 'Down', `Move ${stage.name} ${up ? 'up' : 'down'}`, () => move(stage, up, order));
    node.disabled = at === (up ? 0 : order.length - 1);
    return node;
  };
  const note = { won: "A lead moved here becomes a client. Can't be removed.", lost: "Can't be removed." }[stage.kind];
  return el('div', { class: 'row still', 'data-id': stage.id },
    el('div', { class: 'who' }, el('strong', { class: `stage ${stage.color}` }, stage.name), note && el('span', {}, note)),
    el('div', { class: 'actions' },
      action('rename', 'Rename', `Rename ${stage.name}`, () => rename(stage)),
      stage.kind === 'open' && [arrow(true), arrow(false), action('remove', 'Remove', `Remove ${stage.name}`, () => remove(stage), 'danger-text')]));
}

async function move(stage, up, order) {
  if (moving) return;
  moving = true;
  try {
    await post(`/stages/${stage.id}/move`, { up, order });
    await catchUpAfterSave(current.refresh);
  } catch (error) {
    await current.refresh().catch(() => {}); // show the order as it is now
    throw error;
  } finally {
    moving = false;
    focusOn(stage.id, up ? 'up' : 'down');
  }
}

// A box for one name. `save` sends it. It stays open if the server says no, so nothing typed is lost.
function nameBox(title, value, yes, save) {
  const name = el('input', { value, required: true, autocomplete: 'off' });
  const submit = el('button', { type: 'submit', class: 'main' }, yes);
  const form = el('form', { novalidate: true, onsubmit: async (event) => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    submit.disabled = true;
    try {
      await save(name.value);
      if (form.isConnected) closeDialog();
      toast('Saved.');
      await catchUpAfterSave(current.refresh);
    } catch (error) {
      toast(error.current ? `${error.message} It is called ${error.current.name} now.` : error.message, true);
      current.refresh().catch(() => {});
    } finally { submit.disabled = false; }
  } }, el('div', { class: 'grid' }, el('label', { class: 'wide' }, el('span', {}, 'Stage name'), name)), el('div', { class: 'form-end' }, el('span', { class: 'push' }), submit));
  openDialog(title, form, () => name.value !== value);
  name.focus();
}

const add = () => nameBox('New stage', '', 'Add stage', (name) => post('/stages', { name }));

function rename(stage) {
  let was = stage.name;
  nameBox(`Rename ${was}`, was, 'Save', async (name) => {
    try { await patch(`/stages/${stage.id}`, { was, name }); } catch (error) {
      if (error.current) was = error.current.name; // they have been told, so saving again is their choice
      throw error;
    }
  });
}

const remove = (stage) => ask(`Remove ${stage.name}?`, 'It comes off the board. The history keeps its name.', 'Remove stage', async (close) => {
  await post(`/stages/${stage.id}/remove`, { was: stage.name });
  close();
  toast('Removed.');
  await catchUpAfterSave(current.refresh);
});
