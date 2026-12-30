// What someone else changes shows up by itself, without a refresh, within a few seconds.
// Ask for lists again when the server's mark moves or a new day changes what's due.
import { get } from './server.js';
import { button, current, el, today, unsaved } from './ui.js';

const OFTEN = 5_000;
const RESTING = 30_000; // nobody has touched this window for five minutes, so go easy on the free plan
const FIVE_MINUTES = 300_000;

// Both the regular check and coming back to the tab can spot a changed sign-in.
export async function checkSession(path, me, firstCheck = false) {
  if (document.querySelector('.signed-out')) return;
  try {
    const now = await get(path);
    if (path !== '/me' || (now.email === me.email && now.role === me.role)) return now;
  } catch (error) {
    if (error.status !== 401 && error.status !== 403) throw error;
  }
  signedOut(me, firstCheck);
}

// Keep the draft in this tab, out of sight until the same person signs back in.
function signedOut(me, firstCheck) {
  if (document.querySelector('.signed-out')) return;
  document.querySelector('.content-editor')?.signedOut();
  document.querySelectorAll('video').forEach(video=>video.pause());
  document.querySelectorAll('.content-preview').forEach(box=>box.dispose?.());
  const draft = unsaved();
  const title = document.title;
  const here = location.hash;
  document.title = 'Not open';
  const note = el('p', { role: 'status' }, draft ? 'Sign in again in another tab, then come back here to finish what you typed.' : 'Your sign-in ended.');
  const box = el('dialog', { class: 'signed-out dialog-body', oncancel: (event) => event.preventDefault(), onkeydown: (event) => event.stopPropagation() },
    el('h1', {}, draft ? 'Your sign-in ended' : 'Not open'), note, button('Try again', async () => {
      if (!draft) return location.reload();
      const now = await get('/me').catch(() => null);
      if (!now || now.email !== me.email || now.role !== me.role) {
        note.textContent = 'Sign in as the same person in another tab, then try again.';
        return;
      }
      box.close();
      box.remove();
      document.title = title;
      document.querySelector('.content-editor')?.signedIn();
      if (location.hash !== here) dispatchEvent(new HashChangeEvent('hashchange'));
      await current.refreshLate();
    }));
  document.body.append(box);
  box.showModal();
  // If even a freshly reloaded page is refused, wait for the person to try again.
  if (!draft && !(firstCheck && performance.getEntriesByType('navigation')[0]?.type === 'reload')) location.reload();
}

export function watch(onChange, me) {
  let seen;
  let missed = false; // an answer never came, so something may have changed without us knowing
  let touched = Date.now();
  for (const kind of ['pointermove', 'keydown', 'focus']) addEventListener(kind, () => { touched = Date.now(); }, { passive: true });
  const look = async () => {
    try {
      if (!document.hidden) {
        const latest = await checkSession('/latest', me, seen === undefined);
        if (!latest) return;
        const { mark } = latest;
        const now = today() + mark;
        if (missed || (seen !== undefined && now !== seen)) await onChange();
        seen = now; // after the refresh, so one that failed is tried again
        missed = false;
      }
    } catch {
      missed = true;
    } finally {
      setTimeout(look, missed || Date.now() - touched > FIVE_MINUTES ? RESTING : OFTEN);
    }
  };
  look();
}
