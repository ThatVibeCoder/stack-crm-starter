import { button, closeDialog, el, heading, openDialog, toast } from './ui.js';
import { get, patch, post } from './server.js';

const ROLES = { owner: 'Owner', member: 'Staff' };

export async function teamScreen(main, me) {
  const people = await get('/team');
  const again = () => teamScreen(main, me);
  const save = async (person, changes) => {
    try { await patch(`/team/${person.id}`, { version: person.version, changes }); toast('Saved.'); } catch (error) { toast(error.message, true); }
    await again();
  };
  main.replaceChildren(
    heading('Team', 'Online, a person also needs to be on the login list in Cloudflare. Turn them off in both places when they leave.', button('Add teammate', () => add(again), 'main')),
    el('div', { class: 'list' }, people.map((person) => el('div', { class: person.active ? 'row still' : 'row still off' },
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
  el('p', { class: 'quiet' }, 'Staff can do everything except import, export, the team list and deleting forever.'),
  el('div', { class: 'form-end' }, el('span', { class: 'push' }), el('button', { type: 'submit', class: 'main' }, 'Add teammate')));
  openDialog('New teammate', form, () => Boolean(name.value || email.value));
}
