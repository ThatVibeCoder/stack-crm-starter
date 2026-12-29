// If the app can't start, try again instead of leaving "Opening..." on the screen.
// For a few seconds after publishing, Cloudflare can hand out new and old files together, and those don't fit each other.
// If this file doesn't arrive either, the "Try again" link in index.html is still there.
(() => {
  const KEY = 'start-tries';
  const WAITS = [2_000, 4_000, 8_000];
  let failed = false;
  // The number of tries so far, saved before each reload. If it can't be saved, don't reload: that could go on forever.
  const nextWait = () => {
    try {
      const count = Number(sessionStorage.getItem(KEY)) || 0;
      if (count >= WAITS.length) return undefined;
      sessionStorage.setItem(KEY, count + 1);
      return WAITS[count];
    } catch { return undefined; }
  };
  const forget = () => { try { sessionStorage.removeItem(KEY); } catch { /* nothing was saved */ } };
  // True until the app's own code has put something on the page.
  const waiting = () => !document.getElementById('side')?.hasChildNodes();

  function say() {
    if (document.readyState === 'loading') { addEventListener('DOMContentLoaded', say); return; }
    forget();
    const title = document.createElement('h1');
    title.textContent = 'Not open';
    const words = document.createElement('p');
    const tell = () => { words.textContent = navigator.onLine
      ? "The app couldn't start. If it was just published, wait a minute, then try again."
      : "You're offline, so the app couldn't start. Connect to the internet, then try again."; };
    tell();
    const again = document.createElement('button');
    again.type = 'button';
    again.textContent = 'Try again';
    again.addEventListener('click', () => { if (navigator.onLine) location.reload(); else tell(); });
    document.getElementById('main').replaceChildren(title, words, again);
  }

  addEventListener('error', () => {
    if (failed || !waiting()) return;
    failed = true;
    const wait = navigator.onLine ? nextWait() : undefined;
    if (wait === undefined) { say(); return; }
    setTimeout(() => { if (navigator.onLine) location.reload(); else say(); }, wait); // offline, a reload would show the browser's own error page
  }, true);
  addEventListener('load', () => { if (!failed) forget(); });
})();
