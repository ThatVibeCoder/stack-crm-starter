import { button, closeDialog, el, handsOff, heading, keepFocus, openDialog, toast } from './ui.js';
import { getFresh, patch, post } from './server.js';

const ROLES = { owner: 'Owner', member: 'Staff' };

let main, asked = 0, drawn;
export function teamScreen(box) {
  main = box;
  drawn = '';
  return reload();
}

export async function reload() {
  const mine = ++asked;
  const people = await getFresh('/team');
  await handsOff();
  const state = JSON.stringify(people);
  if (mine !== asked || !main.isConnected || drawn === state) return;
  drawn = state;
  keepFocus(main, () => draw(people));
}

function draw(people) {
  const again = () => { drawn = ''; return reload(); };
  const save = async (person, changes) => {
    try { await patch(`/team/${person.id}`, { version: person.version, changes }); toast('Saved.'); } catch (error) { toast(error.message, true); }
    await again();
  };
  main.replaceChildren(
    heading('Team', 'Online, a person also needs to be on the login list in Cloudflare. Turn them off in both places when they leave.', button('Add teammate', () => add(again), 'main')),
    el('div', { class: 'list' }, people.map((person) => el('div', { 'data-id': person.id, class: person.active ? 'row still' : 'row still off' },
      el('span', { class: 'who' }, el('strong', {}, person.name), el('span', {}, person.email)),
      el('span', { class: 'actions' },
        el('select', { 'aria-label': `Role for ${person.name}`, onchange: (e) => save(person, { role: e.target.value }) },
          Object.entries(ROLES).map(([value, label]) => el('option', { value, selected: value === person.role }, label))),
        button(person.active ? 'Turn off' : 'Turn on', () => save(person, { active: !person.active })))))));
}

function add(again) {
  const name = el('input', { required: true, autocomplete: 'off' });
  const email = el('input', { type: 'email', required: true, autocomplete: 'off' });
  const role = el('select', {}, el('option', { value: 'member' }, 'Staff'), el('option', { value: 'owner' }, 'Owner'));
  const form = el('form', { onsubmit: async (event) => {
    event.preventDefault();
    const submit = form.querySelector('[type=submit]');
    submit.disabled = true;
    try {
      await post('/team', { name: name.value, email: email.value, role: role.value });
      closeDialog();
      toast('Added. Now add their email to the login list in Cloudflare.');
      await again();
    } catch (error) { toast(error.message, true); } finally { submit.disabled = false; }
  } }, el('div', { class: 'grid' }, el('label', {}, el('span', {}, 'Name'), name), el('label', {}, el('span', {}, 'Email'), email), el('label', {}, el('span', {}, 'Role'), role)),
  el('p', { class: 'quiet' }, 'Staff can work with leads, clients, meetings and tasks. Only owners can change plans, setup steps, stages or the business, manage teammates, import, export or delete forever.'),
  el('div', { class: 'form-end' }, el('span', { class: 'push' }), el('button', { type: 'submit', class: 'main' }, 'Add teammate')));
  openDialog('New teammate', form, () => Boolean(name.value || email.value));
}
