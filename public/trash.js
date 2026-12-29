import { ask, button, el, heading, moment, toast } from './ui.js';
import { get, post } from './server.js';

// The server takes only so much at once, so a very full Trash goes in groups. Leads go first: erasing a client changes the
// leads linked to it, and a changed lead is left alone.
const GROUP = 2000;
async function eraseAll(items) {
  const all = ['leads', 'clients'].flatMap((type) => items.filter((item) => item.type === type).map(({ id, version }) => ({ type, id, version })));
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

export async function trashScreen(main, me) {
  const { items, takesAlong = [] } = await get('/trash');
  const isOwner = me.role === 'owner';
  const again = () => location.hash.startsWith('#trash') && trashScreen(main, me);
  const forever = (those) => `${those.some((item) => takesAlong.includes(item.type)) ? 'This also deletes their records in tables you added. ' : ''}This can't be undone in the app. Their details are blanked in the history too.`;

  main.replaceChildren(
    heading('Trash', isOwner ? 'Restore anything here, or delete it forever.' : 'Restore anything here. Only the owner can delete forever.',
      isOwner && items.length > 0 && button('Empty Trash', () => ask('Empty Trash?', `This deletes ${items.length} ${items.length === 1 ? 'thing' : 'things'} forever. ${forever(items)}`, 'Delete forever', async () => {
        const { erased, left } = await eraseAll(items);
        toast(`Deleted ${erased} forever.${left ? ` ${left} stayed, because someone changed or restored ${left === 1 ? 'it' : 'them'} after you looked.` : ''}`);
        await again();
      }), 'danger-text')),
    items.length ? el('div', { class: 'list' }, items.map((item) => el('div', { class: 'row still' },
      el('span', { class: 'who' }, el('strong', {}, item.name), el('span', {}, `${item.type === 'clients' ? 'Client' : `Lead, was in ${item.stage}`}. Moved here by ${item.deleted_by}, ${moment(item.deleted_at)}`)),
      el('span', { class: 'actions' },
        isOwner && button('Delete forever', () => ask(`Delete ${item.name} forever?`, forever([item]), 'Delete forever', async () => {
          await post(`/${item.type}/${item.id}/erase`, { version: item.version });
          toast('Deleted forever.');
          await again();
        }), 'danger-text'),
        button('Restore', async () => {
          await post(`/${item.type}/${item.id}/restore`, { version: item.version });
          toast(`${item.name} is back.`);
          await again();
        })))))
      : el('p', { class: 'empty' }, 'Trash is empty.'));
}
