// Talks to the server. Every failure becomes one plain sentence.
import { current, today } from './ui.js';

export class ServerError extends Error {
  constructor(message, status, details = {}) {
    super(message);
    this.status = status; // 0 means the server never answered
    this.current = details.current;
    this.gone = details.gone;
    this.clientInTrash = details.client_in_trash;
  }
}

// Saves on their way right now, each with its address, and how many have started or finished so far.
const sending = new Map();
let changes = 0;

export function ask(method, path, body) {
  const answer = send(method, path, body);
  if (method === 'GET') return answer;
  changes++;
  sending.set(answer, path);
  const done = () => { sending.delete(answer); changes++; };
  answer.then(done, done);
  return answer;
}
export const changesSoFar = () => changes;

// Our own saves of one lead or client that are still on their way.
const savesOf = (id) => [...sending].filter(([, path]) => path.split('/').includes(id)).map(([answer]) => answer);
export const isSaving = (id) => savesOf(id).length > 0;
export async function saved(id) { while (isSaving(id)) await Promise.allSettled(savesOf(id)); }

// The newest copy each of our own saves brought back. Until its list arrives, a screen can still hold the one from before,
// and using that would blame "someone else" for what this person just did. A change by someone else is never in here, so it is still caught.
const ours = new Map();
export const newestOf = (record) => { const mine = ours.get(record.id); return mine?.version > record.version ? mine : record; };

// A list that was asked for before a save, but arrives after it, shows the old details, and the save looks lost.
// So wait a moment for saves on their way, and if anything was saved in the meantime, ask again.
// A slow save must not hold up the screen, though: after 2 seconds show what there is, and refresh when it ends.
// A screen that needs two lists asks for both here, in one go. Asked for apart, one can be from before a save while it waits for
// the other, and then it covers what was just saved.
export async function getFresh(...paths) {
  for (;;) {
    if (sending.size) {
      let timer;
      const slow = await Promise.race([Promise.allSettled([...sending.keys()]).then(() => false), new Promise((go) => { timer = setTimeout(go, 2000, true); })]);
      clearTimeout(timer);
      if (slow) refreshLater();
    }
    const before = changes;
    const lists = await Promise.all(paths.map((path) => ask('GET', path)));
    if (before === changes) return paths.length > 1 ? lists : lists[0];
  }
}
// One refresh when every save has ended, however many screens and lists are waiting for one.
let later = null;
function refreshLater() {
  later ??= (async () => {
    while (sending.size) await Promise.allSettled([...sending.keys()]);
    later = null;
    await current.refreshLate();
  })().catch(() => {});
}

async function send(method, path, body) {
  let response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      redirect: 'manual',
      // Approving a post can send a large video to the posting service first.
      signal: AbortSignal.timeout(/^\/content\/posts\/[^/]+\/approve$/.test(path) ? 100_000 : 20_000),
      headers: { 'x-today': today(), ...(body && { 'content-type': 'application/json', 'x-client-board': '1' }) },
      body: body && JSON.stringify(body),
    });
  } catch {
    throw new ServerError("Couldn't reach the app. Check your internet and try again.", 0);
  }
  if (response.type === 'opaqueredirect' || response.status === 401) {
    throw new ServerError('Your sign-in ran out. Refresh the page to sign in again.', 401);
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || data === null) {
    throw new ServerError(data?.error ?? "The app didn't answer properly. Refresh and check before trying again.", response.status, data ?? {});
  }
  if (method !== 'GET' && data.id && !(ours.get(data.id)?.version > data.version)) ours.set(data.id, data);
  return data;
}

export const get = (path) => ask('GET', path);
export const post = (path, body = {}) => ask('POST', path, body);
export const patch = (path, body) => ask('PATCH', path, body);
