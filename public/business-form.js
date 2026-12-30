import { guardDraft, mayDiscard } from './ui.js';

// Settings forms stay on the page, so changing the address would throw a draft away.
export function guardSettings(form) {
  const field = form.querySelector('input, textarea');

  // Saving disables the controls. Return focus to the same one when the save
  // finishes, unless they moved on.
  if (field && !form.matches('.content-editor')) form.addEventListener('submit', () => {
    const on = document.activeElement;
    const finished = new MutationObserver(() => {
      if (field.disabled) return;
      finished.disconnect();
      if (form.contains(on) && document.activeElement === document.body) on.focus({ preventScroll: true });
    });
    finished.observe(field, { attributeFilter: ['disabled'] });
  }, true);

  const unguard = guardDraft(form.dirty);
  return guardPage(() => {
    if (form.dirty() && !mayDiscard()) return false;
    unguard();
    return true;
  });
}

export function guardPage(mayLeave) {
  const entry = window.navigation?.currentEntry;
  const here = location.href;
  const state = history.state;
  return () => {
    if (location.href === here) return false; // back at the form after Cancel
    if (!mayLeave()) {
      // hashchange arrives after Back or a link has already changed the address.
      if (entry && entry.index >= 0 && entry.index !== navigation.currentEntry.index) history.go(entry.index - navigation.currentEntry.index);
      else history.pushState(state, '', here);
      return false;
    }
    return true;
  };
}
