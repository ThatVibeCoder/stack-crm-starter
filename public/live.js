// What someone else changes shows up by itself, without a refresh, within a few seconds.
// It asks the server for one short mark. Only when the mark has moved does the screen fetch its lists again.
import { get } from './server.js';

const OFTEN = 5_000;
const RESTING = 30_000; // nobody has touched this window for five minutes, so go easy on the free plan
const FIVE_MINUTES = 300_000;

export function watch(onChange) {
  let seen;
  let touched = Date.now();
  for (const kind of ['pointermove', 'keydown', 'focus']) addEventListener(kind, () => { touched = Date.now(); }, { passive: true });
  const look = async () => {
    try {
      if (!document.hidden) {
        const { mark } = await get('/latest');
        const moved = seen !== undefined && mark !== seen;
        if (moved) await onChange();
        seen = mark; // after the refresh, so one that failed is tried again
      }
    } catch (error) {
      if (error.status === 401) return; // signed out: the next thing they press says so
    }
    setTimeout(look, Date.now() - touched > FIVE_MINUTES ? RESTING : OFTEN);
  };
  look();
}
