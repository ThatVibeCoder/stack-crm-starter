// Talks to the server. Every failure becomes one plain sentence.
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

// A list that was asked for before a save, but arrives after it, shows the old details, and the save looks lost.
// So if anything was saved in the meantime, ask again.
export async function getFresh(path) {
  for (;;) {
    await Promise.allSettled([...sending]);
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
