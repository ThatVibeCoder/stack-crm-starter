// The owner's plans: what a client on each one gets every month.
import { button, catchUpAfterSave, closeDialog, el, keepKeyboard, openDialog, toast } from './ui.js';
import { get, patch, post } from './server.js';

const inWords = (items) => items.map(({ name, monthly }) => `${monthly} ${name}`).join(', ');

export function plansDialog(plans, onSaved, straightToNew = false) {
  if (straightToNew) { planForm({}, onSaved); return; }
  openDialog('Plans', el('div', {},
    el('div', { class: 'list' }, plans.map((plan) => el('div', { class: 'row still' },
      el('span', { class: 'who' }, el('strong', {}, plan.name), el('span', {}, `${inWords(plan.items)} a month${plan.active ? '' : '. Not offered any more'}`)),
      button('Change', () => planForm(plan, onSaved))))),
    el('div', { class: 'form-end' }, el('span', { class: 'push' }), button('New plan', () => planForm({}, onSaved), 'main'))));
}

function planForm(plan, onSaved) {
  const isNew = !plan.id;
  const name = el('input', { name: 'name', value: plan.name ?? '', required: true, maxLength: 80, autocomplete: 'off' });
  const offered = el('input', { type: 'checkbox', checked: plan.active !== 0 });
  const rows = el('div', { class: 'plan-items' });
  const addRow = ({ name: what = '', monthly = 1 } = {}) => {
    const row = el('div', {},
      el('input', { 'aria-label': 'Kind of work', placeholder: 'Like Blog', value: what, maxLength: 80, autocomplete: 'off' }),
      el('input', { 'aria-label': 'How many a month', type: 'number', min: 1, max: 200, value: monthly }),
      button('Remove', () => { row.remove(); (rows.querySelector('input') ?? more).focus(); }, 'plain'));
    rows.append(row);
    return row;
  };
  (plan.items ?? [{}]).forEach(addRow);
  const more = button('Add a kind of work', () => addRow().querySelector('input').focus());
  const typed = () => ({ name: name.value.trim(), ...(!isNew && { active: offered.checked }),
    items: [...rows.children].map((row) => { const [what, many] = row.querySelectorAll('input'); return { name: what.value.trim(), monthly: Number(many.value) }; }) });
  const start = JSON.stringify(typed());
  const save = el('button', { type: 'submit', class: 'main' }, isNew ? 'Add plan' : 'Save');
  const form = el('form', { novalidate: true, onsubmit: async (event) => {
    event.preventDefault();
    // A line with a number but no name would be lost, and every client on the plan would be owed too little.
    for (const row of rows.children) {
      const what = row.querySelector('input');
      what.setCustomValidity(what.value.trim() ? '' : 'Type the kind of work, like Blog, or press Remove.');
      what.oninput = () => what.setCustomValidity('');
    }
    if (!form.reportValidity()) return;
    save.disabled = true;
    try {
      const saved = isNew ? await post('/plans', typed()) : await patch(`/plans/${plan.id}`, { version: plan.version, changes: typed() });
      if (form.isConnected) closeDialog();
      toast(isNew ? `${saved.name} is ready. Put a client on it to see their tasks.` : 'Saved.');
      await catchUpAfterSave(onSaved);
      keepKeyboard();
    } catch (error) {
      // Someone else changed it first, so start again from what is saved now.
      const latest = error.current && form.isConnected && (await get('/plans').catch(() => [])).find((other) => other.id === plan.id);
      if (latest) planForm(latest, onSaved);
      toast(error.message, true);
    } finally { save.disabled = false; }
  } },
  el('div', { class: 'grid' }, el('label', { class: 'wide' }, el('span', {}, 'Name'), name)),
  el('h3', {}, 'What they get each month'), rows, more,
  !isNew && el('label', { class: 'check' }, offered, 'Offer this plan to clients'),
  !isNew && el('p', { class: 'quiet' }, 'A change counts from each client\'s next month. The month they are in stays as it is.'),
  el('div', { class: 'form-end stay' }, el('span', { class: 'push' }), save));
  openDialog(isNew ? 'New plan' : plan.name, form, () => JSON.stringify(typed()) !== start);
  if (isNew) name.focus();
}
