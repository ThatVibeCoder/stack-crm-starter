import { ask, button, catchUpAfterSave, el, handsOff, heading, keepKeyboard, moment, toast } from './ui.js';
import { get, isSaving, newestOf, post } from './server.js';
import { stageOf } from './stages.js';

// The server takes only so much at once, so a very full Trash goes in groups. Tasks and leads go first: erasing a client changes the
// leads linked to it, and a changed lead is left alone.
const GROUP = 2000;
async function eraseAll(items) {
  const all = ['to_dos', 'meetings', 'leads', 'clients'].flatMap((type) => items.filter((item) => item.type === type).map(({ id, version }) => ({ type, id, version })));
  let [erased, left] = [0, 0];
  for (let start = 0; start < all.length; start += GROUP) {
    try {
      const done = await post('/trash/empty', { items: all.slice(start, start + GROUP) });
      erased += done.erased;
      left += done.left;
    } catch (error) {
      if (!start) throw error;
      throw new Error(`Deleted ${erased} forever, then it stopped. ${error.message} Try again to delete the rest.`);
    }
  }
  return { erased, left };
}

let main, me;
let asked = 0, newest = 0; // so an earlier answer that arrives late can't replace a later one

export async function trashScreen(container, person) {
  main = container; me = person;
  await load();
}

async function load() {
  const here = main;
  const mine = ++asked;
  const { items, takesAlong = [] } = await get('/trash');
  if (mine < newest) return;
  newest = mine;
  await handsOff();
  if (mine === newest && here === main) draw(items, takesAlong);
}

// They may have left and come back while something was saving, so this is for whichever Trash is open now.
async function again() {
  if (!location.hash.startsWith('#trash')) return;
  await load();
  keepKeyboard();
}

function draw(items, takesAlong) {
  const isOwner = me.role === 'owner';
  const openTasks = (those) => those.reduce((sum, item) => sum + (item.open_tasks ?? 0), 0);
  const goesToo = (open) => (open === 1 ? '1 open task on the task list goes too.' : `${open} open tasks on the task list go too.`);
  const forever = (those) => [those.some((item) => item.type === 'clients') && "A client's months, tasks and meetings go too.",
    those.some((item) => item.type === 'leads') && "A lead's tasks and meetings go too.",
    those.some((item) => item.type === 'meetings') && "A meeting's tasks stay unless you delete them or the person too.",
    openTasks(those) > 0 && goesToo(openTasks(those)),
    those.some((item) => takesAlong.includes(item.type)) && 'This also deletes their records in tables you added.',
    "This can't be undone in the app. Their details are blanked in the history too."].filter(Boolean).join(' ');

  main.replaceChildren(
    heading('Trash', isOwner ? 'Restore anything here, or delete it forever.' : 'Restore anything here. Only the owner can delete forever.',
      isOwner && items.length > 0 && button('Empty Trash', () => ask('Empty Trash?', `This deletes ${items.length} ${items.length === 1 ? 'thing' : 'things'} forever. ${forever(items)}`, 'Delete forever', async () => {
        const { erased, left } = await eraseAll(items);
        const result = `Deleted ${erased} forever.${left ? ` ${left} stayed, because someone changed or restored ${left === 1 ? 'it' : 'them'} after you looked.` : ''}`;
        toast(result);
        // The count matters most here, so it stays, even if the list can't load.
        try { await again(); } catch { toast(`${result} This screen couldn't update. Refresh the page to see it.`, true); }
      }), 'danger-text')),
    items.length ? el('div', { class: 'list' }, items.map((item) => el('div', { class: 'row still' },
      el('span', { class: 'who' }, el('strong', {}, item.name), el('span', {}, `${item.type === 'clients' ? 'Client' : item.type === 'to_dos' ? 'Task' : item.type === 'meetings' ? 'Meeting' : `Lead, was in ${stageOf(item).name}`}. Moved here by ${item.deleted_by}, ${moment(item.deleted_at)}`)),
      el('span', { class: 'actions' },
        isOwner && button('Delete forever', () => ask(`Delete ${item.name} forever?`, forever([item]), 'Delete forever', async () => {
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
