// What to say after a lead is saved, when that touched a client too.
import { ask, catchUpAfterSave, current, toast } from './ui.js';
import { post } from './server.js';

export function sayWhatHappened(saved, otherwise) {
  const client = saved.client_in_trash;
  // Never put a question over a form someone has open by now.
  if (client && document.querySelector('dialog[open]')) toast(`${saved.name} is won, but the client record for ${client.name} is in Trash. You can restore it there.`);
  else if (client) {
    ask('Bring this client back?', `${saved.name} is won, but the client record for ${client.name} is in Trash, so it isn't on the client list.`, 'Restore client', async (close) => {
      await post(`/clients/${client.id}/restore`, { version: client.version });
      close();
      toast(`${client.name} is back on the client list.`);
      await catchUpAfterSave(current.refresh);
    }, { no: 'Leave in Trash', look: 'main' });
  } else if (saved.made_client) toast(`${saved.made_client} is now a client too.`);
  else if (otherwise) toast(otherwise);
}
