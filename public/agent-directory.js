import { agentsScreen as draw } from './agents.js';

// Each visit to the directory has its own place, even after paging through several teams.
export async function agentsScreen(main, me, view) {
  await draw(main, me, view);
  if (!main.isConnected) return;
  if (view === '_automations') {
    // The built-in file has example jobs. A generated list can pair example teams with real jobs.
    const help = main.querySelector('.team-help');
    if (help) {
      help.hidden = true;
      const list = await fetch('/agent-teams.json', { method: 'HEAD' }).catch(() => null);
      if (list?.ok) help.remove();
      else help.hidden = false;
    }
    return;
  }
  if (view) return;
  main.addEventListener('click', (event) => {
    const link = event.target.closest('.team-link');
    if (!link || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const filtered = !!main.querySelector('.departments [aria-pressed=true]').dataset.name;
    const expanded = link.parentElement.querySelector('details')?.open;
    history.replaceState({ ...history.state, team: { hash: link.hash, filtered, expanded } }, '');
  });

  const last = history.state?.team;
  if (!last || document.activeElement !== main.parentElement) return;
  const card = () => [...main.querySelectorAll('.team-link')].find((link) => link.hash === last.hash);
  const original = card();
  if (!original) return;
  if (last.filtered) {
    const department = original.querySelector('.department').textContent;
    const filter = [...main.querySelectorAll('.departments button')].find((one) => one.dataset.name === department);
    filter?.click();
  }
  const link = card();
  const roster = link?.parentElement.querySelector('details');
  if (roster && last.expanded) roster.open = true;
  link?.focus();
}
