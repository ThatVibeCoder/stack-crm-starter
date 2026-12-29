import { mayDiscard } from './ui.js';

// Business stays on the page, so changing the address would throw the form away.
export function guardBusiness(form, me) {
  const name = form.querySelector('input');
  const color = form.querySelector('select');
  let saved = me.account;
  const dirty = () => name.value !== saved.name || color.value !== saved.color;

  // Saving disables all three controls. Return focus to the same one when the save
  // finishes, unless they moved on.
  form.addEventListener('submit', () => {
    const on = document.activeElement;
    const finished = new MutationObserver(() => {
      if (name.disabled) return;
      finished.disconnect();
      if (name.value === me.account.name && color.value === me.account.color) saved = me.account;
      if (form.contains(on) && document.activeElement === document.body) on.focus({ preventScroll: true });
    });
    finished.observe(name, { attributeFilter: ['disabled'] });
  }, true);

  const unload = (event) => { if (dirty()) event.preventDefault(); };
  addEventListener('beforeunload', unload);
  const entry = window.navigation?.currentEntry;
  const here = location.href;
  const state = history.state;
  return () => {
    if (location.href === here) return false; // back at the form after Cancel
    if (dirty() && !mayDiscard()) {
      // hashchange arrives after Back or a link has already changed the address.
      if (entry && entry.index >= 0 && entry.index !== navigation.currentEntry.index) history.go(entry.index - navigation.currentEntry.index);
      else history.pushState(state, '', here);
      return false;
    }
    removeEventListener('beforeunload', unload);
    return true;
  };
}
