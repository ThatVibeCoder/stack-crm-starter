// Light or dark. It runs before the page is drawn, so nobody sees a flash of the wrong one.
// Until someone chooses, it follows their computer. The choice stays in this browser.
(() => {
  const device = matchMedia('(prefers-color-scheme: dark)');
  const chosen = () => { try { return localStorage.getItem('look'); } catch { return null; } }; // private window: just follow the computer
  const show = () => { document.documentElement.dataset.look = chosen() ?? (device.matches ? 'dark' : 'light'); dispatchEvent(new Event('look')); };
  device.addEventListener('change', show);
  addEventListener('storage', (event) => { if (event.key === 'look') show(); }); // another tab changed it
  globalThis.changeLook = () => {
    const next = document.documentElement.dataset.look === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem('look', next); } catch { /* it still changes for now */ }
    document.documentElement.dataset.look = next;
    dispatchEvent(new Event('look'));
  };
  show();
})();
