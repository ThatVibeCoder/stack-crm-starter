// What someone else changes shows up by itself, without a refresh, within a few seconds.
// Ask for lists again when the server's mark moves or a new day changes what's due.
import { get } from './server.js';
import { today } from './ui.js';

const OFTEN = 5_000;
const RESTING = 30_000; // nobody has touched this window for five minutes, so go easy on the free plan
const FIVE_MINUTES = 300_000;

export function watch(onChange) {
  let seen;
  let missed = false; // an answer never came, so something may have changed without us knowing
  let touched = Date.now();
  for (const kind of ['pointermove', 'keydown', 'focus']) addEventListener(kind, () => { touched = Date.now(); }, { passive: true });
  const look = async () => {
    try {
      if (!document.hidden) {
        const { mark } = await get('/latest');
        const now = today() + mark;
        if (missed || (seen !== undefined && now !== seen)) await onChange();
        seen = now; // after the refresh, so one that failed is tried again
        missed = false;
      }
    } catch (error) {
      if (error.status === 401 || error.status === 403) return; // signed out, or off the team: the next thing they press says so
      missed = true;
    }
    setTimeout(look, missed || Date.now() - touched > FIVE_MINUTES ? RESTING : OFTEN);
  };
  look();
}
