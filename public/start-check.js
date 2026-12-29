// If the app can't start, try again instead of leaving "Opening..." on the screen.
// For a few seconds after publishing, Cloudflare can hand out new and old files together, and those don't fit each other.
(() => {
  const KEY = 'start-tries';
  const WAITS = [2_000, 4_000, 8_000];
  const tries = () => { try { return Number(sessionStorage.getItem(KEY)) || 0; } catch { return WAITS.length; } }; // it can't count, so don't risk reloading forever
  const remember = (count) => { try { if (count) sessionStorage.setItem(KEY, count); else sessionStorage.removeItem(KEY); } catch { /* nothing to remember */ } };
  let failed = false;
  // True until the app's own code has put something on the page.
  const waiting = () => !document.getElementById('side')?.hasChildNodes() && document.querySelector('#main > .quiet');

  addEventListener('error', (event) => {
    const file = event.target?.tagName === 'SCRIPT' || event.target?.tagName === 'LINK';
    if (failed || !(file || waiting())) return;
    failed = true;
    const count = tries();
    if (count < WAITS.length) {
      remember(count + 1);
      setTimeout(() => location.reload(), WAITS[count]);
      return;
    }
    remember(0);
    const say = () => {
      const title = document.createElement('h1');
      title.textContent = 'Not open';
      const words = document.createElement('p');
      words.textContent = "The app couldn't start. If it was just published, wait a minute, then try again.";
      const again = document.createElement('button');
      again.type = 'button';
      again.textContent = 'Try again';
      again.addEventListener('click', () => location.reload());
      document.getElementById('main').replaceChildren(title, words, again);
    };
    if (document.readyState === 'loading') addEventListener('DOMContentLoaded', say); else say();
  }, true);
  addEventListener('load', () => { if (!failed) remember(0); });
})();
