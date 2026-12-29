import { ask, button, catchUpAfterSave, el, handsOff, heading, keepKeyboard, moment, toast } from './ui.js';
import { get, isSaving, newestOf, post } from './server.js';
import { stageOf } from './stages.js';

let main, me;
let asked = 0, newest = 0; // so an earlier answer that arrives late can't replace a later one

export async function trashScreen(container, person) {
  main = container; me = person;
  await load();
}

async function load() {
  const here = main;
  const mine = ++asked;
  const { items } = await get('/trash');
  if (mine < newest) return;
  newest = mine;
  await handsOff();
  if (mine === newest && here === main) draw(items);
}

// They may have left and come back while something was saving, so this is for whichever Trash is open now.
async function again() {
  if (!location.hash.startsWith('#trash')) return;
  await load();
  keepKeyboard();
}

function draw(items) {
  const isOwner = me.role === 'owner';
  const forever = 'This can\'t be undone in the app. A client\'s months and tasks go too, and their details are blanked in the history.';

  main.replaceChildren(
    heading('Trash', isOwner ? 'Restore anything here, or delete it forever.' : 'Restore anything here. Only the owner can delete forever.',
      isOwner && items.length > 0 && button('Empty Trash', () => ask('Empty Trash?', `This deletes ${items.length} ${items.length === 1 ? 'thing' : 'things'} forever. ${forever}`, 'Delete forever', async () => {
        const { erased, left } = await post('/trash/empty', { items: items.map(({ type, id, version }) => ({ type, id, version })) });
        const result = `Deleted ${erased} forever.${left ? ` ${left} stayed, because someone changed or restored ${left === 1 ? 'it' : 'them'} after you looked.` : ''}`;
        toast(result);
        // The count matters most here, so it stays, even if the list can't load.
        try { await again(); } catch { toast(`${result} This screen couldn't update. Refresh the page to see it.`, true); }
      }), 'danger-text')),
    items.length ? el('div', { class: 'list' }, items.map((item) => el('div', { class: 'row still' },
      el('span', { class: 'who' }, el('strong', {}, item.name), el('span', {}, `${item.type === 'clients' ? 'Client' : `Lead, was in ${stageOf(item).name}`}. Moved here by ${item.deleted_by}, ${moment(item.deleted_at)}`)),
      el('span', { class: 'actions' },
        isOwner && button('Delete forever', () => ask(`Delete ${item.name} forever?`, forever, 'Delete forever', async () => {
          await post(`/${item.type}/${item.id}/erase`, { version: item.version });
          toast('Deleted forever.');
          await catchUpAfterSave(again);
        }), 'danger-text'),
        button('Restore', async () => {
          if (isSaving(item.id) || newestOf(item) !== item) { toast(`${item.name} is already on the way back.`); await again(); return; }
          await post(`/${item.type}/${item.id}/restore`, { version: item.version });
          toast(`${item.name} is back.`);
          await catchUpAfterSave(again);
        })))))
      : el('p', { class: 'empty' }, 'Trash is empty.'));
}
