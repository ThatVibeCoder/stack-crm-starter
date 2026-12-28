// Talks to the server. Every failure becomes one plain sentence.
import { current } from './ui.js';

export class ServerError extends Error {
  constructor(message, status, details = {}) {
    super(message);
    this.status = status; // 0 means the server never answered
    this.current = details.current;
    this.gone = details.gone;
  }
}

// Saves on their way right now, and how many have started or finished so far.
const sending = new Set();
let changes = 0;

export function ask(method, path, body) {
  const answer = send(method, path, body);
  if (method === 'GET') return answer;
  changes++;
  sending.add(answer);
  const done = () => { sending.delete(answer); changes++; };
  answer.then(done, done);
  return answer;
}

// For opening one record to edit: it has to be the latest, however long our own save takes. Otherwise saving it
// would blame "someone else" for what this person just did themselves.
export const changesSoFar = () => changes;
export const isSaving = () => sending.size > 0;
export async function savesDone() { while (sending.size) await Promise.allSettled([...sending]); }

// A list that was asked for before a save, but arrives after it, shows the old details, and the save looks lost.
// So wait a moment for saves on their way, and if anything was saved in the meantime, ask again.
// A slow save must not hold up the screen, though: after 2 seconds show what there is, and refresh when it ends.
export async function getFresh(path) {
  for (;;) {
    if (sending.size) {
      let timer;
      const saved = Promise.allSettled([...sending]);
      const slow = await Promise.race([saved.then(() => false), new Promise((go) => { timer = setTimeout(go, 2000, true); })]);
      clearTimeout(timer);
      if (slow) saved.then(() => current.refresh()).catch(() => {});
    }
    const before = changes;
    const data = await ask('GET', path);
    if (before === changes) return data;
  }
}

async function send(method, path, body) {
  let response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      redirect: 'manual',
      signal: AbortSignal.timeout(20_000),
      headers: body ? { 'content-type': 'application/json', 'x-client-board': '1' } : {},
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
  // Something may have been saved, so the menu counts again.
  if (method !== 'GET') dispatchEvent(new Event('saved'));
  return data;
}

export const get = (path) => ask('GET', path);
export const post = (path, body = {}) => ask('POST', path, body);
export const patch = (path, body) => ask('PATCH', path, body);
