import { ask, button, el, heading, moment, toast } from './ui.js';
import { get, post } from './server.js';
import { stageOf } from './stages.js';

export async function trashScreen(main, me) {
  const { items } = await get('/trash');
  const isOwner = me.role === 'owner';
  const again = async () => {
    if (!location.hash.startsWith('#trash')) return;
    await trashScreen(main, me);
    if (document.activeElement === document.body) document.getElementById('main').focus({ preventScroll: true }); // the button they pressed is gone
  };
  const forever = 'This can\'t be undone in the app. Their details are blanked in the history too.';

  main.replaceChildren(
    heading('Trash', isOwner ? 'Restore anything here, or delete it forever.' : 'Restore anything here. Only the owner can delete forever.',
      isOwner && items.length > 0 && button('Empty Trash', () => ask('Empty Trash?', `This deletes ${items.length} ${items.length === 1 ? 'thing' : 'things'} forever. ${forever}`, 'Delete forever', async () => {
        const { erased, left } = await post('/trash/empty', { items: items.map(({ type, id, version }) => ({ type, id, version })) });
        toast(`Deleted ${erased} forever.${left ? ` ${left} stayed, because someone changed or restored ${left === 1 ? 'it' : 'them'} after you looked.` : ''}`);
        await again();
      }), 'danger-text')),
    items.length ? el('div', { class: 'list' }, items.map((item) => el('div', { class: 'row still' },
      el('span', { class: 'who' }, el('strong', {}, item.name), el('span', {}, `${item.type === 'clients' ? 'Client' : `Lead, was in ${stageOf(item).name}`}. Moved here by ${item.deleted_by}, ${moment(item.deleted_at)}`)),
      el('span', { class: 'actions' },
        isOwner && button('Delete forever', () => ask(`Delete ${item.name} forever?`, forever, 'Delete forever', async () => {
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
