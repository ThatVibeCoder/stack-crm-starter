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

// A teammate as a small round mark with their initials. Each name always gets the same color. The name itself goes beside it.
const TINTS = ['blue', 'teal', 'purple', 'pink', 'amber', 'green'];
export function face(name) {
  const words = name.trim().split(/\s+/);
  const initials = [words[0], words.length > 1 ? words.at(-1) : ''].map((word) => [...word][0] ?? '').join('').toUpperCase();
  const tint = TINTS[[...name].reduce((sum, letter) => sum + letter.codePointAt(0), 0) % TINTS.length];
  return el('span', { class: `face ${tint}`, 'aria-hidden': 'true', 'data-initials': initials });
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
// For a card or a row, where the full date would be too much: "Jan 5", with the year only when it isn't close by.
export const daysTo = (date) => Math.round((Date.parse(`${date.slice(0, 10)}T00:00:00Z`) - Date.parse(`${today()}T00:00:00Z`)) / 86_400_000);
export const monthDay = (date) => new Date(`${date.slice(0, 10)}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...Math.abs(daysTo(date)) > 300 && { year: 'numeric' } });
export const moment = (value) => new Date(value).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
export const money = (value) => `$${Number(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2, trailingZeroDisplay: 'stripIfInteger' })}`;
// Rounded once it is long: $128K.
export const shortMoney = (value) => (value < 100_000 ? money(Math.round(value)) : `$${Number(value).toLocaleString('en-US', { notation: 'compact', maximumFractionDigits: 1 })}`);
// For searching: "renee" finds "Ren\u00e9e".
export const plain = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
export const today = () => new Date().toLocaleDateString('en-CA');

export function heading(title, about, ...actions) {
  return el('div', { class: 'heading' }, el('div', {}, el('h1', {}, title), about && el('p', { class: 'quiet' }, about)), el('div', { class: 'actions' }, actions));
}

// Gets the latest for whichever screen is open now. A form can outlive the screen it was opened from:
// pressing Back leaves it open, and the save must then show on the screen they landed on. app.js fills this in.
// `refreshLate` is for when nobody asked for it just now, such as when a slow save ends.
export const current = { refresh: async () => {}, refreshLate: async () => {} };

// After a save, the screen catches up. If only that part fails, say the save worked, so nobody saves it twice.
export async function catchUpAfterSave(run) {
  try { await run(); } catch { toast("It is saved, but this screen couldn't update. Refresh the page to see it.", true); }
}

// Waits until nothing is being pressed. Redrawing a button halfway through a click loses the click.
let pressing = false;
let presses = 0;
let waiting = [];
let soon;
function release() {
  clearTimeout(soon);
  soon = setTimeout(() => { pressing = false; waiting.forEach((go) => go()); waiting = []; }, 60); // the click itself comes just after
}
addEventListener('pointerdown', () => { clearTimeout(soon); pressing = true; presses++; }, true); // a second press must not be ended by the first one's timer
addEventListener('pointerup', release, true);
addEventListener('pointercancel', release, true);
addEventListener('pointermove', (event) => { if (pressing && event.pointerType === 'mouse' && !event.buttons) release(); }, true); // let go outside the window
addEventListener('blur', () => { if (pressing) release(); });
// Now and then a browser never says the button was let go. Ten seconds is longer than any click.
export function handsOff() {
  if (!pressing) return Promise.resolve();
  const press = presses;
  return new Promise((go) => { waiting.push(go); setTimeout(() => { if (press === presses) pressing = false; go(); }, 10_000); });
}

// When the button someone pressed is gone, the keyboard goes to the screen, not to nowhere.
export function keepKeyboard() {
  if (document.activeElement === document.body) document.getElementById('main').focus({ preventScroll: true });
}

// Redraws part of a screen and puts the keyboard back on the same person or button.
export function keepFocus(box, redraw) {
  const on = box.contains(document.activeElement) ? document.activeElement : null;
  const id = on?.closest('[data-id]')?.dataset.id;
  const label = on?.textContent;
  const line = on?.dataset.line; // a line of history, where "Show older" leaves the keyboard
  redraw();
  if (!on || document.activeElement === on) return;
  if (on.isConnected) { on.focus({ preventScroll: true }); return; }
  const sameLine = line && box.querySelector(`[data-line="${line}"]`);
  if (sameLine) { sameLine.tabIndex = -1; sameLine.focus({ preventScroll: true }); return; }
  const person = id && [...box.querySelectorAll('[data-id]')].find((node) => node.dataset.id === id);
  const same = id ? (person?.matches('button, a') ? person : person?.querySelector('button, a')) : [...box.querySelectorAll('button, a')].find((node) => node.textContent === label);
  (same ?? document.getElementById('main')).focus({ preventScroll: true }); // what they were on is gone, so stay on this screen
}

// Runs something when a button is pressed, and stops a double press from doing it twice.
export function button(label, run, className = '') {
  const node = el('button', { type: 'button', class: className, onclick: async () => {
    node.disabled = true;
    try { await run(); } catch (error) { toast(error.message, true); } finally { node.disabled = false; }
  } }, label);
  return node;
}

export const mayDiscard = () => confirm('Close without saving what you typed?');

// A dialog and a Settings form can both have unsaved changes.
const drafts = new Set();
export const unsaved = () => [...drafts].some((dirty) => dirty());
const warn = (event) => { if (unsaved()) event.preventDefault(); };
export function guardDraft(dirty) {
  drafts.add(dirty);
  addEventListener('beforeunload', warn);
  return () => {
    drafts.delete(dirty);
    if (!drafts.size) removeEventListener('beforeunload', warn);
  };
}

// Opens a dialog. `isDirty` can ask before typed text is thrown away.
export function openDialog(title, content, isDirty = () => false, onClose) {
  const dialog = document.getElementById('dialog');
  dialog.unguard?.(); // replacing one form with another in the same box
  const unguard = guardDraft(() => dialog.open && isDirty());
  dialog.unguard = () => { unguard(); onClose?.(); dialog.unguard = null; };
  dialog.onclose = () => { if (!dialog.open) dialog.unguard?.(); };
  document.body.append(document.getElementById('toast'));
  const mayClose = () => !isDirty() || mayDiscard();
  dialog.mayClose = mayClose;
  dialog.oncancel = (event) => { if (!mayClose()) event.preventDefault(); };
  dialog.replaceChildren(
    el('div', { class: 'dialog-top' }, el('h2', { id: 'dialog-title' }, title),
      el('button', { type: 'button', class: 'plain', 'aria-label': 'Close', onclick: () => mayClose() && dialog.close() }, 'Close')),
    el('div', { class: 'dialog-body' }, content),
  );
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0; // it is the same box each time, and would open where the last one was left
}
// For a link inside a dialog: closes it, unless they'd rather keep what they typed.
export function leaveDialog() {
  const dialog = document.getElementById('dialog');
  if (!dialog.mayClose()) return false;
  closeDialog();
  return true;
}
export function closeDialog() {
  document.body.append(document.getElementById('toast'));
  document.getElementById('dialog').close();
}

export function ask(title, text, yes, run, { no = 'Cancel', look = 'danger' } = {}) {
  // If they closed this and opened something else while it was saving, leave that alone.
  const close = () => { if (box.isConnected) closeDialog(); };
  const box = el('div', {}, el('p', {}, text),
    el('div', { class: 'form-end' }, el('span', { class: 'push' }), button(no, closeDialog), button(yes, async () => { await run(close); close(); keepKeyboard(); }, look)));
  openDialog(title, box);
}
