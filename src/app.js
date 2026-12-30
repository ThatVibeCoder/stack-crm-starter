// Every request comes through here: check the login, then hand over a page or some data.
// `login` is described in login.js.
import { postingFor } from './posting.js';
import { handleApi } from './api.js';
import { connections } from './connections.js';
import { openData } from './data.js';
import { openDatabase } from './db.js';
import { todayFor } from './months.js';
import { Refusal } from './refusal.js';

const SAFE_HEADERS = {
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'x-robots-tag': 'noindex',
  'referrer-policy': 'no-referrer',
  'cache-control': 'private, no-store',
};

// The app's own scripts, styles and icon. Everyone gets the same ones and there's no client in them, so a good sign-in is
// enough. Asking the database about the person before each one made a page very slow on a busy computer (issue #35).
// The page itself, all data and any other file still ask it every time, so turning someone off works at once.
const OWN_FILE = /^\/(?:[\w-]+\.(?:js|css)|icon\.svg)$/;

// The list of agent teams comes from one business's own files, and one database can hold two businesses. So only the business
// TEAMS_FOR (an owner's email) is in gets it. Without that setting, nobody does. An address can spell a letter as %61.
const TEAMS_LIST = /agent-teams\.json/i;
const plainly = (path) => { try { return decodeURIComponent(path); } catch { return path; } };

export function createApp(login, transport) {
  return {
    async fetch(request, env, ctx) {
      const { pathname } = new URL(request.url);
      const isApi = pathname.startsWith('/api/');
      let db;
      let response;
      try {
        const loginPage = await login.pages?.(request, env);
        if (loginPage) return loginPage;
        const email = await login.who(request, env);
        if (OWN_FILE.test(pathname)) response = await env.ASSETS.fetch(request);
        else {
          const address = env.HYPERDRIVE ?? env.DATABASE_URL;
          db = openDatabase(address);
          const data = await openData(db, email, env.COPY, { today: todayFor(request.headers.get('x-today')) });
          if (!data) throw new Refusal(403, `${email} is signed in but is not on this team. Ask the owner to add you.`);
          if (TEAMS_LIST.test(plainly(pathname)) && !(await data.ownedBy(env.TEAMS_FOR))) throw new Refusal(404, 'There is nothing at that address.');
          if (pathname === '/api/agent-files') {
            if (request.method !== 'GET' || env.COPY !== 'local' || !login.teamFiles || email !== env.TEAMS_FOR || !(await data.ownedBy(email))) {
              throw new Refusal(404, 'There is nothing at that address.');
            }
            response = Response.json(login.teamFiles);
          } else {
            const result = isApi ? handleApi(request, data, { copy: env.COPY, sign_out: login.signOut }, () => connections({ data, env, request, login, address }), env.CONTENT_FILES,
              postingFor(env, request, transport)) : env.ASSETS.fetch(request);
            if (pathname.endsWith('/approve')) ctx.waitUntil(result.catch(() => {}));
            response = await result;
          }
        }
      } catch (error) {
        const wantsPage = request.method === 'GET' && request.headers.get('accept')?.includes('text/html');
        if (error.status === 401 && login.signIn && wantsPage) response = new Response(null, { status: 303, headers: { location: login.signIn } });
        else response = refuse(error, isApi);
      } finally {
        if (db) ctx.waitUntil(db.close());
      }
      response = new Response(response.body, response);
      for (const [name, value] of Object.entries(SAFE_HEADERS)) response.headers.set(name, value);
      return response;
    },
  };
}

function refuse(error, isApi) {
  const known = error instanceof Refusal;
  if (!known) console.error('Unexpected error:', error?.code ?? 'no code');
  const status = known ? error.status : 500;
  const message = known ? error.message : 'Something went wrong on our side. Nothing was saved.';
  if (isApi) return Response.json({ error: message, ...error.extra }, { status });
  const text = message.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Client Board</title><h1>Not open</h1><p>${text}</p></html>`,
    { status, headers: { 'content-type': 'text/html; charset=utf-8' } });
}
