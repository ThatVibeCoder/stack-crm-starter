// Small helpers every screen uses. Text always goes in as text, never as HTML,
// so nothing typed into a client's name or notes can run as code.
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key === 'class') node.className = value;
    else if (key in node && key !== 'list') node[key] = value;
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.flat().filter((child) => child !== null && child !== undefined && child !== false));
  return node;
}

let toastTimer;
export function toast(message, bad = false) {
  const box = document.getElementById('toast');
  // A dialog covers the page, so the message has to sit inside it to be seen.
  (document.querySelector('dialog[open]') ?? document.body).append(box);
  box.textContent = message;
  box.classList.toggle('bad', bad);
  box.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { box.hidden = true; }, bad ? 9000 : 4000);
}

export const day = (value) => value && new Date(`${value.slice(0, 10)}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
export const moment = (value) => new Date(value).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
export const money = (value) => `$${Number(value).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
// For searching: "renee" finds "Ren\u00e9e".
export const plain = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
export const today = () => new Date().toLocaleDateString('en-CA');

export function heading(title, about, ...actions) {
  return el('div', { class: 'heading' }, el('div', {}, el('h1', {}, title), about && el('p', { class: 'quiet' }, about)), el('div', { class: 'actions' }, actions));
}

// After a save, the screen catches up. If only that part fails, say the save worked, so nobody saves it twice.
export async function catchUpAfterSave(run) {
  try { await run(); } catch { toast("It is saved, but this screen couldn't update. Refresh the page to see it.", true); }
}

// Runs something when a button is pressed, and stops a double press from doing it twice.
export function button(label, run, className = '') {
  const node = el('button', { type: 'button', class: className, onclick: async () => {
    node.disabled = true;
    try { await run(); } catch (error) { toast(error.message, true); } finally { node.disabled = false; }
  } }, label);
  return node;
}

// Opens a dialog. `isDirty` can ask before typed text is thrown away.
export function openDialog(title, content, isDirty = () => false) {
  const dialog = document.getElementById('dialog');
  document.body.append(document.getElementById('toast'));
  const mayClose = () => !isDirty() || confirm('Close without saving what you typed?');
  dialog.oncancel = (event) => { if (!mayClose()) event.preventDefault(); };
  dialog.replaceChildren(
    el('div', { class: 'dialog-top' }, el('h2', { id: 'dialog-title' }, title),
      el('button', { type: 'button', class: 'plain', 'aria-label': 'Close', onclick: () => mayClose() && dialog.close() }, 'Close')),
    el('div', { class: 'dialog-body' }, content),
  );
  if (!dialog.open) dialog.showModal();
}
export function closeDialog() {
  document.body.append(document.getElementById('toast'));
  document.getElementById('dialog').close();
}

export function ask(title, text, yes, run, { no = 'Cancel', look = 'danger' } = {}) {
  openDialog(title, el('div', {}, el('p', {}, text),
    el('div', { class: 'form-end' }, el('span', { class: 'push' }), button(no, closeDialog), button(yes, async () => { await run(); closeDialog(); }, look))));
}
