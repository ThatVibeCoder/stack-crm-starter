// "Find anyone": looks through every lead and client from any screen.
import { el, plain, toast } from './ui.js';
import { changesSoFar, getFresh, isSaving, savesDone } from './server.js';
import { stageOf } from './stages.js';

const MOST = 12;
const digits = (text) => text.replace(/\D/g, '');

function matches(person, words) {
  const text = plain([person.name, person.business, person.email].join(' '));
  if (words.split(/\s+/).every((word) => text.includes(word))) return true;
  return /^[\d\s()+.-]+$/.test(words) && digits(words).length > 2 && digits(person.phone ?? '').includes(digits(words));
}

export function openFind(openPerson) {
  if (document.querySelector('dialog[open]')) return;
  let people = null, shown = [], at = 0, asOf = 0, opening = false;
  const list = el('div', { id: 'find-list', class: 'found', role: 'listbox', 'aria-label': 'People found' });
  const note = el('p', { class: 'found-note', role: 'status' });
  const input = el('input', { type: 'search', placeholder: 'Name, business, email or phone', autocomplete: 'off', role: 'combobox', 'aria-label': 'Find anyone', 'aria-controls': 'find-list', 'aria-expanded': 'true', oninput: () => { at = 0; draw(); }, onkeydown: keys });
  const box = el('dialog', { class: 'find-box', 'aria-label': 'Find anyone', onclick: (event) => { if (event.target === box) box.close(); }, onclose: () => { document.body.append(document.getElementById('toast')); box.remove(); } },
    el('div', { class: 'find-top' }, input, el('button', { type: 'button', class: 'plain', onclick: () => box.close() }, 'Close')), list, note);

  async function load() {
    const before = changesSoFar();
    const [clients, leads] = await Promise.all([getFresh('/clients'), getFresh('/leads')]);
    asOf = before;
    people = [...clients.map((record) => ({ table: 'clients', record })), ...leads.map((record) => ({ table: 'leads', record }))];
  }
  const failed = (error) => { if (box.isConnected) { box.close(); toast(error.message, true); } };

  async function pick(person) {
    if (opening) return;
    // Something was saved since this list was read, or still is being saved: wait for it, then open the latest.
    if (person.table === 'leads' && (isSaving() || asOf !== changesSoFar())) {
      opening = true;
      note.textContent = `Opening ${person.record.name}...`;
      try { await savesDone(); await load(); } catch (error) { failed(error); return; }
      if (!box.isConnected) return; // they closed this while waiting
      person = people.find(({ table, record }) => table === person.table && record.id === person.record.id);
      if (!person) { box.close(); toast("That lead isn't here any more. It may be in Trash.", true); return; }
    }
    box.close();
    openPerson(person.table, person.record);
  }

  function keys(event) {
    if (event.isComposing) return;
    // A search box spends the first Escape on clearing itself. One press should close this.
    if (event.key === 'Escape') { event.preventDefault(); box.close(); return; }
    if (!shown.length) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      at = (at + (event.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length;
      mark();
    } else if (event.key === 'Enter') { event.preventDefault(); pick(shown[at]); }
  }

  function mark() {
    [...list.children].forEach((row, index) => row.setAttribute('aria-selected', String(index === at)));
    if (shown.length) input.setAttribute('aria-activedescendant', `found-${at}`); else input.removeAttribute('aria-activedescendant');
    list.children[at]?.scrollIntoView({ block: 'nearest' });
  }

  function draw() {
    if (opening) return;
    const words = plain(input.value.trim());
    const all = people && words ? people.filter(({ record }) => matches(record, words)) : [];
    shown = all.slice(0, MOST);
    list.replaceChildren(...shown.map((person, index) => el('div', { id: `found-${index}`, role: 'option', onclick: () => pick(person) },
      el('span', { class: 'who' }, el('strong', {}, person.record.name), el('span', {}, person.record.business || person.record.email)),
      el('span', { class: 'kind' }, person.table === 'leads' ? `Lead, ${stageOf(person.record).name}` : `Client, ${person.record.status}`))));
    note.textContent = !people ? 'Opening...' : !words ? 'Start typing to look through your leads and clients.' : !all.length ? 'Nobody matches that.' : all.length > MOST ? `${all.length - MOST} more. Keep typing to narrow it down.` : '';
    mark();
  }

  document.body.append(box);
  box.showModal();
  input.focus();
  draw();
  load().then(draw).catch(failed);
}
