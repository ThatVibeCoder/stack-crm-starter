// Talks to the server. Every failure becomes one plain sentence.
export class ServerError extends Error {
  constructor(message, status, details = {}) {
    super(message);
    this.status = status; // 0 means the server never answered
    this.current = details.current;
    this.gone = details.gone;
  }
}

export async function ask(method, path, body) {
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
